import path from 'node:path';
import pc from 'picocolors';
import { getAuthenticatedClient } from '../auth/oauth-flow.js';
import { loadIgnoreEngine } from '../config/ignore.js';
import { readProjectConfig, resolveTargets } from '../config/project-config.js';
import { GoogleDriveClient } from '../drive/client.js';
import { buildDriveFolderUrl } from '../drive/folder-id.js';
import { scanRemoteTree } from '../drive/remote-scanner.js';
import { computeSyncPlan } from '../sync/diff-engine.js';
import { executeSyncPlan } from '../sync/executor.js';
import { scanLocalTree } from '../sync/local-scanner.js';
import type { Logger } from '../utils/logger.js';

export interface PushCommandOptions {
  cwd?: string;
  target?: string;
  all?: boolean;
  dryRun?: boolean;
  delete?: boolean;
  force?: boolean;
  concurrency?: number;
  authPath?: string;
  creds?: string;
}

export async function runPushCommand(options: PushCommandOptions, logger: Logger): Promise<void> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const config = await readProjectConfig(cwd);
  const targets = resolveTargets(config, { target: options.target, all: options.all });
  const dryRun = Boolean(options.dryRun);
  const deleteOrphans = Boolean(options.delete);
  const force = Boolean(options.force);
  const concurrency = Math.max(1, options.concurrency ?? 4);

  const jsonReports: unknown[] = [];

  for (const resolved of targets) {
    const t = resolved.config;
    const effectiveAuthPath =
      options.authPath ?? (t.authPath ? path.resolve(cwd, t.authPath) : undefined);

    const { auth, token } = await getAuthenticatedClient({
      profile: t.profile,
      authPath: effectiveAuthPath,
      credsPath: options.creds,
    });

    const drive = new GoogleDriveClient(auth);
    const { engine: ignoreEngine } = await loadIgnoreEngine({
      projectRoot: cwd,
      ignoreFile: t.ignoreFile,
    });

    const localRootDir = path.resolve(cwd, t.rootDir);

    if (!logger.jsonMode) {
      const modeTag = dryRun ? pc.cyan(' [dry-run]') : '';
      logger.info(
        `\n${pc.bold(`Pushing target "${resolved.name}"`)}${modeTag} ${pc.dim(`(${token.email ?? t.profile})`)}`,
      );
    }

    const [localTree, remoteTree] = await Promise.all([
      scanLocalTree({ rootDir: localRootDir, ignoreEngine }),
      scanRemoteTree(drive, t.rootFolderId, { concurrency }),
    ]);

    const plan = computeSyncPlan(localTree, remoteTree, {
      deleteOrphans,
      force,
    });

    if (dryRun && !logger.jsonMode) {
      for (const folder of plan.createFolders) {
        logger.info(`  ${pc.cyan('[dry-run]')} ${pc.green('+ [folder]')} ${folder.relativePath}/`);
      }
      for (const file of plan.createFiles) {
        logger.info(`  ${pc.cyan('[dry-run]')} ${pc.green('+ [upload]')} ${file.relativePath}`);
      }
      for (const file of plan.updateFiles) {
        logger.info(`  ${pc.cyan('[dry-run]')} ${pc.yellow('~ [update]')} ${file.relativePath}`);
      }
      for (const file of plan.trashFiles) {
        logger.info(`  ${pc.cyan('[dry-run]')} ${pc.red('- [trash] ')} ${file.relativePath}`);
      }
      for (const folder of plan.trashFolders) {
        logger.info(`  ${pc.cyan('[dry-run]')} ${pc.red('- [trash] ')} ${folder.relativePath}/`);
      }
    }

    const result = await executeSyncPlan({
      drive,
      remoteTree,
      plan,
      dryRun,
      concurrency,
      callbacks: dryRun
        ? undefined
        : {
            onFolderCreated: (relPath) =>
              logger.info(`  ${pc.green('+ [folder]')} ${relPath}/`),
            onFileCreated: (relPath) => logger.info(`  ${pc.green('+ [upload]')} ${relPath}`),
            onFileUpdated: (relPath) => logger.info(`  ${pc.yellow('~ [update]')} ${relPath}`),
            onItemTrashed: (relPath, kind) =>
              logger.info(
                `  ${pc.red('- [trash] ')} ${relPath}${kind === 'folder' ? '/' : ''}`,
              ),
          },
    });

    if (logger.jsonMode) {
      jsonReports.push({
        target: resolved.name,
        profile: t.profile,
        account: token.email ?? null,
        remoteFolder: {
          id: remoteTree.rootFolder.id,
          name: remoteTree.rootFolder.name,
          url: buildDriveFolderUrl(remoteTree.rootFolder.id),
        },
        result,
      });
      continue;
    }

    for (const warning of result.warnings) {
      logger.warn(warning);
    }

    const totalOps =
      result.foldersCreated +
      result.filesCreated +
      result.filesUpdated +
      result.filesTrashed +
      result.foldersTrashed;

    if (totalOps === 0) {
      logger.success(
        `Already up to date (${result.filesUnchanged} file${result.filesUnchanged === 1 ? '' : 's'} unchanged).`,
      );
    } else {
      const verb = dryRun ? 'Would sync' : 'Synced';
      logger.success(
        `${verb} to ${pc.bold(remoteTree.rootFolder.name)}: ` +
          `${result.foldersCreated} folder(s) created, ` +
          `${result.filesCreated} uploaded, ` +
          `${result.filesUpdated} updated, ` +
          `${result.filesUnchanged} unchanged` +
          (deleteOrphans
            ? `, ${result.filesTrashed} file(s) & ${result.foldersTrashed} folder(s) moved to Trash`
            : '') +
          '.',
      );
    }
  }

  if (logger.jsonMode) {
    logger.json(targets.length === 1 ? jsonReports[0] : { targets: jsonReports });
  }
}
