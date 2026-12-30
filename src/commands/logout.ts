import { revokeStoredToken } from '../auth/oauth-flow.js';
import { DEFAULT_PROFILE, resolveTokenLocation, validateProfileName } from '../auth/paths.js';
import { deleteToken } from '../auth/token-store.js';
import type { Logger } from '../utils/logger.js';

export interface LogoutCommandOptions {
  profile?: string;
  authPath?: string;
  creds?: string;
}

export async function runLogoutCommand(
  options: LogoutCommandOptions,
  logger: Logger,
): Promise<void> {
  const profile = options.authPath ? undefined : validateProfileName(options.profile ?? DEFAULT_PROFILE);
  const location = resolveTokenLocation({ profile, authPath: options.authPath });

  await revokeStoredToken({ profile, authPath: options.authPath, credsPath: options.creds });
  const removed = await deleteToken({ profile, authPath: options.authPath });

  if (logger.jsonMode) {
    logger.json({
      loggedOut: removed,
      profile: profile ?? null,
      tokenPath: location.path,
    });
    return;
  }

  if (removed) {
    logger.success(
      `Logged out (${options.authPath ? location.path : `profile "${profile}"`}).`,
    );
  } else {
    logger.info(
      `No active session found for ${options.authPath ? location.path : `profile "${profile}"`}.`,
    );
  }
}
