import path from 'node:path';
import pc from 'picocolors';
import {
  readProjectConfig,
  removeTargetFromConfig,
  writeProjectConfig,
} from '../config/project-config.js';
import { buildDriveFolderUrl } from '../drive/folder-id.js';
import { SapfError } from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';
import { type InitCommandOptions, runInitCommand } from './init.js';

export async function runTargetListCommand(
  options: { cwd?: string },
  logger: Logger,
): Promise<void> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const config = await readProjectConfig(cwd);

  const items = Object.entries(config.targets)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, t]) => ({
      name,
      isDefault: name === config.defaultTarget,
      profile: t.profile,
      authPath: t.authPath ?? null,
      rootFolderId: t.rootFolderId,
      folderUrl: buildDriveFolderUrl(t.rootFolderId),
      rootDir: t.rootDir,
      ignoreFile: t.ignoreFile,
    }));

  if (logger.jsonMode) {
    logger.json({ defaultTarget: config.defaultTarget, targets: items });
    return;
  }

  logger.info(pc.bold('Configured targets:'));
  for (const item of items) {
    const badge = item.isDefault ? pc.green(' (default)') : '';
    const authLabel = item.authPath ? `local:${item.authPath}` : item.profile;
    logger.info(`  • ${pc.bold(item.name)}${badge}`);
    logger.info(`      profile:  ${pc.dim(authLabel)}`);
    logger.info(`      folder:   ${pc.dim(item.folderUrl)}`);
    logger.info(`      rootDir:  ${pc.dim(item.rootDir)}`);
    logger.info(`      ignore:   ${pc.dim(item.ignoreFile)}`);
  }
}

export async function runTargetAddCommand(
  name: string,
  options: Omit<InitCommandOptions, 'target'>,
  logger: Logger,
): Promise<void> {
  await runInitCommand({ ...options, target: name }, logger);
}

export async function runTargetRemoveCommand(
  name: string,
  options: { cwd?: string },
  logger: Logger,
): Promise<void> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const config = await readProjectConfig(cwd);
  const next = removeTargetFromConfig(config, name);
  await writeProjectConfig(cwd, next);

  if (logger.jsonMode) {
    logger.json({ removed: name, defaultTarget: next.defaultTarget });
    return;
  }
  logger.success(
    `Removed target "${name}". Default target is now ${pc.bold(next.defaultTarget)}.`,
  );
}

export async function runTargetDefaultCommand(
  name: string,
  options: { cwd?: string },
  logger: Logger,
): Promise<void> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const config = await readProjectConfig(cwd);
  if (!config.targets[name]) {
    throw new SapfError('TARGET_NOT_FOUND', `Target "${name}" does not exist.`, {
      hint: `Available targets: ${Object.keys(config.targets).join(', ')}`,
    });
  }
  config.defaultTarget = name;
  await writeProjectConfig(cwd, config);

  if (logger.jsonMode) {
    logger.json({ defaultTarget: name });
    return;
  }
  logger.success(`Default target set to ${pc.bold(name)}.`);
}
