# sapf — Sync Antigravity Project Folder

`sapf` (`cli-sapf`) is a command-line tool inspired by [`@google/clasp`](https://github.com/google/clasp) to synchronize a local project folder (files & nested directories) to **Google Drive** via the **Google Drive API v3**.

## Key Features

- **Bring Your Own Credentials (BYOC) OAuth 2.0**: Desktop App loopback authentication (`http://127.0.0.1:<port>`) with PKCE — works cleanly on personal Google Drive accounts (unlike Service Accounts, which have no storage quota on personal Drives).
- **Multi-account profiles**: Authenticate multiple Google accounts (`sapf login --profile perso`, `sapf login --profile pro`) and optionally bind dedicated OAuth `credentials.json` per profile (e.g. Google Workspace internal app for work) or use a clasp-style local token file (`-A ./.sapfrc.json`).
- **Multi-target projects (`.sapf.json`)**: A single local folder can synchronize to one or several `(profile, Drive folder)` targets — each with its own `rootDir` and `.sapfignore` file.
- **Incremental MD5 diff**: Streams local MD5 hashes and compares them against Drive's `md5Checksum` to upload only new or modified files.
- **Safe by default**:
  - `.git/`, `.sapf.json`, `.sapfignore*`, and `.sapfrc.json` are always excluded.
  - `--delete` moves remote orphans to **Google Drive Trash** (`trashed: true`), never permanent deletion.
  - Native Google Docs, Sheets, and Slides (`application/vnd.google-apps.*`) are never overwritten or trashed.
  - `--dry-run` previews every operation without modifying Drive.

---

## Requirements

- **Node.js >= 20**
- A Google Cloud project with the **Google Drive API** enabled and an OAuth 2.0 **Desktop app** client (`credentials.json`).

---

## Installation

### From source (local development)

```bash
git clone https://github.com/St3ph-fr/cli-sapf.git sapf
cd sapf
npm install
npm run build
npm link
```

Verify the installation:

```bash
sapf --help
```

---

## Quick Start (GCP BYOC Setup)

### 1. Create your Google Cloud OAuth Desktop credentials

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create (or select) a project.
2. Enable the **Google Drive API**:
   `https://console.cloud.google.com/apis/library/drive.googleapis.com`
3. Configure **Google Auth Platform → Audience**:
   `https://console.cloud.google.com/auth/audience`
   - **Important**: Switch the publishing status to **In production** (you do **not** need to submit for Google verification for personal use). If left in *Testing* mode, Google expires OAuth refresh tokens every **7 days**.
4. Go to **Google Auth Platform → Clients**:
   `https://console.cloud.google.com/auth/clients`
   - Click **Create Client** → Application type: **Desktop app**.
   - Download the JSON file (`credentials.json`).

### 2. Register `credentials.json` with `sapf`

Interactive setup (can open the GCP pages for you):

```bash
sapf setup
```

Or non-interactive:

```bash
sapf setup --creds /path/to/credentials.json
```

> To bind a dedicated GCP OAuth client to a specific profile (e.g. a corporate Google Workspace tenant):
> ```bash
> sapf setup --profile pro --creds /path/to/pro-credentials.json
> ```

### 3. Authenticate one or more Google accounts

```bash
# Default profile
sapf login

# Or named profiles for multi-account sync
sapf login --profile perso
sapf login --profile pro

# Optional: restrict OAuth scope to files created by sapf only
sapf login --profile restricted --scope drive.file
```

Check connected accounts:

```bash
sapf profiles
sapf whoami --profile perso
```

### 4. Initialize a local folder and push to Google Drive

```bash
cd /path/to/my-project

# Interactive setup
sapf init

# Or non-interactive (existing Drive folder URL or ID)
sapf init --target perso --profile perso --folder "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr"

# Or create a new folder directly on Drive
sapf init --target perso --profile perso --create "My Project Backup"
```

Preview and synchronize:

```bash
sapf status
sapf push --dry-run
sapf push
sapf open
```

---

## Multi-Account & Multi-Target Workflow

A single local project can push different subsets of files to different Google accounts and Drive folders:

```bash
# Add a second target syncing only ./docs to a work account with its own ignore file
sapf target add pro \
  --profile pro \
  --folder "https://drive.google.com/drive/folders/1ProFolderId..." \
  --root-dir ./docs \
  --ignore-file .sapfignore.pro

# Inspect targets
sapf target list

# Push to one specific target
sapf push --target pro

# Push to every configured target in .sapf.json
sapf push --all
```

Example `.sapf.json`:

```json
{
  "version": 1,
  "defaultTarget": "perso",
  "targets": {
    "perso": {
      "profile": "perso",
      "rootFolderId": "1AbCdEfGhIjKlMnOpQrStUvWxYz",
      "rootDir": ".",
      "ignoreFile": ".sapfignore"
    },
    "pro": {
      "profile": "pro",
      "rootFolderId": "1ZyXwVuTsRqPoNmLkJiHgFeDcBa",
      "rootDir": "./docs",
      "ignoreFile": ".sapfignore.pro"
    }
  }
}
```

### Local per-project auth (`-A` flag, `clasp`-style)

Just like `clasp -A ./.clasprc.json`, you can isolate tokens inside a local file:

```bash
sapf -A ./.sapfrc.json login
sapf -A ./.sapfrc.json whoami
sapf -A ./.sapfrc.json push
```

*(Make sure `.sapfrc.json` is in your `.gitignore` — `sapf` always excludes it from Drive uploads automatically.)*

---

## Command Reference

| Command | Description |
| :--- | :--- |
| `sapf setup [--profile <name>] [--creds <path>]` | Guided BYOC setup and validation of `credentials.json` |
| `sapf login [--profile <name>] [--scope drive\|drive.file]` | Authenticate a Google account via OAuth 2.0 loopback |
| `sapf logout [--profile <name>]` | Revoke and remove stored OAuth tokens |
| `sapf whoami [--profile <name>]` | Display authenticated email, scope, and credentials source |
| `sapf profiles` | List all configured authentication profiles |
| `sapf init [options]` | Initialize `.sapf.json` and `.sapfignore` in the current folder |
| `sapf target list\|add\|remove\|default` | Manage multiple Drive targets in `.sapf.json` |
| `sapf status [--target <name> \| --all]` | Show MD5 diff between local files and Google Drive |
| `sapf push [--target <name> \| --all] [--dry-run] [--delete] [--force]` | Synchronize local folder → Google Drive |
| `sapf open [--target <name>]` | Open the destination Drive folder in the browser |

Global options available on all commands:
- `-A, --auth <path>` — Use a local token file instead of a global profile
- `--creds <path>` — Explicit path to `credentials.json`
- `-v, --verbose` — Enable debug output
- `--json` — Machine-readable JSON output

Environment variables:
- `SAPF_CONFIG_DIR` — Override default config directory (`%APPDATA%\sapf` on Windows, `~/.config/sapf` on Linux/macOS)

---

## Roadmap (v1.1+)

- `sapf pull` — Download changes from Google Drive to local folder
- `sapf push --watch` — Continuous file watching (`chokidar`)
- `sapf clone <folderId>` — Clone an existing Google Drive folder locally

## License

MIT
