import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IgnoreEngine } from '../../src/config/ignore.js';
import { computeFileMd5, scanLocalTree } from '../../src/sync/local-scanner.js';

describe('scanLocalTree', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sapf-localscan-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('scans nested files with POSIX paths, excludes ignored dirs, and computes streaming MD5', async () => {
    await fs.mkdir(path.join(tempDir, '.git'), { recursive: true });
    await fs.mkdir(path.join(tempDir, 'node_modules', 'pkg'), { recursive: true });
    await fs.mkdir(path.join(tempDir, 'docs', 'sub'), { recursive: true });

    await fs.writeFile(path.join(tempDir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await fs.writeFile(path.join(tempDir, 'node_modules', 'pkg', 'index.js'), 'ignored');
    await fs.writeFile(path.join(tempDir, 'README.md'), 'Hello sapf!');
    await fs.writeFile(path.join(tempDir, 'docs', 'sub', 'café.txt'), 'Accented content');
    await fs.writeFile(path.join(tempDir, '.sapf.json'), '{}');

    const engine = new IgnoreEngine('node_modules/\n');
    const tree = await scanLocalTree({ rootDir: tempDir, ignoreEngine: engine });

    expect(tree.folders).toEqual(['docs', 'docs/sub']);
    expect(Array.from(tree.files.keys()).sort()).toEqual(['README.md', 'docs/sub/café.txt']);

    const readme = tree.files.get('README.md')!;
    const expectedMd5 = crypto.createHash('md5').update('Hello sapf!').digest('hex');
    expect(readme.md5).toBe(expectedMd5);
    expect(readme.mimeType).toBe('text/markdown');
    expect(await computeFileMd5(readme.absolutePath)).toBe(expectedMd5);
  });
});
