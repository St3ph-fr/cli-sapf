import pc from 'picocolors';
import { loadCredentialsForProfile } from '../auth/credentials.js';
import { DEFAULT_PROFILE, resolveTokenLocation, validateProfileName } from '../auth/paths.js';
import { readToken } from '../auth/token-store.js';
import { SapfError } from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';

export interface WhoamiCommandOptions {
  profile?: string;
  authPath?: string;
  creds?: string;
}

export async function runWhoamiCommand(
  options: WhoamiCommandOptions,
  logger: Logger,
): Promise<void> {
  const profile = options.authPath ? undefined : validateProfileName(options.profile ?? DEFAULT_PROFILE);
  const location = resolveTokenLocation({ profile, authPath: options.authPath });
  const token = await readToken({ profile, authPath: options.authPath });

  if (!token) {
    const flag = options.authPath
      ? `-A ${options.authPath}`
      : profile && profile !== DEFAULT_PROFILE
        ? `--profile ${profile}`
        : '';
    throw new SapfError(
      'TOKEN_NOT_FOUND',
      `Not logged in (${options.authPath ? location.path : `profile "${profile}"`}).`,
      { hint: `Run "sapf login${flag ? ` ${flag}` : ''}" to authenticate.` },
    );
  }

  let credsInfo: { sourcePath: string; scopeLevel: string } | null;
  try {
    const loaded = await loadCredentialsForProfile({ profile, credsPath: options.creds });
    credsInfo = { sourcePath: loaded.sourcePath, scopeLevel: loaded.scopeLevel };
  } catch {
    credsInfo = null;
  }

  if (logger.jsonMode) {
    logger.json({
      profile: profile ?? null,
      authSource: location.source,
      tokenPath: location.path,
      email: token.email ?? null,
      displayName: token.displayName ?? null,
      scope: token.scope ?? null,
      hasRefreshToken: Boolean(token.refresh_token),
      credentials: credsInfo,
    });
    return;
  }

  logger.info(
    `${pc.bold('Account:')} ${token.email ?? pc.dim('(unknown email)')}${token.displayName ? ` (${token.displayName})` : ''}`,
  );
  logger.info(
    `${pc.bold('Profile:')} ${options.authPath ? `local (${location.path})` : profile}`,
  );
  logger.info(`${pc.bold('Scope:')}   ${token.scope ?? pc.dim('(unknown)')}`);
  logger.info(
    `${pc.bold('Refresh:')} ${token.refresh_token ? pc.green('available') : pc.yellow('missing')}`,
  );
  logger.info(
    `${pc.bold('Creds:')}   ${credsInfo ? `${credsInfo.scopeLevel} (${credsInfo.sourcePath})` : pc.yellow('not configured')}`,
  );
}
