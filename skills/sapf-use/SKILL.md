---
name: sapf-use
description: >-
  Synchronize local folders with Google Drive using sapf (cli-sapf) after setup.
  Use for checking diffs (status), pushing local files to Drive (push), pulling
  Drive files locally (pull), forcing transfers (--force), pruning orphans (--delete),
  managing multi-account targets (.sapf.json), and configuring .sapfignore rules.
---

# sapf Daily Sync & Operations

Use this skill once `sapf` is installed and initialized (`.sapf.json` exists). If setup or login is missing, switch to `sapf-setup`.

## Standard Agent Workflow

Follow this sequence before modifying remote or local files:

```bash
sapf target list --json
sapf status --json
sapf push --dry-run          # or: sapf pull --dry-run
sapf push                    # or: sapf pull
```

## Sync Commands

### Inspect Diff (`status`)
Compares local files against Drive via streaming MD5 without modifying anything:
```bash
sapf status [--target <name> | --all] [--concurrency <n>] [--json]
```

### Push Local → Google Drive (`push`)
```bash
sapf push [options]
```
| Flag | Effect |
| :--- | :--- |
| `-t, --target <name>` | Push a specific target from `.sapf.json` (defaults to `defaultTarget`) |
| `--all` | Push to every target in `.sapf.json` |
| `--dry-run` | Preview planned actions without writing to Drive |
| `--delete` | Move remote files/folders absent locally to **Drive Trash** (`trashed: true`) |
| `--force` | Re-upload files even when local and Drive MD5 checksums match |
| `--concurrency <n>` | Parallel API transfers (default: `4`) |

### Pull Google Drive → Local (`pull`)
```bash
sapf pull [options]
```
| Flag | Effect |
| :--- | :--- |
| `-t, --target <name>` | Pull from a specific target (defaults to `defaultTarget`) |
| `--all` | Pull from every target in `.sapf.json` |
| `--dry-run` | Preview planned local changes without downloading or deleting |
| `--delete` | Delete local tracked files and empty folders absent on Drive (ignored files are preserved) |
| `--force` | Re-download files even when MD5 checksums match |
| `--concurrency <n>` | Parallel downloads (default: `4`) |

## Managing Targets & Exclusions

### Targets (`.sapf.json`)
```bash
sapf target list [--json]
sapf target add <name> --profile <p> --folder <id|url> [--root-dir <dir>] [--ignore-file <file>] [--default]
sapf target default <name>
sapf target remove <name>
sapf open [--target <name>] [--no-open]
```

To update an existing target's folder, profile, `rootDir`, or `ignoreFile`, re-run `sapf target add <same-name> ...`.

### Exclusions (`.sapfignore`)
- Uses standard `.gitignore` syntax (including negation `!file.log`).
- Each target can specify its own `ignoreFile` (e.g. `.sapfignore.pro`).
- Always ignored automatically on both `push` and `pull`: `.git/`, `.sapf.json`, `.sapfignore`, `.sapfignore.*`, `.sapfrc.json`, `.DS_Store`, `Thumbs.db`.

## Global Flags & Session Utilities

Available on all commands: `-A, --auth <path>`, `--creds <path>`, `-v, --verbose`, `--json`.

```bash
sapf profiles [--json]
sapf whoami [--profile <name>] [--json]
sapf logout [--profile <name>]
```

## Safety & Edge Cases

- **Native Google Docs/Sheets/Slides** (`application/vnd.google-apps.*`): never overwritten or trashed on `push`, skipped with a warning on `pull`.
- **Dry-run before destructive flags**: always run `--dry-run` and confirm with the user before using `--delete` (especially `pull --delete`, which unlinks local files).
- **Duplicate Drive names**: `sapf` targets the most recently modified copy and emits a warning without deleting duplicates.
- **Not yet implemented**: `--watch` and `clone` are planned for a future release — do not invoke them.
- For error codes (`TOKEN_EXPIRED`, `DRIVE_API_ERROR`, `TARGET_NOT_FOUND`, etc.), read [references/troubleshooting.md](references/troubleshooting.md).
