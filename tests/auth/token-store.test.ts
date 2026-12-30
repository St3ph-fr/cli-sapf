import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validateProfileName } from '../../src/auth/paths.js';
import { deleteToken, listProfiles, readToken, writeToken } from '../../src/auth/token-store.js';

describe('token-store and multi-profile management', () => {
  let tempDir: string;
  const originalConfigDir = process.env.SAPF_CONFIG_DIR;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sapf-tokens-test-'));
    process.env.SAPF_CONFIG_DIR = path.join(tempDir, 'config');
  });

  afterEach(async () => {
    if (originalConfigDir === undefined) {
      delete process.env.SAPF_CONFIG_DIR;
    } else {
      process.env.SAPF_CONFIG_DIR = originalConfigDir;
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('stores, reads, lists, and deletes multiple named profiles', async () => {
    await writeToken(
      {
        access_token: 'tok-perso',
        refresh_token: 'ref-perso',
        email: 'perso@gmail.com',
        scope: 'https://www.googleapis.com/auth/drive',
      },
      { profile: 'perso' },
    );
    await writeToken(
      {
        access_token: 'tok-pro',
        refresh_token: 'ref-pro',
        email: 'pro@company.com',
        scope: 'https://www.googleapis.com/auth/drive.file',
      },
      { profile: 'pro' },
    );

    const perso = await readToken({ profile: 'perso' });
    expect(perso?.email).toBe('perso@gmail.com');

    const profiles = await listProfiles();
    expect(profiles.map((p) => p.name)).toEqual(['perso', 'pro']);
    expect(profiles[0]?.authenticated).toBe(true);
    expect(profiles[1]?.email).toBe('pro@company.com');

    const removed = await deleteToken({ profile: 'perso' });
    expect(removed).toBe(true);
    expect(await readToken({ profile: 'perso' })).toBeNull();
  });

  it('supports clasp-style local auth file (-A <path>)', async () => {
    const localAuth = path.join(tempDir, '.sapfrc.json');
    await writeToken(
      { access_token: 'local-tok', refresh_token: 'local-ref', email: 'local@example.com' },
      { authPath: localAuth },
    );

    const loaded = await readToken({ authPath: localAuth });
    expect(loaded?.access_token).toBe('local-tok');
    expect(await listProfiles()).toEqual([]);

    expect(await deleteToken({ authPath: localAuth })).toBe(true);
    expect(await deleteToken({ authPath: localAuth })).toBe(false);
  });

  it('rejects unsafe profile names', () => {
    expect(() => validateProfileName('../escape')).toThrow();
    expect(() => validateProfileName('has space')).toThrow();
    expect(() => validateProfileName('')).toThrow();
    expect(validateProfileName('work_2026-main')).toBe('work_2026-main');
  });
});
