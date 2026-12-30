import path from 'node:path';
import pc from 'picocolors';
import { getAuthenticatedClient } from '../auth/oauth-flow.js';
import { loadIgnoreEngine } from '../config/ignore.js';
import { readProjectConfig, resolveTargets } from '../config/project-config.js';
import { GoogleDriveClient } from '../drive/client.js';
import { buildDriveFolderUrl } from '../drive/folder-id.js';
import { scanRemoteTree } from '../drive/remote-scanner.js';
import { computeSyncPlan } from '../sync/diff-engine.js';
import { scanLocalTree } from '../sync/local-scanner.js';
import type { Logger } from '../utils/logger.js';

export interface StatusCommandOptions {
  cwd?: string;
  target?: string;
  all?: boolean;
  authPath?: string;
  creds?: string;
  concurrency?: number;
}

export async function runStatusCommand(
  options: StatusCommandOptions,
  logger: Logger,
): Promise<void> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const config = await readProjectConfig(cwd);
  const targets = resolveTargets(config, { target: options.target, all: options.all });

  const jsonReports: unknown[] = [];

  for (const resolved of targets) {
    const t = resolved.config;
    const effectiveAuthPath = options.authPath ?? (t.authPath ? path.resolve(cwd, t.authPath) : undefined);

    const { auth, token } = await getAuthenticatedClient({
      profile: t.profile,
      authPath: effectiveAuthPath,
      credsPath: options.creds,
    });

    const drive = new GoogleDriveClient(auth);
    const { engine: ignoreEngine, loadedFrom } = await loadIgnoreEngine({
      projectRoot: cwd,
      ignoreFile: t.ignoreFile,
    });

    const localRootDir = path.resolve(cwd, t.rootDir);
    logger.debug(
      `Scanning target "${resolved.name}": local=${localRootDir}, remote=${t.rootFolderId}, ignore=${loadedFrom ?? '(defaults only)'}`,
    );

    const [localTree, remoteTree] = await Promise.all([
      scanLocalTree({ rootDir: localRootDir, ignoreEngine }),
      scanRemoteTree(drive, t.rootFolderId, { concurrency: options.concurrency }),
    ]);

    const plan = computeSyncPlan(localTree, remoteTree, { deleteOrphans: false });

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
        summary: {
          createFolders: plan.createFolders.length,
          createFiles: plan.createFiles.length,
          updateFiles: plan.updateFiles.length,
          unchangedFiles: plan.unchangedFiles.length,
          orphanFiles: plan.orphanFiles.length,
          orphanFolders: plan.orphanFolders.length,
          skippedGoogleNative: plan.skippedGoogleNative.length,
        },
        createFolders: plan.createFolders.map((f) => f.relativePath),
        createFiles: plan.createFiles.map((f) => f.relativePath),
        updateFiles: plan.updateFiles.map((f) => f.relativePath),
        orphanFiles: plan.orphanFiles.map((f) => ({
          path: f.relativePath,
          isGoogleNative: f.isGoogleNative,
        })),
        orphanFolders: plan.orphanFolders.map((f) => f.relativePath),
        warnings: plan.warnings,
      });
      continue;
    }

    logger.info(
      `\n${pc.bold(`Target: ${resolved.name}`)} ${pc.dim(`(${token.email ?? t.profile} → ${remoteTree.rootFolder.name})`)}`,
    );
    logger.info(pc.dim(`  Local:  ${localRootDir}`));
    logger.info(pc.dim(`  Remote: ${buildDriveFolderUrl(remoteTree.rootFolder.id)}`));

    const hasChanges =
      plan.createFolders.length > 0 ||
      plan.createFiles.length > 0 ||
      plan.updateFiles.length > 0 ||
      plan.orphanFiles.length > 0 ||
      plan.orphanFolders.length > 0;

    if (!hasChanges) {
      logger.success(
        `In sync (${plan.unchangedFiles.length} file${plan.unchangedFiles.length === 1 ? '' : 's'} unchanged).`,
      );
    } else {
      for (const folder of plan.createFolders) {
        logger.info(`  ${pc.green('+ [folder]')} ${folder.relativePath}/`);
      }
      for (const file of plan.createFiles) {
        logger.info(`  ${pc.green('+ [new]   ')} ${file.relativePath}`);
      }
      for (const file of plan.updateFiles) {
        logger.info(`  ${pc.yellow('~ [update]')} ${file.relativePath}`);
      }
      for (const orphan of plan.orphanFiles) {
        const tag = orphan.isGoogleNative
          ? pc.cyan('[remote native — protected]')
          : pc.dim('[remote only — use --delete to trash]');
        logger.info(`  ${pc.magenta('?')} ${orphan.relativePath} ${tag}`);
      }
      for (const orphanFolder of plan.orphanFolders) {
        logger.info(
          `  ${pc.magenta('?')} ${orphanFolder.relativePath}/ ${pc.dim('[remote folder only]')}`,
        );
      }

      logger.info(
        `\n  Summary: ${pc.green(`${plan.createFolders.length} folder(s) to create`)}, ` +
          `${pc.green(`${plan.createFiles.length} file(s) to upload`)}, ` +
          `${pc.yellow(`${plan.updateFiles.length} to update`)}, ` +
          `${pc.dim(`${plan.unchangedFiles.length} unchanged`)}, ` +
          `${pc.magenta(`${plan.orphanFiles.length + plan.orphanFolders.length} remote-only`)}`,
      );
    }

    for (const warning of plan.warnings) {
      logger.warn(warning);
    }
  }

  if (logger.jsonMode) {
    logger.json(targets.length === 1 ? jsonReports[0] : { targets: jsonReports });
  }
}
