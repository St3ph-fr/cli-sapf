import path from 'node:path';
import open from 'open';
import pc from 'picocolors';
import { readProjectConfig, resolveTargets } from '../config/project-config.js';
import { buildDriveFolderUrl } from '../drive/folder-id.js';
import type { Logger } from '../utils/logger.js';

export interface OpenCommandOptions {
  cwd?: string;
  target?: string;
  open?: boolean;
}

export async function runOpenCommand(options: OpenCommandOptions, logger: Logger): Promise<void> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const config = await readProjectConfig(cwd);
  const [resolved] = resolveTargets(config, { target: options.target });
  const url = buildDriveFolderUrl(resolved!.config.rootFolderId);

  if (logger.jsonMode) {
    logger.json({
      target: resolved!.name,
      rootFolderId: resolved!.config.rootFolderId,
      url,
    });
    return;
  }

  logger.info(`Target ${pc.bold(resolved!.name)}: ${pc.cyan(url)}`);
  if (options.open !== false) {
    try {
      await open(url);
    } catch {
      logger.warn('Could not open browser automatically. Open the URL above manually.');
    }
  }
}
