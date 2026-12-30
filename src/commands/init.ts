import path from 'node:path';
import { input, select } from '@inquirer/prompts';
import pc from 'picocolors';
import { getAuthenticatedClient } from '../auth/oauth-flow.js';
import { DEFAULT_PROFILE, validateProfileName } from '../auth/paths.js';
import { listProfiles } from '../auth/token-store.js';
import { ensureDefaultIgnoreFile } from '../config/ignore.js';
import {
  SAPF_IGNORE_FILENAME,
  projectConfigExists,
  readProjectConfig,
  upsertTarget,
  validateTargetName,
  writeProjectConfig,
} from '../config/project-config.js';
import { DRIVE_FOLDER_MIME, GoogleDriveClient } from '../drive/client.js';
import { buildDriveFolderUrl, extractDriveFolderId } from '../drive/folder-id.js';
import { SapfError } from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';

export interface InitCommandOptions {
  cwd?: string;
  target?: string;
  profile?: string;
  folder?: string;
  create?: string;
  parent?: string;
  rootDir?: string;
  ignoreFile?: string;
  authPath?: string;
  creds?: string;
  makeDefault?: boolean;
  verify?: boolean;
}

export async function runInitCommand(options: InitCommandOptions, logger: Logger): Promise<void> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const hasExisting = await projectConfigExists(cwd);
  const existingConfig = hasExisting ? await readProjectConfig(cwd) : null;

  if (options.folder && options.create) {
    throw new SapfError('VALIDATION_ERROR', 'Use either --folder or --create, not both.');
  }

  let targetName = options.target ? validateTargetName(options.target) : undefined;
  let profile = options.profile ? validateProfileName(options.profile) : undefined;
  let folderInput = options.folder;
  let createFolderName = options.create;
  let parentInput = options.parent;
  let rootDir = options.rootDir ?? '.';
  let ignoreFile = options.ignoreFile ?? SAPF_IGNORE_FILENAME;

  const interactive = !folderInput && !createFolderName && process.stdin.isTTY;

  if (!targetName) {
    if (interactive) {
      const defaultName = existingConfig ? '' : 'default';
      const entered = await input({
        message: 'Target name (e.g. default, perso, pro):',
        default: defaultName || undefined,
        validate: (val) => {
          try {
            validateTargetName(val);
            return true;
          } catch (e) {
            return e instanceof Error ? e.message : 'Invalid target name';
          }
        },
      });
      targetName = validateTargetName(entered);
    } else {
      targetName = 'default';
    }
  }

  if (!profile) {
    if (interactive && !options.authPath) {
      const profiles = await listProfiles();
      if (profiles.length > 0) {
        profile = await select({
          message: 'Select authentication profile:',
          choices: [
            ...profiles.map((p) => ({
              name: `${p.name}${p.email ? ` (${p.email})` : ''}${p.authenticated ? '' : ' [not logged in]'}`,
              value: p.name,
            })),
            { name: 'Enter a different profile name...', value: '__custom__' },
          ],
        });
        if (profile === '__custom__') {
          const custom = await input({
            message: 'Profile name:',
            default: DEFAULT_PROFILE,
          });
          profile = validateProfileName(custom);
        }
      } else {
        const enteredProfile = await input({
          message: 'Authentication profile name:',
          default: DEFAULT_PROFILE,
        });
        profile = validateProfileName(enteredProfile);
      }
    } else {
      profile = DEFAULT_PROFILE;
    }
  }

  if (!folderInput && !createFolderName) {
    if (!interactive) {
      throw new SapfError(
        'VALIDATION_ERROR',
        'Either --folder <id|url> or --create <folderName> is required in non-interactive mode.',
      );
    }

    const mode = await select({
      message: 'Destination folder on Google Drive:',
      choices: [
        { name: 'Use an existing Google Drive folder (paste ID or URL)', value: 'existing' },
        { name: 'Create a new Google Drive folder now', value: 'create' },
      ],
    });

    if (mode === 'existing') {
      folderInput = await input({
        message: 'Google Drive folder ID or URL:',
        validate: (val) => {
          try {
            extractDriveFolderId(val);
            return true;
          } catch (e) {
            return e instanceof Error ? e.message : 'Invalid Drive folder ID or URL';
          }
        },
      });
    } else {
      createFolderName = await input({
        message: 'New Drive folder name:',
        default: path.basename(cwd),
        validate: (val) => (val.trim().length > 0 ? true : 'Folder name cannot be empty.'),
      });
      const enteredParent = await input({
        message: 'Optional parent Drive folder ID or URL (leave empty for My Drive root):',
        default: '',
      });
      if (enteredParent.trim()) {
        parentInput = enteredParent.trim();
      }
    }

    rootDir = await input({
      message: 'Local directory to sync (relative to this folder):',
      default: rootDir,
    });

    ignoreFile = await input({
      message: 'Ignore rules file:',
      default: ignoreFile,
    });
  }

  let rootFolderId: string;
  let folderNameDisplay: string | undefined;

  if (createFolderName) {
    const parentId = parentInput ? extractDriveFolderId(parentInput) : undefined;
    const { auth } = await getAuthenticatedClient({
      profile,
      authPath: options.authPath,
      credsPath: options.creds,
    });
    const drive = new GoogleDriveClient(auth);
    const created = await drive.createFolder(createFolderName.trim(), parentId);
    rootFolderId = created.id;
    folderNameDisplay = created.name;
  } else {
    rootFolderId = extractDriveFolderId(folderInput!);
    if (options.verify !== false) {
      try {
        const { auth } = await getAuthenticatedClient({
          profile,
          authPath: options.authPath,
          credsPath: options.creds,
        });
        const drive = new GoogleDriveClient(auth);
        const folder = await drive.getFolder(rootFolderId);
        if (folder.mimeType !== DRIVE_FOLDER_MIME) {
          throw new SapfError(
            'FOLDER_ID_INVALID',
            `Drive item "${folder.name}" (${rootFolderId}) is not a folder.`,
          );
        }
        if (folder.trashed) {
          throw new SapfError(
            'FOLDER_ID_INVALID',
            `Drive folder "${folder.name}" (${rootFolderId}) is in Trash.`,
          );
        }
        folderNameDisplay = folder.name;
      } catch (error) {
        if (error instanceof SapfError && error.code === 'TOKEN_NOT_FOUND') {
          logger.warn(
            `Profile "${profile}" is not logged in yet — skipped remote Drive folder verification.`,
          );
        } else {
          throw error;
        }
      }
    }
  }

  const nextConfig = upsertTarget(
    existingConfig,
    targetName,
    {
      profile,
      rootFolderId,
      rootDir: rootDir.trim() || '.',
      ignoreFile: ignoreFile.trim() || SAPF_IGNORE_FILENAME,
      ...(options.authPath ? { authPath: options.authPath } : {}),
    },
    options.makeDefault ?? !existingConfig,
  );

  const configPath = await writeProjectConfig(cwd, nextConfig);
  const ignoreResult = await ensureDefaultIgnoreFile(cwd, ignoreFile.trim() || SAPF_IGNORE_FILENAME);

  if (logger.jsonMode) {
    logger.json({
      configPath,
      ignoreFile: ignoreResult.path,
      ignoreFileCreated: ignoreResult.created,
      target: targetName,
      defaultTarget: nextConfig.defaultTarget,
      profile,
      rootFolderId,
      folderName: folderNameDisplay ?? null,
      folderUrl: buildDriveFolderUrl(rootFolderId),
    });
    return;
  }

  logger.success(
    `${existingConfig ? 'Updated' : 'Initialized'} target ${pc.bold(targetName)} in ${pc.cyan(configPath)}`,
  );
  logger.info(
    `  Drive folder: ${folderNameDisplay ? `${pc.bold(folderNameDisplay)} ` : ''}${pc.dim(buildDriveFolderUrl(rootFolderId))}`,
  );
  logger.info(`  Profile:      ${pc.dim(options.authPath ? `local (${options.authPath})` : profile)}`);
  logger.info(`  Root dir:     ${pc.dim(rootDir)}`);
  logger.info(
    `  Ignore file:  ${pc.dim(ignoreResult.path)}${ignoreResult.created ? pc.green(' (created)') : ''}`,
  );
  logger.info(
    `\nNext step: run ${pc.bold(`sapf status${targetName !== nextConfig.defaultTarget ? ` --target ${targetName}` : ''}`)} or ${pc.bold(`sapf push --dry-run${targetName !== nextConfig.defaultTarget ? ` --target ${targetName}` : ''}`)}`,
  );
}
