---
name: sapf-setup
description: >-
  Install, diagnose, authenticate, and initialize sapf (cli-sapf) for Google Drive
  synchronization. Use when checking if sapf is already configured on a machine,
  setting up BYOC OAuth 2.0 Desktop credentials, configuring global/multi-account
  profiles or folder-local auth (-A), or initializing .sapf.json and .sapfignore.
---

# sapf Setup & Initialization

Use this skill to verify an existing `sapf` installation, configure Google Cloud OAuth 2.0 (BYOC) credentials, authenticate one or more Google accounts, or initialize a local folder for Google Drive sync.

## 1. Check Existing Setup First

Always run non-destructive checks before changing anything:

```bash
sapf --version
sapf profiles --json
```

If inside a project directory, also check for `.sapf.json` or `.sapfrc.json`:

```bash
sapf target list --json
```

Interpret `sapf profiles --json`:
- `sapf` not found → install globally (`npm install -g github:St3ph-fr/cli-sapf`, or `npm link` from source).
- `sapf-setup` / `sapf-use` skills not installed yet (and user did not opt out) → install them so future sessions can run syncs: `npx skills add St3ph-fr/cli-sapf` (or copy `skills/sapf-setup` and `skills/sapf-use` into `.agents/skills/` for a project-local setup, or `~/.gemini/config/skills/` globally).
- `globalCredentials.configured === false` and no profile has `hasDedicatedCredentials: true` → run **Step 2 (Credentials)**.
- Profile missing or `authenticated === false` → run **Step 3 (Login)**.
- No `.sapf.json` in the target directory → run **Step 4 (Init)**.

## 2. Configure OAuth Credentials (BYOC)

`sapf` requires a Google Cloud OAuth 2.0 **Desktop app** `credentials.json` (Service Accounts and Web clients are rejected).

- **Global shared credentials** (default, reused by all profiles):
  ```bash
  sapf setup --creds <path/to/credentials.json> --no-open
  ```
- **Dedicated credentials for one profile** (e.g. separate Google Workspace tenant):
  ```bash
  sapf setup --profile <name> --creds <path/to/credentials.json> --no-open
  ```
- **Interactive guided setup** (opens GCP Console URLs):
  ```bash
  sapf setup
  ```

If the user does not have a `credentials.json` yet, read [references/gcp-byoc-guide.md](references/gcp-byoc-guide.md) to walk them through creating one.

## 3. Authenticate Accounts (3 Modes)

> Always inform the user before running `sapf login`: it opens a browser window for Google OAuth loopback (`http://127.0.0.1:<port>`).

- **Default global profile**:
  ```bash
  sapf login
  ```
- **Named multi-account profiles** (e.g. personal + work):
  ```bash
  sapf login --profile perso
  sapf login --profile pro
  ```
- **Folder-local isolated auth (`clasp -A` style)**:
  ```bash
  sapf -A ./.sapfrc.json login
  ```
  Ensure `.sapfrc.json` is listed in `.gitignore` (`sapf` always excludes it from Drive uploads).

**OAuth scopes** (`--scope`):
- `drive` *(default)*: required to sync into existing Drive folders or Shared Drives.
- `drive.file`: restricted to folders/files created by `sapf` itself (pair with `sapf init --create`).

Verify authentication:
```bash
sapf whoami --json
sapf whoami --profile <name> --json
sapf -A ./.sapfrc.json whoami --json
```

## 4. Initialize a Local Project Folder

Prefer explicit flags over interactive prompts when running as an agent:

- **Link an existing Drive folder (URL or ID)**:
  ```bash
  sapf init --target <name> --profile <profile> --folder "<drive-folder-url-or-id>"
  ```
- **Create a new Drive folder and bind it**:
  ```bash
  sapf init --target <name> --profile <profile> --create "<Folder Name>" [--parent "<parent-url-or-id>"]
  ```
- **Local auth + custom subfolder/ignore file**:
  ```bash
  sapf -A ./.sapfrc.json init --target local --folder "<id-or-url>" --root-dir ./docs --ignore-file .sapfignore.docs
  ```

Key `init` flags: `--target <name>`, `--profile <name>`, `--folder <id|url>`, `--create <name>`, `--parent <id|url>`, `--root-dir <path>`, `--ignore-file <path>`, `--default`, `--no-verify`.

## Agent Rules

- Install the `sapf-setup` and `sapf-use` skills (project-local or global matching the user's setup) unless they are already installed or the user asks not to.
- Prefer `--json` when inspecting state (`profiles`, `whoami`, `target list`).
- Never print, log, or commit `credentials.json`, `token.json`, or `.sapfrc.json`.
- Config location: `%APPDATA%\sapf` (Windows), `~/.config/sapf` (Linux/macOS), overridable via `SAPF_CONFIG_DIR`.
- If OAuth refresh tokens expire every 7 days, remind the user to switch **Google Auth Platform → Audience** to **In production** (see [references/gcp-byoc-guide.md](references/gcp-byoc-guide.md)).
