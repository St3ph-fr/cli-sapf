# Google Cloud OAuth 2.0 (BYOC) Setup Guide

Follow these steps when the user does not yet have a `credentials.json` file for `sapf`:

1. **Select or create a GCP project** in [Google Cloud Console](https://console.cloud.google.com/).
2. **Enable Google Drive API**:
   `https://console.cloud.google.com/apis/library/drive.googleapis.com`
3. **Set OAuth Audience to Production** *(critical)*:
   `https://console.cloud.google.com/auth/audience`
   - Set publishing status to **In production** (no Google verification submission is needed for personal use).
   - Leaving the app in **Testing** causes Google to revoke `refresh_token` every **7 days**.
4. **Create a Desktop app OAuth Client**:
   `https://console.cloud.google.com/auth/clients`
   - Click **Create Client** → Application type: **Desktop app**.
   - Download the JSON file (`credentials.json`).
5. **Add your Google account as a developer / test user** in **Google Auth Platform → Audience**:
   `https://console.cloud.google.com/auth/audience`
   - Ensure your Google account email is added so it is authorized to authenticate with this OAuth client.
6. **Register it with `sapf`**:
   ```bash
   sapf setup --creds <path/to/credentials.json> --no-open
   ```

## Why Desktop OAuth instead of a Service Account?

Personal Google Drive accounts have no storage quota allocated to Service Accounts, so uploads fail outside Google Workspace Shared Drives. Desktop OAuth 2.0 with loopback (`http://127.0.0.1:<port>`) and PKCE authenticates directly as the user's Google account.

## Scope Choice

| Scope | Flag | When to use |
| :--- | :--- | :--- |
| Full Drive | `--scope drive` *(default)* | Syncing to existing Drive folders, folders created in the web UI, or Shared Drives |
| App-created only | `--scope drive.file` | Minimal access; must create the root folder via `sapf init --create` |
