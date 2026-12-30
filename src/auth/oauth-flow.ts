import crypto from 'node:crypto';
import http from 'node:http';
import { type AddressInfo } from 'node:net';
import { drive as createDriveClient } from '@googleapis/drive';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import open from 'open';
import { SapfError } from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';
import { type DesktopCredentials, loadCredentialsForProfile } from './credentials.js';
import { DEFAULT_PROFILE } from './paths.js';
import { type StoredToken, readToken, writeToken } from './token-store.js';

export const DRIVE_SCOPES = {
  drive: 'https://www.googleapis.com/auth/drive',
  'drive.file': 'https://www.googleapis.com/auth/drive.file',
} as const;

export type ScopeKey = keyof typeof DRIVE_SCOPES;

export function parseScopeKey(value: string): ScopeKey {
  if (value === 'drive' || value === 'drive.file') {
    return value;
  }
  throw new SapfError('VALIDATION_ERROR', `Unsupported scope "${value}".`, {
    hint: 'Supported scopes are "drive" (full Drive access) and "drive.file" (app-created files only).',
  });
}

function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function createOAuth2Client(
  credentials: DesktopCredentials,
  redirectUri?: string,
): OAuth2Client {
  return new OAuth2Client({
    clientId: credentials.client_id,
    clientSecret: credentials.client_secret,
    redirectUri,
  });
}

