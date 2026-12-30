import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IgnoreEngine, loadIgnoreEngine } from '../../src/config/ignore.js';

describe('IgnoreEngine (.sapfignore)', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sapf-ignore-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('always ignores built-in security/metadata paths even if negated in user rules', () => {
    const engine = new IgnoreEngine('!.git/\n!.sapf.json\n!.sapfrc.json\n');
    expect(engine.isIgnored('.git', true)).toBe(true);
    expect(engine.isIgnored('.git/config', false)).toBe(true);
    expect(engine.isIgnored('.sapf.json', false)).toBe(true);
    expect(engine.isIgnored('.sapfignore', false)).toBe(true);
    expect(engine.isIgnored('.sapfignore.pro', false)).toBe(true);
    expect(engine.isIgnored('.sapfrc.json', false)).toBe(true);
    expect(engine.isIgnored('.DS_Store', false)).toBe(true);
  });

  it('applies standard .gitignore syntax including negation and directories', () => {
    const engine = new IgnoreEngine(`
# Comments are ignored
node_modules/
*.log
!important.log
secret/
`);

    expect(engine.isIgnored('node_modules', true)).toBe(true);
    expect(engine.isIgnored('node_modules/pkg/index.js', false)).toBe(true);
    expect(engine.isIgnored('debug.log', false)).toBe(true);
    expect(engine.isIgnored('important.log', false)).toBe(false);
    expect(engine.isIgnored('secret/key.txt', false)).toBe(true);
    expect(engine.isIgnored('src/app.ts', false)).toBe(false);
  });

  it('loads target-specific ignoreFile and falls back cleanly when missing', async () => {
    await fs.writeFile(path.join(tempDir, '.sapfignore.pro'), 'drafts/\n*.tmp\n', 'utf8');

    const { engine, loadedFrom } = await loadIgnoreEngine({
      projectRoot: tempDir,
      ignoreFile: '.sapfignore.pro',
    });
    expect(loadedFrom).toBe(path.join(tempDir, '.sapfignore.pro'));
    expect(engine.isIgnored('drafts/note.md', false)).toBe(true);
    expect(engine.isIgnored('final/doc.md', false)).toBe(false);

    const missing = await loadIgnoreEngine({
      projectRoot: tempDir,
      ignoreFile: '.sapfignore.nonexistent',
    });
    expect(missing.loadedFrom).toBeNull();
    expect(missing.engine.isIgnored('.git/HEAD', false)).toBe(true);
    expect(missing.engine.isIgnored('final/doc.md', false)).toBe(false);
  });
});
