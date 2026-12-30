import pc from 'picocolors';
import { loadCredentialsForProfile } from '../auth/credentials.js';
import { parseScopeKey, runLoopbackOAuthFlow } from '../auth/oauth-flow.js';
import { DEFAULT_PROFILE, validateProfileName } from '../auth/paths.js';
import { writeToken } from '../auth/token-store.js';
import type { Logger } from '../utils/logger.js';

export interface LoginCommandOptions {
  profile?: string;
  scope?: string;
  creds?: string;
  open?: boolean;
  authPath?: string;
}

export async function runLoginCommand(
  options: LoginCommandOptions,
  logger: Logger,
): Promise<void> {
  const profile = options.authPath ? undefined : validateProfileName(options.profile ?? DEFAULT_PROFILE);
  const scopeKey = parseScopeKey(options.scope ?? 'drive');

  const { credentials, sourcePath } = await loadCredentialsForProfile({
    profile,
    credsPath: options.creds,
  });

  logger.debug(`Using OAuth credentials from ${sourcePath}`);

  const token = await runLoopbackOAuthFlow({
    credentials,
    scopeKey,
    openBrowser: options.open !== false,
    logger,
  });

  const savedPath = await writeToken(token, {
    profile,
    authPath: options.authPath,
  });

  if (logger.jsonMode) {
    logger.json({
      authenticated: true,
      profile: profile ?? null,
      authPath: options.authPath ?? null,
      tokenPath: savedPath,
      email: token.email ?? null,
      displayName: token.displayName ?? null,
      scope: token.scope ?? null,
      hasRefreshToken: Boolean(token.refresh_token),
    });
    return;
  }

  const label = options.authPath ? options.authPath : `profile "${profile}"`;
  logger.success(
    `Logged in${token.email ? ` as ${pc.bold(token.email)}` : ''} (${label})`,
  );
  logger.info(`  Scope: ${pc.dim(token.scope ?? scopeKey)}`);
  logger.info(`  Token saved to: ${pc.dim(savedPath)}`);

  if (!token.refresh_token) {
    logger.warn(
      'Google did not return a refresh_token. If your session expires quickly, revoke app access in your Google Account and run "sapf login" again.',
    );
  }
}
