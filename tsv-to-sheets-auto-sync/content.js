
(() => {
  "use strict";

  const LOG_PREFIX = "[TSV Auto Sync]";
  const DEBOUNCE_MS = 1000;
  const NAVIGATION_DEBOUNCE_MS = 350;
  const NAVIGATION_CHECK_INTERVAL = 1000;
  const MAX_ROWS = 500;
  const MAX_COLUMNS = 200;

  let config = null;
  let observer = null;
  let debounceTimer = null;
  let navigationTimer = null;
  let navigationInterval = null;
  let lastKnownUrl = "";
  let isRunning = false;
  let scanInProgress = false;

  const processedCandidates = new Set();

  function log(...args) {
    console.log(LOG_PREFIX, ...args);
  }

  function warn(...args) {
    console.warn(LOG_PREFIX, ...args);
  }

  function canonicalUrl(value) {
    try {
      const url = new URL(value);

      if (
        url.protocol !== "https:" ||
        url.hostname !== "chatgpt.com"
      ) {
        return "";
      }

      const match = url.pathname.match(
        /\/c\/([a-zA-Z0-9-]+)\/?$/
      );

      if (!match) {
        return "";
      }

      return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
    } catch {
      return "";
    }
  }

  function extensionIsAvailable() {
    return Boolean(
      typeof chrome !== "undefined" &&
      chrome.runtime &&
      chrome.runtime.id
    );
  }

  // Stops conversation scanning but keeps navigation monitoring active.
  function stopMonitoring(reason) {
    if (observer) {
      observer.disconnect();
      observer = null;
    }

    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    if (navigationTimer) {
      clearTimeout(navigationTimer);
      navigationTimer = null;
    }

    isRunning = false;
    log("Monitoring stopped:", reason);
  }

  function isGenerating() {
    const stopButtonSelectors = [
      'button[data-testid="stop-button"]',
      'button[aria-label*="Stop generating"]',
      'button[aria-label*="Stop streaming"]',
      'button[data-testid="composer-stop-button"]'
    ];

    return stopButtonSelectors.some(selector => {
      return document.querySelector(selector) !== null;
    });
  }

  // Detect assistant responses using the current ChatGPT DOM.
  function getAssistantMessages() {
    const completedResponses = Array.from(
      document.querySelectorAll(
        '[data-chatgpt-assistant-response][data-final-response]'
      )
    );

    if (completedResponses.length) {
      return completedResponses;
    }

    const currentResponses = Array.from(
      document.querySelectorAll(
        '[data-chatgpt-assistant-response]'
      )
    );

    if (currentResponses.length) {
      return currentResponses;
    }

    // Legacy fallbacks.
    const roleBasedMessages = Array.from(
      document.querySelectorAll(
        '[data-message-author-role="assistant"]'
      )
    );

    if (roleBasedMessages.length) {
      return roleBasedMessages;
    }

    return Array.from(
      document.querySelectorAll(
        'h4[data-conversation-role="assistant"]'
      )
    );
  }

  // Get the actual message ID from the current ChatGPT response structure.
  function getMessageId(messageElement) {
    const directId =
      messageElement.getAttribute("data-dil-message-id") ||
      messageElement.getAttribute("data-response-body") ||
      messageElement.getAttribute(
        "data-chatgpt-selection-message-id"
      );

    if (directId) {
      return directId;
    }

    const nestedIdElement = messageElement.querySelector(
      "[data-dil-message-id], [data-response-body], [data-chatgpt-selection-message-id]"
    );

    if (nestedIdElement) {
      const nestedId =
        nestedIdElement.getAttribute("data-dil-message-id") ||
        nestedIdElement.getAttribute("data-response-body") ||
        nestedIdElement.getAttribute(
          "data-chatgpt-selection-message-id"
        );

      if (nestedId) {
        return nestedId;
      }
    }

    const searchIds = messageElement.getAttribute(
      "data-chatgpt-search-message-ids"
    );

    if (searchIds) {
      return searchIds.trim().split(/\s+/)[0];
    }

    return "";
  }

  // Find code blocks using the current ChatGPT markup.
  function getCodeBlocks(messageElement) {
    let codeBlocks = Array.from(
      messageElement.querySelectorAll(
        'div[data-code-block="true"] code, div[data-code-block-source="true"] code'
      )
    );

    if (!codeBlocks.length) {
      codeBlocks = Array.from(
        messageElement.querySelectorAll("pre code")
      );
    }

    return [...new Set(codeBlocks)];
  }

  function parseTsvCodeBlock(rawText) {
    if (typeof rawText !== "string") {
      return null;
    }

    const normalizedText = rawText
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n");

    const lines = normalizedText
      .split("\n")
      .filter(line => line.length > 0);

    if (!lines.length) {
      return null;
    }

    if (lines.length > MAX_ROWS) {
      warn("TSV rejected: too many rows.");
      return null;
    }

    const rows = lines.map(line => line.split("\t"));
    const columnCount = rows[0].length;

    if (
      columnCount < 2 ||
      columnCount > MAX_COLUMNS
    ) {
      return null;
    }

    const consistentColumns = rows.every(
      row => row.length === columnCount
    );

    if (!consistentColumns) {
      warn("TSV rejected: inconsistent column counts.");
      return null;
    }

    if (!normalizedText.includes("\t")) {
      return null;
    }

    return rows;
  }

  async function createFingerprint(rows) {
    const content = rows
      .map(row => row.join("\t"))
      .join("\n");

    const data = new TextEncoder().encode(content);

    const hashBuffer = await crypto.subtle.digest(
      "SHA-256",
      data
    );

    return Array.from(new Uint8Array(hashBuffer))
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");
  }

  async function sendCandidate(
    messageElement,
    codeElement,
    rows,
    blockIndex
  ) {
    if (!extensionIsAvailable()) {
      stopMonitoring("Extension context invalidated");
      return;
    }

    const messageId = getMessageId(messageElement);
    const fingerprint = await createFingerprint(rows);

    const candidateKey = [
      messageId || "unknown-message",
      blockIndex,
      fingerprint
    ].join(":");

    if (processedCandidates.has(candidateKey)) {
      return;
    }

    processedCandidates.add(candidateKey);

    try {
      chrome.runtime.sendMessage(
        {
          type: "TSV_DETECTED",
          fingerprint,
          rows,
          messageId,
          blockIndex
        },
        response => {
          if (chrome.runtime.lastError) {
            warn(
              "Could not send TSV:",
              chrome.runtime.lastError.message
            );

            processedCandidates.delete(candidateKey);
            return;
          }

          if (response && response.success === false) {
            warn(
              "Background rejected TSV:",
              response.error
            );

            processedCandidates.delete(candidateKey);
            return;
          }

          log(
            "TSV detected and sent.",
            "Rows:",
            rows.length,
            "Columns:",
            rows[0].length
          );
        }
      );
    } catch (error) {
      warn("Failed to send TSV:", error);
      processedCandidates.delete(candidateKey);
    }
  }

  async function scanConversation() {
    if (!isRunning || scanInProgress) {
      return;
    }

    if (!extensionIsAvailable()) {
      stopMonitoring("Extension context invalidated");
      return;
    }

    if (isGenerating()) {
      return;
    }

    scanInProgress = true;

    try {
      const assistantMessages = getAssistantMessages();

      for (const messageElement of assistantMessages) {
        const codeBlocks = getCodeBlocks(messageElement);

        for (
          let index = 0;
          index < codeBlocks.length;
          index++
        ) {
          const codeElement = codeBlocks[index];
          const rawText = codeElement.textContent || "";

          const rows = parseTsvCodeBlock(rawText);

          if (!rows) {
            continue;
          }

          await sendCandidate(
            messageElement,
            codeElement,
            rows,
            index
          );
        }
      }
    } catch (error) {
      warn("Conversation scan failed:", error);
    } finally {
      scanInProgress = false;
    }
  }

  function scheduleScan(delay = DEBOUNCE_MS) {
    if (!isRunning) {
      return;
    }

    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }

    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      scanConversation();
    }, delay);
  }

  function startObserver() {
    if (observer) {
      observer.disconnect();
    }

    observer = new MutationObserver(() => {
      scheduleScan();
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  function checkNavigation() {
    if (!extensionIsAvailable()) {
      stopMonitoring("Extension context invalidated");

      if (navigationInterval) {
        clearInterval(navigationInterval);
        navigationInterval = null;
      }

      return;
    }

    const currentUrl = canonicalUrl(location.href);

    if (!currentUrl || currentUrl === lastKnownUrl) {
      return;
    }

    lastKnownUrl = currentUrl;

    log("Conversation URL changed:", currentUrl);

    if (navigationTimer) {
      clearTimeout(navigationTimer);
    }

    navigationTimer = setTimeout(() => {
      navigationTimer = null;
      loadConfig();
    }, NAVIGATION_DEBOUNCE_MS);
  }

  function startNavigationMonitoring() {
    lastKnownUrl = canonicalUrl(location.href);

    window.addEventListener(
      "popstate",
      checkNavigation
    );

    window.addEventListener(
      "hashchange",
      checkNavigation
    );

    if (window.navigation) {
      window.navigation.addEventListener(
        "navigatesuccess",
        checkNavigation
      );
    }

    if (!navigationInterval) {
      navigationInterval = setInterval(
        checkNavigation,
        NAVIGATION_CHECK_INTERVAL
      );
    }
  }

  function startMonitoring() {
    if (!config || !config.conversationUrl) {
      warn("No valid source conversation is configured.");
      return;
    }

    const configuredUrl = canonicalUrl(
      config.conversationUrl
    );

    const currentUrl = canonicalUrl(location.href);

    if (!configuredUrl) {
      warn(
        "Invalid configured conversation URL:",
        config.conversationUrl
      );
      stopMonitoring("Invalid configured conversation URL");
      return;
    }

    if (configuredUrl !== currentUrl) {
      log(
        "Waiting for configured conversation URL:",
        configuredUrl
      );

      stopMonitoring("Conversation mismatch");
      return;
    }

    if (isRunning) {
      return;
    }

    isRunning = true;

    log("Configured conversation matched.");
    log("Monitoring the configured ChatGPT conversation.");

    startObserver();
    scheduleScan(500);
  }

  // Extract the saved URL from supported background response formats.
  function extractSourceUrl(response) {
    if (!response) {
      return "";
    }

    return (
      response.result?.sourceUrl ||
      response.result?.conversationUrl ||
      response.config?.sourceUrl ||
      response.config?.conversationUrl ||
      response.sourceUrl ||
      response.conversationUrl ||
      ""
    );
  }

  function loadConfig() {
    if (!extensionIsAvailable()) {
      stopMonitoring("Extension context invalidated");
      return;
    }

    chrome.runtime.sendMessage(
      {
        type: "GET_MONITOR_CONFIG"
      },
      response => {
        if (chrome.runtime.lastError) {
          warn(
            "Could not load configuration:",
            chrome.runtime.lastError.message
          );
          return;
        }

        if (!response) {
          config = null;
          stopMonitoring("No configuration response");
          warn("No configuration response received.");
          return;
        }

        const sourceUrl = extractSourceUrl(response);

        if (!sourceUrl) {
          config = null;
          stopMonitoring("No valid source conversation configured");

          warn(
            "No valid source conversation configured. Background response keys:",
            Object.keys(response)
          );

          return;
        }

        config = {
          conversationUrl: sourceUrl
        };

        const configuredUrl = canonicalUrl(sourceUrl);
        const currentUrl = canonicalUrl(location.href);

        if (!configuredUrl) {
          stopMonitoring("Invalid configured conversation URL");

          warn(
            "The configured source URL is invalid:",
            sourceUrl
          );

          return;
        }

        if (configuredUrl !== currentUrl) {
          stopMonitoring("Conversation mismatch");

          log(
            "Waiting for configured conversation URL:",
            configuredUrl
          );

          return;
        }

        startMonitoring();
      }
    );
  }

  chrome.runtime.onMessage.addListener(
    (message, sender, sendResponse) => {
      if (!message || !message.type) {
        return;
      }

      if (message.type === "CONFIG_UPDATED") {
        log("Configuration updated.");

        stopMonitoring("Configuration updated");
        loadConfig();

        sendResponse({ success: true });
        return;
      }

      if (message.type === "SCAN_CONVERSATION") {
        scheduleScan(100);

        sendResponse({ success: true });
      }
    }
  );

  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) {
        scheduleScan(200);
      }
    }
  );

  window.addEventListener("beforeunload", () => {
    stopMonitoring("Page unloading");

    if (navigationInterval) {
      clearInterval(navigationInterval);
      navigationInterval = null;
    }
  });

  log("Content script loaded.");

  startNavigationMonitoring();
  loadConfig();
})();
