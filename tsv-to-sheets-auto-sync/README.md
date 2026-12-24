# TSV to Sheets Auto Sync

**Version:** 0.1.1

A Chrome Manifest V3 extension that monitors one configured ChatGPT conversation and automatically transfers valid TSV code blocks to Google Sheets.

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
- Supports different Google accounts and destination spreadsheets.
- Supports multiple OAuth clients within the same Google Cloud project.

## Requirements

- Google Chrome 105 or newer.
- Google Sheets API enabled in Google Cloud.
- Correct Chrome Extension OAuth client ID.
- Access to the destination Google spreadsheet.
- Configured ChatGPT conversation open in Chrome.
- Google account authorization through the extension.

## Setup

1. Open `chrome://extensions/`.
2. Enable Developer mode.
3. Select **Load unpacked**.
4. Select the extension folder.
5. Open the extension popup.
6. Sign in with Google.
7. Enter the spreadsheet URL.
8. Load worksheet tabs.
9. Select the destination worksheet.
10. Enter the starting row.
11. Enter the ChatGPT conversation URL.
12. Save settings.

## Transfer Behavior

All data starts in column E.

The extension checks the destination area E:ZZ from the configured starting row and writes after the last occupied row.

It uses an explicit Google Sheets API cell range for each write.

Successful transfer fingerprints are stored locally, with a maximum of 5,000 records.

## Google OAuth and Multiple Users

The extension uses Google OAuth 2.0 to authenticate users and obtain permission to write to Google Sheets.

### Extension ID and OAuth Client ID

- Every distinct Chrome extension ID requires its own **Chrome Extension OAuth client** when using this authentication configuration.
- Multiple OAuth clients can be created within the same Google Cloud project.
- Each Chrome Extension OAuth client must be registered with the corresponding extension ID.
- The OAuth client ID identifies the extension, not the Google account or spreadsheet.
- A different extension ID does not require a different Google Cloud project.
- The OAuth client ID is not a password or private credential.

### Multiple Google Accounts and Spreadsheets

Different users can use the same extension with their own Google accounts and spreadsheets.

For example:

| User | Extension ID | OAuth Client | Google Account | Spreadsheet |
|---|---|---|---|---|
| User 1 | Extension ID A | OAuth Client A | Account A | Spreadsheet A |
| User 2 | Extension ID B | OAuth Client B | Account B | Spreadsheet B |
| User 3 | Extension ID C | OAuth Client C | Account C | Spreadsheet C |

The following rules apply:

1. Each user can sign in using their own Google account.
2. Each user can configure their own Google spreadsheet.
3. Each account can access only spreadsheets it has permission to access.
4. The extension does not need to know or store another user's Google password.
5. A user does not need a separate Google Cloud project.
6. Different users can use OAuth clients created within the same Google Cloud project.
7. A new OAuth client is required when a new extension ID is used with this authentication setup, not simply because a different Google account or spreadsheet is used.
8. If multiple users install an extension with the same fixed extension ID, they can use the same OAuth client ID while signing in with their individual Google accounts.

### Sharing the Extension With Other People

For manually distributed unpacked extensions:

1. The user downloads the extension files.
2. The user loads the extension into Chrome.
3. Chrome assigns an extension ID.
4. The extension ID must be registered in Google Cloud as a Chrome Extension OAuth client.
5. The corresponding OAuth client ID must be configured in the user's `manifest.json`.
6. The user reloads the extension.
7. The user signs in with their own Google account.
8. The user configures their own spreadsheet.

For multiple users, separate OAuth clients can be created in the same Google Cloud project.

### Important Distribution Considerations

- If an extension is loaded unpacked without a fixed public key, its ID can differ between installations.
- A consistent extension ID can be maintained using the same extension signing identity or a common Chrome Web Store distribution.
- When using a common extension ID, users can share the same OAuth client configuration.
- Never distribute or expose the private `.pem` signing key.
- The OAuth consent screen must be configured appropriately for the intended users.
- If the OAuth application is in Testing mode, access may be restricted to configured test users.
- Public distribution using sensitive or restricted Google scopes may require Google's OAuth verification.
- Each user must authorize the extension and have access to their intended spreadsheet.

## Service Worker Behavior

Chrome Manifest V3 service workers are event-driven.

The service worker can become inactive when idle.

This is normal.

Chrome automatically starts it again when an extension event requires it.

Do not use permanent timers or artificial keep-alive loops.

## Extension Reload

Whenever extension files are changed:

1. Open `chrome://extensions/`.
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
- Each distinct extension ID needs a corresponding OAuth client when using the current Chrome Extension OAuth configuration.
- The extension does not automatically create OAuth clients for new users.
- Users must authorize their own Google accounts.
- The extension cannot write to spreadsheets that the authenticated account cannot access.

## Files

- `manifest.json`: Extension configuration, permissions, and OAuth client ID.
- `background.js`: Google Sheets API, authentication, storage, and transfers.
- `content.js`: ChatGPT monitoring and TSV detection.
- `popup.html`: Extension settings interface.
- `popup.css`: Popup styling.
- `popup.js`: Popup functionality.
- `README.md`: Project documentation.