function renderCallbackHtml(success: boolean, detail: string): string {
  const title = success ? 'sapf — Authentication successful' : 'sapf — Authentication failed';
  const color = success ? '#15803d' : '#b91c1c';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 520px; margin: 12vh auto; padding: 24px; color: #111827; }
    h1 { color: ${color}; font-size: 1.4rem; }
    p { color: #374151; line-height: 1.5; }
  </style>
</head>
<body>
  <h1>${title}</h1>
  <p>${detail}</p>
  <p>You can close this tab and return to your terminal.</p>
</body>
</html>`;
}

export interface LoopbackLoginOptions {
  credentials: DesktopCredentials;
  scopeKey: ScopeKey;
  openBrowser?: boolean;
  timeoutMs?: number;
  logger: Logger;
}

export async function runLoopbackOAuthFlow(options: LoopbackLoginOptions): Promise<StoredToken> {
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const state = crypto.randomBytes(16).toString('hex');
  const timeoutMs = options.timeoutMs ?? 180_000;

  let resolveCode!: (code: string) => void;
  let rejectCode!: (err: Error) => void;

  const codePromise = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });

  const server = http.createServer((req, res) => {
    try {
      const requestUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (requestUrl.pathname !== '/oauth2callback') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const returnedState = requestUrl.searchParams.get('state');
      const errorParam = requestUrl.searchParams.get('error');
      const code = requestUrl.searchParams.get('code');

      if (errorParam) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderCallbackHtml(false, `Google returned an error: ${errorParam}`));
        rejectCode(
          new SapfError('OAUTH_FAILED', `Google OAuth authorization declined (${errorParam}).`),
        );
        return;
      }

      if (!returnedState || returnedState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderCallbackHtml(false, 'Invalid OAuth state parameter.'));
        rejectCode(new SapfError('OAUTH_FAILED', 'OAuth state mismatch (possible CSRF attempt).'));
        return;
      }

      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderCallbackHtml(false, 'Missing authorization code.'));
        rejectCode(new SapfError('OAUTH_FAILED', 'Missing authorization code in callback.'));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderCallbackHtml(
          true,
          'Your Google Drive account has been authenticated with sapf.',
        ),
      );
      resolveCode(code);
    } catch (err) {
      rejectCode(err instanceof Error ? err : new Error(String(err)));
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address() as AddressInfo;
  const redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;
  const oauth2Client = createOAuth2Client(options.credentials, redirectUri);

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [DRIVE_SCOPES[options.scopeKey]],
    state,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
  });

  options.logger.info('Opening browser for Google OAuth authorization...');
  options.logger.info(`If the browser does not open automatically, visit:\n${authUrl}`);

  if (options.openBrowser !== false) {
    try {
      await open(authUrl);
    } catch {
      options.logger.warn('Could not launch browser automatically. Open the URL above manually.');
    }
  }

  let timer: NodeJS.Timeout | undefined;
  try {
    const code = await Promise.race([
      codePromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new SapfError(
              'OAUTH_FAILED',
              `OAuth login timed out after ${Math.round(timeoutMs / 1000)}s.`,
              { hint: 'Run "sapf login" again and complete authorization in the browser.' },
            ),
          );
        }, timeoutMs);
      }),
    ]);

    const { tokens } = await oauth2Client.getToken({
      code,
      codeVerifier,
      redirect_uri: redirectUri,
    });

    oauth2Client.setCredentials(tokens);

    let email: string | undefined;
    let displayName: string | undefined;
    try {
      const drive = createDriveClient({ version: 'v3', auth: oauth2Client });
      const about = await drive.about.get({ fields: 'user(emailAddress,displayName)' });
      email = about.data.user?.emailAddress ?? undefined;
      displayName = about.data.user?.displayName ?? undefined;
    } catch {
      // Non-fatal: token is still valid even if about.get fails
    }

    return {
      access_token: tokens.access_token ?? undefined,
      refresh_token: tokens.refresh_token ?? undefined,
      scope: tokens.scope ?? DRIVE_SCOPES[options.scopeKey],
      token_type: tokens.token_type ?? 'Bearer',
      expiry_date: tokens.expiry_date ?? undefined,
      email,
      displayName,
    };
  } finally {
    if (timer) clearTimeout(timer);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

export interface AuthenticatedContext {
  auth: OAuth2Client;
  token: StoredToken;
  credentialsPath: string;
}

export async function getAuthenticatedClient(options: {
  profile?: string;
  authPath?: string;
  credsPath?: string;
}): Promise<AuthenticatedContext> {
  const { credentials, sourcePath } = await loadCredentialsForProfile({
    profile: options.profile,
    credsPath: options.credsPath,
  });

  const token = await readToken({
    profile: options.profile,
    authPath: options.authPath,
  });

  if (!token || (!token.access_token && !token.refresh_token)) {
    const profileFlag =
      options.authPath
        ? `-A ${options.authPath}`
        : options.profile && options.profile !== DEFAULT_PROFILE
          ? `--profile ${options.profile}`
          : '';
    throw new SapfError(
      'TOKEN_NOT_FOUND',
      `Not authenticated${options.authPath ? ` (${options.authPath})` : ` for profile "${options.profile ?? DEFAULT_PROFILE}"`}.`,
      {
        hint: `Run "sapf login${profileFlag ? ` ${profileFlag}` : ''}" first.`,
      },
    );
  }

  const oauth2Client = createOAuth2Client(credentials);
  oauth2Client.setCredentials({
    access_token: token.access_token,
    refresh_token: token.refresh_token,
    scope: token.scope,
    token_type: token.token_type,
    expiry_date: token.expiry_date,
  });

  let currentToken: StoredToken = { ...token };
  oauth2Client.on('tokens', (refreshed) => {
    currentToken = {
      ...currentToken,
      access_token: refreshed.access_token ?? currentToken.access_token,
      refresh_token: refreshed.refresh_token ?? currentToken.refresh_token,
      scope: refreshed.scope ?? currentToken.scope,
      token_type: refreshed.token_type ?? currentToken.token_type,
      expiry_date: refreshed.expiry_date ?? currentToken.expiry_date,
    };
    void writeToken(currentToken, {
      profile: options.profile,
      authPath: options.authPath,
    }).catch(() => {
      // Best-effort persistence on background token refresh
    });
  });

  return {
    auth: oauth2Client,
    token,
    credentialsPath: sourcePath,
  };
}

export async function revokeStoredToken(options: {
  profile?: string;
  authPath?: string;
  credsPath?: string;
}): Promise<boolean> {
  const token = await readToken({
    profile: options.profile,
    authPath: options.authPath,
  });
  if (!token) return false;

  const tokenToRevoke = token.refresh_token ?? token.access_token;
  if (tokenToRevoke) {
    try {
      const { credentials } = await loadCredentialsForProfile({
        profile: options.profile,
        credsPath: options.credsPath,
      });
      const client = createOAuth2Client(credentials);
      await client.revokeToken(tokenToRevoke);
    } catch {
      // Ignore network/revocation errors during local logout
    }
  }
  return true;
}
