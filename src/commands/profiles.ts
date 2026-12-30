import fs from 'node:fs/promises';
import pc from 'picocolors';
import { getConfigDir, getGlobalCredentialsPath } from '../auth/paths.js';
import { listProfiles } from '../auth/token-store.js';
import type { Logger } from '../utils/logger.js';

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function runProfilesCommand(logger: Logger): Promise<void> {
  const profiles = await listProfiles();
  const globalCredentialsPath = getGlobalCredentialsPath();
  const hasGlobalCredentials = await fileExists(globalCredentialsPath);

  if (logger.jsonMode) {
    logger.json({
      configDir: getConfigDir(),
      globalCredentials: {
        configured: hasGlobalCredentials,
        path: globalCredentialsPath,
      },
      profiles,
    });
    return;
  }

  logger.info(`${pc.bold('Config directory:')} ${pc.dim(getConfigDir())}`);
  logger.info(
    `${pc.bold('Global OAuth credentials:')} ${hasGlobalCredentials ? pc.green('configured') : pc.yellow('not configured')}`,
  );

  if (profiles.length === 0) {
    logger.info('\nNo profiles found. Run "sapf setup" then "sapf login" to get started.');
    return;
  }

  logger.info('\nProfiles:');
  for (const p of profiles) {
    const status = p.authenticated ? pc.green('authenticated') : pc.yellow('not logged in');
    const email = p.email ? ` — ${pc.bold(p.email)}` : '';
    const credsTag = p.hasDedicatedCredentials ? pc.cyan(' [dedicated creds]') : '';
    logger.info(`  • ${pc.bold(p.name)} (${status})${email}${credsTag}`);
  }
}
