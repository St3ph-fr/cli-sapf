# sapf Troubleshooting Reference

| Error Code / Symptom | Likely Cause | Resolution |
| :--- | :--- | :--- |
| `CREDENTIALS_NOT_FOUND` | No `credentials.json` saved globally or for the profile | Run `sapf setup --creds <path>` (or `--profile <name>`) |
| `CREDENTIALS_INVALID` | Service Account or Web client JSON provided instead of Desktop app | Create an OAuth 2.0 **Desktop app** client in GCP Console and re-run `sapf setup` |
| `TOKEN_NOT_FOUND` | Profile or `-A` file has not been authenticated yet | Run `sapf login [--profile <name>]` or `sapf -A <path> login` |
| `TOKEN_EXPIRED` / `invalid_grant` | Token revoked or GCP app still in *Testing* mode (7-day expiry) | Switch GCP Auth Platform Audience to **In production**, then run `sapf login` |
| `DRIVE_API_ERROR` (404) | Folder missing, trashed, wrong account, or `drive.file` scope used on a manually created folder | Verify account via `sapf whoami`; re-login with `--scope drive` if accessing an existing Drive folder |
| `DRIVE_API_ERROR` (403) | Drive API disabled in GCP project or read-only folder permissions | Enable `drive.googleapis.com` in GCP Console and verify write access to the Drive folder |
| `CONFIG_NOT_FOUND` | No `.sapf.json` in current working directory | `cd` into the project root or run `sapf init` |
| `TARGET_NOT_FOUND` | Target name passed to `--target` is not in `.sapf.json` | Check configured targets with `sapf target list --json` |
| `FOLDER_ID_INVALID` | Malformed Drive folder ID or URL | Pass a raw folder ID or `https://drive.google.com/drive/folders/<ID>` |
