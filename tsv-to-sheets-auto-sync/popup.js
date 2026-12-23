"use strict";

const spreadsheetUrlInput =
  document.getElementById("spreadsheetUrl");

const startRowInput =
  document.getElementById("startRow");

const sheetTitleSelect =
  document.getElementById("sheetTitle");

const sourceUrlInput =
  document.getElementById("sourceUrl");

const connectGoogleButton =
  document.getElementById("connectGoogle");

const loadSheetsButton =
  document.getElementById("loadSheets");

const saveSettingsButton =
  document.getElementById("saveSettings");

const statusElement =
  document.getElementById("status");


/************************************************************
 * STATUS
 ************************************************************/

function setStatus(message) {
  statusElement.textContent = message;
}


/************************************************************
 * BACKGROUND MESSAGE
 ************************************************************/

function sendMessage(message) {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(
        message,
        (response) => {
          const error = chrome.runtime.lastError;

          if (error) {
            reject(new Error(error.message));
            return;
          }

          if (!response?.ok) {
            reject(
              new Error(
                response?.error ||
                "The extension operation failed."
              )
            );

            return;
          }

          resolve(response.result);
        }
      );

    } catch (error) {
      reject(error);
    }
  });
}


/************************************************************
 * CONNECT GOOGLE
 ************************************************************/

connectGoogleButton.addEventListener(
  "click",
  async () => {

    connectGoogleButton.disabled = true;

    setStatus("Connecting to Google...");

    try {
      await sendMessage({
        type: "CONNECT_GOOGLE"
      });

      setStatus(
        "Google account connected successfully."
      );

    } catch (error) {
      setStatus(
        "Google connection failed: " +
        error.message
      );

    } finally {
      connectGoogleButton.disabled = false;
    }
  }
);


/************************************************************
 * LOAD WORKSHEET TABS
 ************************************************************/

loadSheetsButton.addEventListener(
  "click",
  async () => {

    const spreadsheetUrl =
      spreadsheetUrlInput.value.trim();

    if (!spreadsheetUrl) {
      setStatus(
        "Enter your Google Sheets URL first."
      );

      return;
    }

    loadSheetsButton.disabled = true;

    setStatus("Loading worksheet tabs...");

    try {
      const result = await sendMessage({
        type: "LIST_SHEETS",
        spreadsheetUrl
      });

      const sheets = result.sheets || [];

      sheetTitleSelect.innerHTML = "";

      if (sheets.length === 0) {
        sheetTitleSelect.add(
          new Option(
            "No worksheets found",
            ""
          )
        );

        setStatus(
          "No worksheet tabs were found."
        );

        return;
      }

      sheetTitleSelect.add(
        new Option(
          "Select a worksheet",
          ""
        )
      );

      sheets.forEach((sheet) => {
        sheetTitleSelect.add(
          new Option(
            sheet.title,
            sheet.title
          )
        );
      });

      setStatus(
        `${sheets.length} worksheet tab(s) loaded.`
      );

    } catch (error) {
      setStatus(
        "Could not load worksheets: " +
        error.message
      );

    } finally {
      loadSheetsButton.disabled = false;
    }
  }
);


/************************************************************
 * SAVE SETTINGS
 ************************************************************/

saveSettingsButton.addEventListener(
  "click",
  async () => {

    const spreadsheetUrl =
      spreadsheetUrlInput.value.trim();

    const startRow =
      startRowInput.value.trim();

    const sheetTitle =
      sheetTitleSelect.value;

    const sourceUrl =
      sourceUrlInput.value.trim();

    if (!spreadsheetUrl) {
      setStatus(
        "Enter your Google Sheets URL."
      );

      return;
    }

    if (
      !startRow ||
      !Number.isSafeInteger(Number(startRow)) ||
      Number(startRow) < 1
    ) {
      setStatus(
        "Enter a valid starting row."
      );

      return;
    }

    if (!sheetTitle) {
      setStatus(
        "Select a worksheet tab."
      );

      return;
    }

    if (!sourceUrl) {
      setStatus(
        "Enter your ChatGPT conversation URL."
      );

      return;
    }

    saveSettingsButton.disabled = true;

    setStatus("Saving settings...");

    try {
      await sendMessage({
        type: "SAVE_SETTINGS",
        spreadsheetUrl,
        startRow,
        sheetTitle,
        sourceUrl
      });

      setStatus(
        "Settings saved successfully. Your configured ChatGPT conversation is ready for monitoring."
      );

    } catch (error) {
      setStatus(
        "Could not save settings: " +
        error.message
      );

    } finally {
      saveSettingsButton.disabled = false;
    }
  }
);


/************************************************************
 * LOAD SAVED SETTINGS
 ************************************************************/

async function loadSavedSettings() {
  try {
    const result = await sendMessage({
      type: "GET_SETTINGS"
    });

    const settings = result.settings;

    if (!settings) {
      setStatus(
        "Configure your Google Sheets destination and ChatGPT conversation."
      );

      return;
    }

    spreadsheetUrlInput.value =
      settings.spreadsheetUrl || "";

    startRowInput.value =
      settings.startRow || 2;

    sourceUrlInput.value =
      settings.sourceUrl || "";

    if (settings.sheetTitle) {
      sheetTitleSelect.innerHTML = "";

      sheetTitleSelect.add(
        new Option(
          settings.sheetTitle,
          settings.sheetTitle,
          true,
          true
        )
      );
    }

    setStatus(
      "Saved settings loaded."
    );

  } catch (error) {
    setStatus(
      "Could not load saved settings: " +
      error.message
    );
  }
}


/************************************************************
 * INITIALIZE
 ************************************************************/

loadSavedSettings();