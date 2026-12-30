import os from 'node:os';
import path from 'node:path';
import { SapfError } from '../utils/errors.js';

export const DEFAULT_PROFILE = 'default';

const PROFILE_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export function validateProfileName(profile: string): string {
  const trimmed = profile.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..' || !PROFILE_NAME_PATTERN.test(trimmed)) {
    throw new SapfError(
      'VALIDATION_ERROR',
      `Invalid profile name "${profile}".`,
      {
        hint: 'Use 1–64 characters: letters, digits, ".", "_" or "-" (starting with a letter or digit).',
      },
    );
  }
  return trimmed;
}

export function getConfigDir(): string {
  const envOverride = process.env.SAPF_CONFIG_DIR?.trim();
  if (envOverride) {
    return path.resolve(envOverride);
  }

  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'sapf');
  }

  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'sapf');
}

export function getGlobalCredentialsPath(): string {
  return path.join(getConfigDir(), 'credentials.json');
}

export function getProfilesDir(): string {
  return path.join(getConfigDir(), 'profiles');
}

export function getProfileDir(profile: string = DEFAULT_PROFILE): string {
  const safe = validateProfileName(profile);
  return path.join(getProfilesDir(), safe);
}

export function getProfileCredentialsPath(profile: string = DEFAULT_PROFILE): string {
  return path.join(getProfileDir(profile), 'credentials.json');
}

export function getProfileTokenPath(profile: string = DEFAULT_PROFILE): string {
  return path.join(getProfileDir(profile), 'token.json');
}

export interface ResolvedTokenLocation {
  path: string;
  source: 'local' | 'profile';
  profile?: string;
}

export function resolveTokenLocation(options: {
  profile?: string;
  authPath?: string;
}): ResolvedTokenLocation {
  if (options.authPath) {
    return {
      path: path.resolve(options.authPath),
      source: 'local',
    };
  }
  const profile = validateProfileName(options.profile ?? DEFAULT_PROFILE);
  return {
    path: getProfileTokenPath(profile),
    source: 'profile',
    profile,
  };
}
