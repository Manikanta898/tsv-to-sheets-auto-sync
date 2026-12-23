# TSV to Sheets Auto Sync

Version 0.1.1

A Chrome Manifest V3 extension that monitors one configured ChatGPT conversation and transfers valid TSV code blocks to Google Sheets.

## Features

- Detects completed assistant responses containing TSV code blocks.
- Transfers multiple rows and columns.
- Starts writing in column E.
- Finds the next available row.
- Stores successful transfer fingerprints in Chrome local storage.
- Retains up to 5,000 recent transfer records.
- Prevents repeated processing within a page session.
- Supports selecting a specific worksheet tab.
- Handles ChatGPT single-page navigation.
- Handles extension messaging errors.

## Requirements

- Google Chrome 105 or newer.
- Google Sheets API enabled in Google Cloud.
- Correct Chrome Extension OAuth client ID.
- Access to the destination Google spreadsheet.
- Configured ChatGPT conversation open in Chrome.

## Setup

1. Open chrome://extensions/.
2. Enable Developer mode.
3. Select Load unpacked.
4. Select the extension folder.
5. Open the extension popup.
6. Sign in with Google.
7. Enter the spreadsheet URL.
8. Load worksheet tabs.
9. Select the destination worksheet.
10. Enter the starting row.
11. Enter the ChatGPT conversation URL.
12. Save settings.

## Transfer behavior

All data starts in column E.

The extension checks the destination area E:ZZ from the configured starting row and writes after the last occupied row.

It uses an explicit Google Sheets API cell range for each write.

Successful transfer fingerprints are stored locally, with a maximum of 5,000 records.

## Service worker behavior

Chrome Manifest V3 service workers are event-driven.

The service worker can become inactive when idle. This is normal.

Chrome automatically starts it again when an extension event requires it.

Do not use permanent timers or artificial keep-alive loops.

## Extension reload

Whenever extension files are changed:

1. Open chrome://extensions/.
2. Locate TSV to Sheets Auto Sync.
3. Click Reload.
4. Refresh the configured ChatGPT conversation.

An existing content script cannot reconnect after its extension context has been invalidated.

## Limitations

- Only one ChatGPT conversation is monitored.
- Chrome must remain running.
- The configured conversation tab must remain open.
- Only valid tab-separated code blocks are transferred.
- Successful fingerprints are stored in the current Chrome profile.
- The extension does not synchronize its transfer ledger across devices.
- External simultaneous writers can still create a race between checking and writing.

## Files

- manifest.json: Extension configuration and permissions.
- background.js: Google Sheets API, authentication, storage, and transfers.
- content.js: ChatGPT monitoring and TSV detection.
- popup.html: Extension settings interface.
- popup.css: Popup styling.
- popup.js: Popup functionality.
- README.md: Project documentation.