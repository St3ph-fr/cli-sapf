import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { SapfError } from '../utils/errors.js';
import {
  DEFAULT_PROFILE,
  getGlobalCredentialsPath,
  getProfileCredentialsPath,
  validateProfileName,
} from './paths.js';

const installedClientSchema = z.object({
  client_id: z.string().min(1, 'installed.client_id is required'),
  client_secret: z.string().min(1, 'installed.client_secret is required'),
  project_id: z.string().optional(),
  auth_uri: z.string().url().optional(),
  token_uri: z.string().url().optional(),
  redirect_uris: z.array(z.string()).optional(),
});

const desktopCredentialsFileSchema = z.object({
  installed: installedClientSchema,
});

export type DesktopCredentials = z.infer<typeof installedClientSchema>;

export interface LoadedCredentials {
  credentials: DesktopCredentials;
  sourcePath: string;
  scopeLevel: 'explicit' | 'profile' | 'global';
}

export function parseCredentialsJson(raw: string, sourcePath?: string): DesktopCredentials {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new SapfError(
      'CREDENTIALS_INVALID',
      `Failed to parse credentials JSON${sourcePath ? ` (${sourcePath})` : ''}.`,
      {
        hint: 'Ensure the file is the unmodified JSON downloaded from Google Cloud Console.',
        cause: error,
      },
    );
  }

  if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    if (record.type === 'service_account') {
      throw new SapfError(
        'CREDENTIALS_INVALID',
        'Service Account credentials are not supported by sapf.',
        {
          hint: 'Personal Google Drive accounts reject Service Account uploads (no storage quota). Create an OAuth 2.0 Client ID of type "Desktop app" in Google Cloud Console instead.',
        },
      );
    }
    if ('web' in record && !('installed' in record)) {
      throw new SapfError(
        'CREDENTIALS_INVALID',
        'Web application OAuth credentials detected; sapf requires a "Desktop app" OAuth client.',
        {
          hint: 'In Google Cloud Console → Google Auth Platform → Clients, create a new client with Application type = "Desktop app", then download its JSON.',
        },
      );
    }
  }

  const result = desktopCredentialsFileSchema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new SapfError(
      'CREDENTIALS_INVALID',
      `Invalid OAuth Desktop credentials${sourcePath ? ` (${sourcePath})` : ''}: ${details}`,
      {
        hint: 'Expected a Google Cloud OAuth Desktop client JSON containing installed.client_id and installed.client_secret.',
      },
    );
  }

  return result.data.installed;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function loadCredentialsForProfile(options: {
  profile?: string;
  credsPath?: string;
}): Promise<LoadedCredentials> {
  if (options.credsPath) {
    const resolved = path.resolve(options.credsPath);
    if (!(await fileExists(resolved))) {
      throw new SapfError('CREDENTIALS_NOT_FOUND', `Credentials file not found: ${resolved}`);
    }
    const raw = await fs.readFile(resolved, 'utf8');
    return {
      credentials: parseCredentialsJson(raw, resolved),
      sourcePath: resolved,
      scopeLevel: 'explicit',
    };
  }

  const profile = validateProfileName(options.profile ?? DEFAULT_PROFILE);
  const profileCredsPath = getProfileCredentialsPath(profile);
  if (await fileExists(profileCredsPath)) {
    const raw = await fs.readFile(profileCredsPath, 'utf8');
    return {
      credentials: parseCredentialsJson(raw, profileCredsPath),
      sourcePath: profileCredsPath,
      scopeLevel: 'profile',
    };
  }

  const globalCredsPath = getGlobalCredentialsPath();
  if (await fileExists(globalCredsPath)) {
    const raw = await fs.readFile(globalCredsPath, 'utf8');
    return {
      credentials: parseCredentialsJson(raw, globalCredsPath),
      sourcePath: globalCredsPath,
      scopeLevel: 'global',
    };
  }

  throw new SapfError(
    'CREDENTIALS_NOT_FOUND',
    `No OAuth credentials configured${profile !== DEFAULT_PROFILE ? ` for profile "${profile}"` : ''}.`,
    {
      hint: `Run "sapf setup${profile !== DEFAULT_PROFILE ? ` --profile ${profile}` : ''}" to configure your Google Cloud OAuth Desktop credentials.`,
    },
  );
}

export async function saveCredentialsFromFile(
  sourceFilePath: string,
  options: { profile?: string } = {},
): Promise<{ destinationPath: string; credentials: DesktopCredentials }> {
  const resolvedSource = path.resolve(sourceFilePath);
  if (!(await fileExists(resolvedSource))) {
    throw new SapfError('CREDENTIALS_NOT_FOUND', `Source credentials file not found: ${resolvedSource}`);
  }

  const raw = await fs.readFile(resolvedSource, 'utf8');
  const credentials = parseCredentialsJson(raw, resolvedSource);

  const destinationPath = options.profile
    ? getProfileCredentialsPath(validateProfileName(options.profile))
    : getGlobalCredentialsPath();

  await fs.mkdir(path.dirname(destinationPath), { recursive: true, mode: 0o700 });
  const normalizedPayload = JSON.stringify({ installed: credentials }, null, 2) + '\n';
  await fs.writeFile(destinationPath, normalizedPayload, { encoding: 'utf8', mode: 0o600 });

  return { destinationPath, credentials };
}
