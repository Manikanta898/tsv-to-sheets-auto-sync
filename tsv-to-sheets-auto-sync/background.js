"use strict";

const STORAGE_KEYS = {
  settings: "settings",
  transfers: "successfulTransfers"
};

const GOOGLE_API = "https://sheets.googleapis.com/v4";
const MAX_LEDGER_ENTRIES = 5000;
const MAX_ROWS = 500;
const MAX_COLUMNS = 200;

// MV3 workers are allowed to become inactive.
// Chrome wakes them when extension events occur.
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.setAccessLevel({
    accessLevel: "TRUSTED_CONTEXTS"
  }).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.setAccessLevel({
    accessLevel: "TRUSTED_CONTEXTS"
  }).catch(() => {});
});


/************************************************************
 * URL VALIDATION
 ************************************************************/

function canonicalConversationUrl(value) {
  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.hostname !== "chatgpt.com"
    ) {
      return null;
    }

    // Supports regular chats and GPT/Project conversations:
    // /c/CONVERSATION_ID
    // /g/GPT_OR_PROJECT_ID/c/CONVERSATION_ID
    const match = url.pathname.match(
      /\/c\/([a-zA-Z0-9-]+)\/?$/
    );

    if (!match) {
      return null;
    }

    return (
      url.origin +
      url.pathname.replace(/\/+$/, "")
    );

  } catch {
    return null;
  }
}


function parseSpreadsheetId(value) {
  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.hostname !== "docs.google.com"
    ) {
      return null;
    }

    return (
      url.pathname.match(
        /^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/
      )?.[1] || null
    );

  } catch {
    return null;
  }
}


function isNonEmpty(value) {
  return (
    value !== null &&
    value !== undefined &&
    String(value).length > 0
  );
}


/************************************************************
 * SETTINGS
 ************************************************************/

async function getSettings() {
  const data = await chrome.storage.local.get(
    STORAGE_KEYS.settings
  );

  return data[STORAGE_KEYS.settings] || null;
}


async function saveSettings(settings) {
  await chrome.storage.local.set({
    [STORAGE_KEYS.settings]: settings
  });
}


/************************************************************
 * GOOGLE AUTHENTICATION
 ************************************************************/

function getAuthToken(interactive) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken(
      { interactive },
      (result) => {
        const error = chrome.runtime.lastError;

        if (error) {
          reject(new Error(error.message));
          return;
        }

        const token =
          typeof result === "string"
            ? result
            : result?.token;

        if (!token) {
          reject(
            new Error(
              "Google did not return an access token. Sign in using the extension popup."
            )
          );
          return;
        }

        resolve(token);
      }
    );
  });
}


async function readApiError(response) {
  let detail = "";

  try {
    const body = await response.json();
    detail = body?.error?.message || "";
  } catch {}

  return (
    `Google Sheets API error (${response.status})` +
    (detail ? `: ${detail}` : "")
  );
}


async function googleRequest(path, options = {}) {
  const {
    interactiveAuth = false,
    ...requestOptions
  } = options;

  let token = await getAuthToken(false).catch((error) => {
    if (interactiveAuth) {
      return getAuthToken(true);
    }

    throw error;
  });

  const makeRequest = () => {
    return fetch(
      `${GOOGLE_API}${path}`,
      {
        ...requestOptions,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          ...(requestOptions.headers || {})
        }
      }
    );
  };

  let response = await makeRequest();

  if (response.status === 401) {
    await new Promise((resolve) => {
      chrome.identity.removeCachedAuthToken(
        { token },
        resolve
      );
    });

    token = await getAuthToken(false);
    response = await makeRequest();
  }

  if (!response.ok) {
    throw new Error(await readApiError(response));
  }

  if (response.status === 204) {
    return null;
  }

  return response.json();
}


/************************************************************
 * GOOGLE SHEETS
 ************************************************************/

async function listSheets(spreadsheetId) {
  const data = await googleRequest(
    `/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
    `?fields=sheets.properties(sheetId,title,index)`
  );

  return (data.sheets || [])
    .map((sheet) => ({
      sheetId: sheet.properties.sheetId,
      title: sheet.properties.title,
      index: sheet.properties.index
    }))
    .sort((a, b) => a.index - b.index);
}


function quoteSheetTitle(title) {
  return (
    "'" +
    String(title).replace(/'/g, "''") +
    "'"
  );
}


async function getValues(spreadsheetId, range) {
  const encodedRange = encodeURIComponent(range);

  const data = await googleRequest(
    `/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
    `/values/${encodedRange}` +
    `?valueRenderOption=FORMULA&majorDimension=ROWS`
  );

  return data.values || [];
}


