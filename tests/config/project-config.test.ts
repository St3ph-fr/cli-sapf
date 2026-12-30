import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  readProjectConfig,
  removeTargetFromConfig,
  resolveTargets,
  upsertTarget,
  writeProjectConfig,
} from '../../src/config/project-config.js';
import { SapfError } from '../../src/utils/errors.js';

describe('project-config (.sapf.json)', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sapf-projcfg-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('creates, persists, and resolves multi-target configurations', async () => {
    let config = upsertTarget(null, 'perso', {
      profile: 'perso',
      rootFolderId: '1PersoFolderId12345',
    });
    config = upsertTarget(config, 'pro', {
      profile: 'pro',
      rootFolderId: '1ProFolderId67890',
      rootDir: './docs',
      ignoreFile: '.sapfignore.pro',
    });

    await writeProjectConfig(tempDir, config);
    const loaded = await readProjectConfig(tempDir);

    expect(loaded.defaultTarget).toBe('perso');
    expect(Object.keys(loaded.targets)).toEqual(['perso', 'pro']);

    const defaultResolved = resolveTargets(loaded);
    expect(defaultResolved).toHaveLength(1);
    expect(defaultResolved[0]?.name).toBe('perso');

    const proResolved = resolveTargets(loaded, { target: 'pro' });
    expect(proResolved[0]?.config.rootDir).toBe('./docs');
    expect(proResolved[0]?.config.ignoreFile).toBe('.sapfignore.pro');

    const allResolved = resolveTargets(loaded, { all: true });
    expect(allResolved.map((t) => t.name)).toEqual(['perso', 'pro']);
  });

  it('reassigns defaultTarget when removing the current default, and blocks removing the last target', () => {
    let config = upsertTarget(null, 'perso', { rootFolderId: '1PersoFolderId12345' });
    config = upsertTarget(config, 'pro', { rootFolderId: '1ProFolderId67890' });

    const afterRemove = removeTargetFromConfig(config, 'perso');
    expect(afterRemove.defaultTarget).toBe('pro');
    expect(Object.keys(afterRemove.targets)).toEqual(['pro']);

    expect(() => removeTargetFromConfig(afterRemove, 'pro')).toThrow(SapfError);
  });

  it('throws CONFIG_NOT_FOUND when .sapf.json is missing', async () => {
    await expect(readProjectConfig(tempDir)).rejects.toMatchObject({
      code: 'CONFIG_NOT_FOUND',
    });
  });

  it('throws VALIDATION_ERROR when combining --all and --target', () => {
    const config = upsertTarget(null, 'default', { rootFolderId: '1FolderId123456' });
    expect(() => resolveTargets(config, { all: true, target: 'default' })).toThrow(SapfError);
  });
});
