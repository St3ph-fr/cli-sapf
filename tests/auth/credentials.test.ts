import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  loadCredentialsForProfile,
  parseCredentialsJson,
  saveCredentialsFromFile,
} from '../../src/auth/credentials.js';
import { SapfError } from '../../src/utils/errors.js';

const VALID_DESKTOP_CREDS = JSON.stringify({
  installed: {
    client_id: '123456-abcdef.apps.googleusercontent.com',
    client_secret: 'GOCSPX-secret-value',
    project_id: 'my-sapf-project',
    redirect_uris: ['http://localhost'],
  },
});

describe('credentials validation and resolution', () => {
  let tempDir: string;
  const originalConfigDir = process.env.SAPF_CONFIG_DIR;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sapf-creds-test-'));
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

  it('parses valid Desktop app OAuth credentials', () => {
    const creds = parseCredentialsJson(VALID_DESKTOP_CREDS);
    expect(creds.client_id).toBe('123456-abcdef.apps.googleusercontent.com');
    expect(creds.client_secret).toBe('GOCSPX-secret-value');
    expect(creds.project_id).toBe('my-sapf-project');
  });

  it('rejects Service Account JSON with a helpful hint', () => {
    const saJson = JSON.stringify({
      type: 'service_account',
      project_id: 'p',
      private_key_id: 'k',
      client_email: 'sa@p.iam.gserviceaccount.com',
    });
    expect(() => parseCredentialsJson(saJson)).toThrow(SapfError);
    try {
      parseCredentialsJson(saJson);
    } catch (err) {
      expect((err as SapfError).code).toBe('CREDENTIALS_INVALID');
      expect((err as SapfError).message).toMatch(/Service Account/i);
    }
  });

  it('rejects Web application OAuth JSON', () => {
    const webJson = JSON.stringify({
      web: { client_id: 'abc', client_secret: 'xyz' },
    });
    expect(() => parseCredentialsJson(webJson)).toThrow(/Desktop app/i);
  });

  it('rejects invalid JSON and missing fields', () => {
    expect(() => parseCredentialsJson('{not json')).toThrow(SapfError);
    expect(() => parseCredentialsJson(JSON.stringify({ installed: { client_id: 'only' } }))).toThrow(
      SapfError,
    );
  });

  it('resolves credentials in order: explicit > profile > global', async () => {
    const globalSource = path.join(tempDir, 'global-creds.json');
    const proSource = path.join(tempDir, 'pro-creds.json');
    const explicitSource = path.join(tempDir, 'explicit-creds.json');

    await fs.writeFile(globalSource, VALID_DESKTOP_CREDS, 'utf8');
    await fs.writeFile(
      proSource,
      JSON.stringify({
        installed: { client_id: 'pro-client', client_secret: 'pro-secret' },
      }),
      'utf8',
    );
    await fs.writeFile(
      explicitSource,
      JSON.stringify({
        installed: { client_id: 'explicit-client', client_secret: 'explicit-secret' },
      }),
      'utf8',
    );

    await saveCredentialsFromFile(globalSource);
    await saveCredentialsFromFile(proSource, { profile: 'pro' });

    const persoLoaded = await loadCredentialsForProfile({ profile: 'perso' });
    expect(persoLoaded.scopeLevel).toBe('global');
    expect(persoLoaded.credentials.client_id).toBe('123456-abcdef.apps.googleusercontent.com');

    const proLoaded = await loadCredentialsForProfile({ profile: 'pro' });
    expect(proLoaded.scopeLevel).toBe('profile');
    expect(proLoaded.credentials.client_id).toBe('pro-client');

    const explicitLoaded = await loadCredentialsForProfile({
      profile: 'pro',
      credsPath: explicitSource,
    });
    expect(explicitLoaded.scopeLevel).toBe('explicit');
    expect(explicitLoaded.credentials.client_id).toBe('explicit-client');
  });
});
