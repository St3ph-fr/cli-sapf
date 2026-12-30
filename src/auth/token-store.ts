import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { SapfError } from '../utils/errors.js';
import {
  getGlobalCredentialsPath,
  getProfileCredentialsPath,
  getProfilesDir,
  getProfileTokenPath,
  resolveTokenLocation,
} from './paths.js';

const storedTokenSchema = z.object({
  access_token: z.string().optional(),
  refresh_token: z.string().optional(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
  expiry_date: z.number().optional(),
  email: z.string().optional(),
  displayName: z.string().optional(),
  updatedAt: z.string().optional(),
});

export type StoredToken = z.infer<typeof storedTokenSchema>;

export interface ProfileSummary {
  name: string;
  authenticated: boolean;
  email?: string;
  displayName?: string;
  scope?: string;
  hasRefreshToken: boolean;
  hasDedicatedCredentials: boolean;
  hasGlobalCredentials: boolean;
  tokenPath: string;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function readToken(options: {
  profile?: string;
  authPath?: string;
}): Promise<StoredToken | null> {
  const location = resolveTokenLocation(options);
  if (!(await fileExists(location.path))) {
    return null;
  }

  let raw: string;
  try {
    raw = await fs.readFile(location.path, 'utf8');
  } catch (error) {
    throw new SapfError('FILESYSTEM_ERROR', `Unable to read token file: ${location.path}`, {
      cause: error,
    });
  }

  try {
    const parsed = JSON.parse(raw);
    return storedTokenSchema.parse(parsed);
  } catch (error) {
    throw new SapfError('TOKEN_EXPIRED', `Corrupted token file: ${location.path}`, {
      hint: 'Run "sapf login" to re-authenticate.',
      cause: error,
    });
  }
}

export async function writeToken(
  token: StoredToken,
  options: { profile?: string; authPath?: string },
): Promise<string> {
  const location = resolveTokenLocation(options);
  await fs.mkdir(path.dirname(location.path), { recursive: true, mode: 0o700 });
  const payload: StoredToken = {
    ...token,
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(location.path, JSON.stringify(payload, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  return location.path;
}

export async function deleteToken(options: {
  profile?: string;
  authPath?: string;
}): Promise<boolean> {
  const location = resolveTokenLocation(options);
  if (!(await fileExists(location.path))) {
    return false;
  }
  await fs.unlink(location.path);
  return true;
}

export async function listProfiles(): Promise<ProfileSummary[]> {
  const profilesDir = getProfilesDir();
  const hasGlobalCredentials = await fileExists(getGlobalCredentialsPath());

  if (!(await fileExists(profilesDir))) {
    return [];
  }

  const entries = await fs.readdir(profilesDir, { withFileTypes: true });
  const summaries: ProfileSummary[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    const tokenPath = getProfileTokenPath(name);
    const hasDedicatedCredentials = await fileExists(getProfileCredentialsPath(name));

    let token: StoredToken | null;
    try {
      token = await readToken({ profile: name });
    } catch {
      token = null;
    }

    summaries.push({
      name,
      authenticated: Boolean(token && (token.access_token || token.refresh_token)),
      email: token?.email,
      displayName: token?.displayName,
      scope: token?.scope,
      hasRefreshToken: Boolean(token?.refresh_token),
      hasDedicatedCredentials,
      hasGlobalCredentials,
      tokenPath,
    });
  }

  summaries.sort((a, b) => a.name.localeCompare(b.name));
  return summaries;
}
