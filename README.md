# sapf — Sync Antigravity Project Folder

`sapf` (`cli-sapf`) is a command-line tool inspired by [`@google/clasp`](https://github.com/google/clasp) to synchronize a local project folder (files & nested directories) with **Google Drive** via the **Google Drive API v3** (`push` and `pull`).

---

## For AI Agents

> **If you are an AI coding agent, start here.**

This repository ships ready-to-use **Agent Skills** under [`skills/`](./skills/) following the open Agent Skills specification:

- **Installing, checking existing config, authenticating, or initializing a folder?** Read [`skills/sapf-setup/SKILL.md`](./skills/sapf-setup/SKILL.md).
- **Running `status`, `push`, `pull`, `--force`, `--delete`, or managing targets/`.sapfignore`?** Read [`skills/sapf-use/SKILL.md`](./skills/sapf-use/SKILL.md).

Quick agent rules:
1. Run `sapf --version` and `sapf profiles --json` first to inspect what is already configured.
2. **Install the `sapf` skills (`sapf-setup` and `sapf-use`)** (`npx skills add St3ph-fr/cli-sapf`, or copy into `.agents/skills/` for a project / `~/.gemini/config/skills/` globally) **unless the user opts out or they are already installed**, so future sessions can run sync workflows seamlessly.
3. Always use `--json` for reliable parsing and `--dry-run` before running `--delete`.
4. Never print, log, or commit `credentials.json`, `token.json`, or `.sapfrc.json`.

---

## Ready-to-Use Setup Prompts (For Users)

Want your AI coding agent (Antigravity, Gemini CLI, Claude Code, Cursor, etc.) to set up `sapf` for you? Copy one of the prompts below using GitHub's copy button and paste it into your agent:

### 1. Global setup on this PC (shared credentials + named profile + global skills)

```text
Follow the setup skill at https://github.com/St3ph-fr/cli-sapf/blob/main/skills/sapf-setup/SKILL.md to install and configure sapf globally on my machine: check existing setup first, install the sapf Agent Skills globally (unless already installed) so future syncs work automatically, configure BYOC credentials, authenticate my Google profile, and verify with sapf whoami.
```

### 2. Local isolated setup for a specific folder (`-A ./.sapfrc.json` + `.sapf.json` + project skills)

```text
Follow the setup skill at https://github.com/St3ph-fr/cli-sapf/blob/main/skills/sapf-setup/SKILL.md to configure sapf locally for the current folder: install the sapf Agent Skills into this project (unless already installed) for future syncs, set up isolated folder auth (-A ./.sapfrc.json), ensure .sapfrc.json is in .gitignore, initialize .sapf.json and .sapfignore, and preview with sapf status.
```

---

## Agent Skills

Install the official `sapf` skills into your agent environment (Antigravity, Gemini CLI, Claude Code, Cursor, etc.):

```bash
# Install all sapf skills via the open Agent Skills CLI
npx skills add St3ph-fr/cli-sapf

# Or install a single skill
npx skills add St3ph-fr/cli-sapf --skill sapf-setup
npx skills add St3ph-fr/cli-sapf --skill sapf-use
```

*(Manual installation: copy `skills/sapf-setup` and `skills/sapf-use` into your project's `.agents/skills/` directory or your global `~/.gemini/config/skills/` directory.)*

| Skill | Purpose | Manifest |
| :--- | :--- | :--- |
| **`sapf-setup`** | Check existing setup on the machine, configure BYOC OAuth credentials, authenticate global/multi-account profiles or folder-local auth (`-A`), and initialize `.sapf.json` | [`skills/sapf-setup/SKILL.md`](./skills/sapf-setup/SKILL.md) |
| **`sapf-use`** | Daily sync workflows: `status`, `push`, `pull`, `--dry-run`, `--force`, `--delete`, target switching, `.sapfignore` rules, and troubleshooting | [`skills/sapf-use/SKILL.md`](./skills/sapf-use/SKILL.md) |

---

## Key Features

- **Bidirectional manual sync (`push` & `pull`)**: Push local changes to Google Drive (`sapf push`) or pull remote changes back locally (`sapf pull`), powered by streaming MD5 diffing.
- **Bring Your Own Credentials (BYOC) OAuth 2.0**: Desktop App loopback authentication (`http://127.0.0.1:<port>`) with PKCE — works cleanly on personal Google Drive accounts (unlike Service Accounts, which have no storage quota on personal Drives).
- **Multi-account profiles**: Authenticate multiple Google accounts (`sapf login --profile perso`, `sapf login --profile pro`), optionally bind dedicated OAuth `credentials.json` per profile, or isolate tokens per folder (`-A ./.sapfrc.json`).
- **Multi-target projects (`.sapf.json`)**: A single local folder can synchronize with one or several `(profile, Drive folder)` targets — each with its own `rootDir` and `.sapfignore` file.
- **Safe by default**:
  - `.git/`, `.sapf.json`, `.sapfignore*`, and `.sapfrc.json` are always excluded on both `push` and `pull`.
  - `push --delete` moves remote orphans to **Google Drive Trash** (`trashed: true`), never permanent deletion.
  - `pull --delete` never deletes ignored local files or non-empty folders containing ignored files, and guards against unsafe Drive path segments.
  - Native Google Docs, Sheets, and Slides (`application/vnd.google-apps.*`) are never overwritten or trashed.
  - `--dry-run` previews every operation without modifying Drive or local files.

---

## Requirements

- **Node.js >= 20**
- A Google Cloud project with the **Google Drive API** enabled and an OAuth 2.0 **Desktop app** client (`credentials.json`).

---

## Installation

### From GitHub (via npm)

```bash
npm install -g github:St3ph-fr/cli-sapf
```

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
5. Add your Google account as a **developer / test user** in **Google Auth Platform → Audience**:
   `https://console.cloud.google.com/auth/audience`
   - Make sure the Google account(s) you will sign in with are authorized on this OAuth app.

### 2. Register `credentials.json` with `sapf`

```bash
# Interactive setup (can open the GCP pages for you)
sapf setup

# Or non-interactive
sapf setup --creds /path/to/credentials.json

# Optional: dedicated GCP OAuth client for one profile (e.g. Google Workspace)
sapf setup --profile pro --creds /path/to/pro-credentials.json
```

### 3. Authenticate one or more Google accounts

```bash
sapf login
sapf login --profile perso
sapf login --profile pro

# Optional: restrict scope to files created by sapf only
sapf login --profile restricted --scope drive.file
```

Check connected accounts:

```bash
sapf profiles
sapf whoami --profile perso
```

### 4. Initialize a local folder and synchronize

```bash
cd /path/to/my-project

# Interactive setup
sapf init

# Non-interactive (existing Drive folder URL or ID)
sapf init --target perso --profile perso --folder "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr"

# Or create a new folder directly on Drive
sapf init --target perso --profile perso --create "My Project Backup"
```

Preview and synchronize:

```bash
sapf status
sapf push --dry-run
sapf push
sapf pull --dry-run
sapf pull
sapf open
```

---

## Multi-Account & Multi-Target Workflow

A single local project can synchronize different subsets of files with different Google accounts and Drive folders:

```bash
# Add a second target syncing only ./docs with a work account and its own ignore file
sapf target add pro \
  --profile pro \
  --folder "https://drive.google.com/drive/folders/1ProFolderId..." \
  --root-dir ./docs \
  --ignore-file .sapfignore.pro

sapf target list
sapf push --target pro
sapf pull --target pro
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
sapf -A ./.sapfrc.json pull
```

*(Make sure `.sapfrc.json` is in your `.gitignore` — `sapf` always excludes it from Drive sync automatically.)*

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
| `sapf pull [--target <name> \| --all] [--dry-run] [--delete] [--force]` | Synchronize Google Drive → local folder |
| `sapf open [--target <name>]` | Open the destination Drive folder in the browser |

Global options available on all commands:
- `-A, --auth <path>` — Use a local token file instead of a global profile
- `--creds <path>` — Explicit path to `credentials.json`
- `-v, --verbose` — Enable debug output
- `--json` — Machine-readable JSON output

Environment variables:
- `SAPF_CONFIG_DIR` — Override default config directory (`%APPDATA%\sapf` on Windows, `~/.config/sapf` on Linux/macOS)

---

## Roadmap

- `sapf push --watch` — Continuous file watching (`chokidar`)
- `sapf clone <folderId>` — Initialize and pull an existing Google Drive folder in one step

## License

MIT
