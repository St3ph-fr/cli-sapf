import fsp from 'node:fs/promises';
import path from 'node:path';
import pc from 'picocolors';
import { getAuthenticatedClient } from '../auth/oauth-flow.js';
import { loadIgnoreEngine } from '../config/ignore.js';
import { readProjectConfig, resolveTargets } from '../config/project-config.js';
import { GoogleDriveClient } from '../drive/client.js';
import { buildDriveFolderUrl } from '../drive/folder-id.js';
import { scanRemoteTree } from '../drive/remote-scanner.js';
import { scanLocalTree } from '../sync/local-scanner.js';
import { computePullPlan } from '../sync/pull-engine.js';
import { executePullPlan } from '../sync/pull-executor.js';
import type { Logger } from '../utils/logger.js';

export interface PullCommandOptions {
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

export async function runPullCommand(options: PullCommandOptions, logger: Logger): Promise<void> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const config = await readProjectConfig(cwd);
  const targets = resolveTargets(config, { target: options.target, all: options.all });
  const dryRun = Boolean(options.dryRun);
  const deleteLocal = Boolean(options.delete);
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
    if (!dryRun) {
      await fsp.mkdir(localRootDir, { recursive: true });
    }

    if (!logger.jsonMode) {
      const modeTag = dryRun ? pc.cyan(' [dry-run]') : '';
      logger.info(
        `\n${pc.bold(`Pulling target "${resolved.name}"`)}${modeTag} ${pc.dim(`(${token.email ?? t.profile})`)}`,
      );
    }

    const [localTree, remoteTree] = await Promise.all([
      scanLocalTree({ rootDir: localRootDir, ignoreEngine }),
      scanRemoteTree(drive, t.rootFolderId, { concurrency }),
    ]);

    const plan = computePullPlan(localTree, remoteTree, ignoreEngine, {
      deleteLocal,
      force,
    });

    if (dryRun && !logger.jsonMode) {
      for (const folder of plan.createFolders) {
        logger.info(`  ${pc.cyan('[dry-run]')} ${pc.green('+ [folder]  ')} ${folder.relativePath}/`);
      }
      for (const file of plan.downloadFiles) {
        logger.info(`  ${pc.cyan('[dry-run]')} ${pc.green('+ [download]')} ${file.relativePath}`);
      }
      for (const file of plan.updateFiles) {
        logger.info(`  ${pc.cyan('[dry-run]')} ${pc.yellow('~ [update]  ')} ${file.relativePath}`);
      }
      for (const file of plan.deleteFiles) {
        logger.info(`  ${pc.cyan('[dry-run]')} ${pc.red('- [delete]  ')} ${file.relativePath}`);
      }
      for (const folder of plan.deleteFolders) {
        logger.info(`  ${pc.cyan('[dry-run]')} ${pc.red('- [rmdir]   ')} ${folder.relativePath}/`);
      }
    }

    const result = await executePullPlan({
      drive,
      plan,
      dryRun,
      concurrency,
      callbacks: dryRun
        ? undefined
        : {
            onFolderCreated: (relPath) =>
              logger.info(`  ${pc.green('+ [folder]  ')} ${relPath}/`),
            onFileDownloaded: (relPath) =>
              logger.info(`  ${pc.green('+ [download]')} ${relPath}`),
            onFileUpdated: (relPath) =>
              logger.info(`  ${pc.yellow('~ [update]  ')} ${relPath}`),
            onItemDeleted: (relPath, kind) =>
              logger.info(
                `  ${pc.red(kind === 'folder' ? '- [rmdir]   ' : '- [delete]  ')} ${relPath}${kind === 'folder' ? '/' : ''}`,
              ),
          },
    });

    if (logger.jsonMode) {
      jsonReports.push({
        target: resolved.name,
        profile: t.profile,
        account: token.email ?? null,
        rootDir: localRootDir,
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
      result.filesDownloaded +
      result.filesUpdated +
      result.filesDeleted +
      result.foldersDeleted;

    if (totalOps === 0) {
      logger.success(
        `Already up to date (${result.filesUnchanged} file${result.filesUnchanged === 1 ? '' : 's'} unchanged).`,
      );
    } else {
      const verb = dryRun ? 'Would pull' : 'Pulled';
      logger.success(
        `${verb} from ${pc.bold(remoteTree.rootFolder.name)}: ` +
          `${result.foldersCreated} folder(s) created, ` +
          `${result.filesDownloaded} downloaded, ` +
          `${result.filesUpdated} updated, ` +
          `${result.filesUnchanged} unchanged` +
          (deleteLocal
            ? `, ${result.filesDeleted} local file(s) & ${result.foldersDeleted} folder(s) deleted`
            : '') +
          '.',
      );
    }
  }

  if (logger.jsonMode) {
    logger.json(targets.length === 1 ? jsonReports[0] : { targets: jsonReports });
  }
}