async function updateValues(
  spreadsheetId,
  range,
  rows
) {
  const encodedRange = encodeURIComponent(range);

  return googleRequest(
    `/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
    `/values/${encodedRange}` +
    `?valueInputOption=RAW`,
    {
      method: "PUT",
      body: JSON.stringify({
        majorDimension: "ROWS",
        values: rows
      })
    }
  );
}


/************************************************************
 * FIND NEXT AVAILABLE ROW
 ************************************************************/

async function findNextAvailableRow(settings) {
  const range =
    `${quoteSheetTitle(settings.sheetTitle)}` +
    `!E${settings.startRow}:ZZ`;

  const values = await getValues(
    settings.spreadsheetId,
    range
  );

  let lastOccupiedIndex = -1;

  for (
    let index = 0;
    index < values.length;
    index++
  ) {
    if (
      (values[index] || []).some(isNonEmpty)
    ) {
      lastOccupiedIndex = index;
    }
  }

  return (
    settings.startRow +
    lastOccupiedIndex +
    1
  );
}


/************************************************************
 * WRITE RECONCILIATION
 ************************************************************/

function matricesEqual(a, b) {
  if (a.length !== b.length) {
    return false;
  }

  return a.every((row, r) => {
    const left = row || [];
    const right = b[r] || [];

    const width = Math.max(
      left.length,
      right.length
    );

    for (
      let column = 0;
      column < width;
      column++
    ) {
      if (
        String(left[column] ?? "") !==
        String(right[column] ?? "")
      ) {
        return false;
      }
    }

    return true;
  });
}


async function findMatchingMatrix(
  settings,
  expectedRows
) {
  const range =
    `${quoteSheetTitle(settings.sheetTitle)}` +
    `!E${settings.startRow}:ZZ`;

  const values = await getValues(
    settings.spreadsheetId,
    range
  );

  for (
    let index = 0;
    index <= values.length - expectedRows.length;
    index++
  ) {
    const existing = values.slice(
      index,
      index + expectedRows.length
    );

    if (
      matricesEqual(existing, expectedRows)
    ) {
      return settings.startRow + index;
    }
  }

  return null;
}


/************************************************************
 * DUPLICATE LEDGER
 ************************************************************/

async function getTransferLedger() {
  const data = await chrome.storage.local.get(
    STORAGE_KEYS.transfers
  );

  return data[STORAGE_KEYS.transfers] || {};
}


async function rememberTransfer(
  fingerprint,
  details
) {
  const ledger = await getTransferLedger();

  ledger[fingerprint] = {
    transferredAt: Date.now(),
    ...details
  };

  const entries = Object.entries(ledger)
    .sort(
      (a, b) =>
        (b[1]?.transferredAt || 0) -
        (a[1]?.transferredAt || 0)
    )
    .slice(0, MAX_LEDGER_ENTRIES);

  await chrome.storage.local.set({
    [STORAGE_KEYS.transfers]:
      Object.fromEntries(entries)
  });
}


/************************************************************
 * TSV VALIDATION
 ************************************************************/

function validateRows(rows) {
  if (
    !Array.isArray(rows) ||
    rows.length < 1 ||
    rows.length > MAX_ROWS
  ) {
    throw new Error(
      `TSV must contain between 1 and ${MAX_ROWS} rows.`
    );
  }

  if (
    !rows.every(
      (row) =>
        Array.isArray(row) &&
        row.length >= 2 &&
        row.length <= MAX_COLUMNS
    )
  ) {
    throw new Error(
      `Each TSV row must contain between 2 and ${MAX_COLUMNS} columns.`
    );
  }

  const width = rows[0].length;

  if (
    !rows.every((row) => row.length === width)
  ) {
    throw new Error(
      "The TSV rows do not have a consistent number of columns."
    );
  }

  if (
    rows.some(
      (row) =>
        row.some(
          (cell) => typeof cell !== "string"
        )
    )
  ) {
    throw new Error(
      "TSV cells must be text values."
    );
  }
}


/************************************************************
 * TRANSFER TSV TO GOOGLE SHEETS
 ************************************************************/

async function transferTsv(message, sender) {
  const settings = await getSettings();

  if (!settings) {
    throw new Error(
      "Configure the destination and source conversation in the extension popup first."
    );
  }

  const senderUrl = canonicalConversationUrl(
    sender.url || ""
  );

  const configuredUrl = canonicalConversationUrl(
    settings.sourceUrl || ""
  );

  if (
    !senderUrl ||
    senderUrl !== configuredUrl
  ) {
    throw new Error(
      "This message did not come from the configured ChatGPT conversation."
    );
  }

  validateRows(message.rows);

  if (
    typeof message.fingerprint !== "string" ||
    !/^[a-f0-9]{64}$/i.test(message.fingerprint)
  ) {
    throw new Error(
      "The TSV fingerprint is invalid."
    );
  }

  const ledger = await getTransferLedger();

  if (ledger[message.fingerprint]) {
    return {
      status: "duplicate",
      row: ledger[message.fingerprint].row
    };
  }

  // Always append after the last occupied row.
  const nextRow = await findNextAvailableRow(
    settings
  );

  const targetRange =
    `${quoteSheetTitle(settings.sheetTitle)}` +
    `!E${nextRow}`;

  console.info(
    `[TSV Auto Sync] Writing ${message.rows.length} row(s) at E${nextRow}.`
  );

  try {
    await updateValues(
      settings.spreadsheetId,
      targetRange,
      message.rows
    );

  } catch (writeError) {
    // If the API accepted the write but the response
    // was lost, search the sheet before allowing retry.

    try {
      const reconciledRow =
        await findMatchingMatrix(
          settings,
          message.rows
        );

      if (reconciledRow !== null) {
        await rememberTransfer(
          message.fingerprint,
          {
            row: reconciledRow,
            rowCount: message.rows.length,
            sheetTitle: settings.sheetTitle,
            reconciled: true
          }
        );

        return {
          status: "transferred",
          row: reconciledRow,
          reconciled: true
        };
      }

    } catch (reconcileError) {
      console.warn(
        "[TSV Auto Sync] Could not reconcile uncertain write:",
        reconcileError.message
      );
    }

    throw writeError;
  }

  await rememberTransfer(
    message.fingerprint,
    {
      row: nextRow,
      rowCount: message.rows.length,
      sheetTitle: settings.sheetTitle
    }
  );

  return {
    status: "transferred",
    row: nextRow
  };
}


/************************************************************
 * SERIALIZED TRANSFERS
 ************************************************************/

let appendQueue = Promise.resolve();

function enqueueTransfer(message, sender) {
  const task = appendQueue.then(
    () => transferTsv(message, sender)
  );

  appendQueue = task.catch(() => undefined);

  return task;
}


/************************************************************
 * NOTIFY CONFIGURED CHATGPT TAB
 ************************************************************/

async function notifyConfiguredTab() {
  const settings = await getSettings();

  if (!settings) {
    return;
  }

  const target = canonicalConversationUrl(
    settings.sourceUrl
  );

  const tabs = await chrome.tabs.query({
    url: "https://chatgpt.com/*"
  });

  for (const tab of tabs) {
    if (
      tab.id &&
      canonicalConversationUrl(tab.url || "") === target
    ) {
      try {
        await chrome.tabs.sendMessage(
          tab.id,
          { type: "CONFIG_UPDATED" }
        );
      } catch {
        // A refreshed tab loads the saved configuration.
      }
    }
  }
}


/************************************************************
 * MESSAGE HANDLER
 ************************************************************/

chrome.runtime.onMessage.addListener(
  (message, sender, sendResponse) => {

    (async () => {
      switch (message?.type) {

        case "GET_MONITOR_CONFIG": {
          const settings = await getSettings();

          return {
            sourceUrl: settings?.sourceUrl || null
          };
        }


        case "GET_SETTINGS": {
          return {
            settings: await getSettings()
          };
        }


        case "CONNECT_GOOGLE": {
          await getAuthToken(true);

          return {
            connected: true
          };
        }


        case "LIST_SHEETS": {
          const spreadsheetId = parseSpreadsheetId(
            message.spreadsheetUrl || ""
          );

          if (!spreadsheetId) {
            throw new Error(
              "Enter a valid Google Sheets URL first."
            );
          }

          return {
            sheets: await listSheets(spreadsheetId)
          };
        }


        case "SAVE_SETTINGS": {
          const spreadsheetId = parseSpreadsheetId(
            message.spreadsheetUrl || ""
          );

          const sourceUrl = canonicalConversationUrl(
            message.sourceUrl || ""
          );

          const startRow = Number(message.startRow);

          const sheetTitle = String(
            message.sheetTitle || ""
          ).trim();

          if (!spreadsheetId) {
            throw new Error(
              "Enter a valid Google Sheets URL."
            );
          }

          if (!sourceUrl) {
            throw new Error(
              "Enter a valid ChatGPT conversation URL."
            );
          }

          if (
            !Number.isSafeInteger(startRow) ||
            startRow < 1
          ) {
            throw new Error(
              "Starting row must be a positive whole number."
            );
          }

          if (!sheetTitle) {
            throw new Error(
              "Choose a worksheet tab."
            );
          }

          await saveSettings({
            spreadsheetId,
            spreadsheetUrl: message.spreadsheetUrl,
            sourceUrl,
            startRow,
            sheetTitle
          });

          await notifyConfiguredTab();

          return {
            saved: true
          };
        }


        case "TSV_DETECTED": {
          if (
            !sender.tab ||
            sender.frameId !== 0 ||
            !sender.url ||
            !sender.url.startsWith(
              "https://chatgpt.com/"
            )
          ) {
            throw new Error(
              "Rejected a TSV event from an untrusted page or frame."
            );
          }

          return await enqueueTransfer(
            message,
            sender
          );
        }


        default:
          throw new Error(
            "Unsupported extension operation."
          );
      }

    })()
      .then((result) => {
        sendResponse({
          ok: true,
          result
        });
      })
      .catch((error) => {
        sendResponse({
          ok: false,
          error:
            error?.message ||
            "Unexpected extension error."
        });
      });

    return true;
  }
);