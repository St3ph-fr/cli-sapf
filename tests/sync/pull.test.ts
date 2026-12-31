import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IgnoreEngine } from '../../src/config/ignore.js';
import {
  DRIVE_FOLDER_MIME,
  type DriveApi,
  type DriveItem,
  type UpdateFileInput,
  type UploadFileInput,
} from '../../src/drive/types.js';
import { scanRemoteTree } from '../../src/drive/remote-scanner.js';
import { scanLocalTree } from '../../src/sync/local-scanner.js';
import { computePullPlan } from '../../src/sync/pull-engine.js';
import { executePullPlan } from '../../src/sync/pull-executor.js';

class FakePullDriveApi implements DriveApi {
  public readonly items = new Map<string, DriveItem & { content?: Buffer }>();
  public readonly downloadLog: string[] = [];

  constructor() {
    this.items.set('root', {
      id: 'root',
      name: 'DriveRoot',
      mimeType: DRIVE_FOLDER_MIME,
      trashed: false,
    });
  }

  seedFolder(id: string, name: string, parentId: string = 'root'): void {
    this.items.set(id, {
      id,
      name,
      mimeType: DRIVE_FOLDER_MIME,
      parents: [parentId],
      trashed: false,
    });
  }

  seedFile(id: string, name: string, content: string, parentId: string = 'root'): void {
    const buf = Buffer.from(content, 'utf8');
    this.items.set(id, {
      id,
      name,
      mimeType: 'text/plain',
      parents: [parentId],
      md5Checksum: crypto.createHash('md5').update(buf).digest('hex'),
      modifiedTime: new Date().toISOString(),
      trashed: false,
      content: buf,
    });
  }

  seedNativeDoc(id: string, name: string, parentId: string = 'root'): void {
    this.items.set(id, {
      id,
      name,
      mimeType: 'application/vnd.google-apps.document',
      parents: [parentId],
      trashed: false,
    });
  }

  async getFolder(folderId: string): Promise<DriveItem> {
    const item = this.items.get(folderId);
    if (!item) throw new Error(`Missing folder: ${folderId}`);
    return { ...item };
  }

  async listChildren(folderId: string): Promise<DriveItem[]> {
    return Array.from(this.items.values())
      .filter((i) => !i.trashed && i.parents?.includes(folderId))
      .map((i) => ({ ...i }));
  }

  async createFolder(): Promise<DriveItem> {
    throw new Error('Not expected during pull');
  }

  async uploadFile(_input: UploadFileInput): Promise<DriveItem> {
    throw new Error('Not expected during pull');
  }

  async updateFile(_input: UpdateFileInput): Promise<DriveItem> {
    throw new Error('Not expected during pull');
  }

  async downloadFile(fileId: string, destinationPath: string): Promise<void> {
    const item = this.items.get(fileId);
    if (!item) throw new Error(`Missing file: ${fileId}`);
    this.downloadLog.push(fileId);
    await fs.mkdir(path.dirname(destinationPath), { recursive: true });
    await fs.writeFile(destinationPath, item.content ?? Buffer.alloc(0));
  }

  async trashItem(): Promise<void> {
    throw new Error('Not expected during pull');
  }
}

describe('sapf pull engine and executor', () => {
  let tempDir: string;
  let fakeDrive: FakePullDriveApi;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sapf-pull-test-'));
    fakeDrive = new FakePullDriveApi();
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('pulls nested folders/files, skips unchanged on second pull, supports --force and --dry-run', async () => {
    fakeDrive.seedFolder('dir-docs', 'docs', 'root');
    fakeDrive.seedFile('f-readme', 'README.md', 'hello from drive', 'root');
    fakeDrive.seedFile('f-guide', 'guide.md', 'nested guide', 'dir-docs');
    fakeDrive.seedNativeDoc('f-gdoc', 'Live Doc', 'root');

    const ignoreEngine = new IgnoreEngine('.env\n*.tmp\n');

    // 1. Dry-run performs zero downloads and creates no files
    {
      const localTree = await scanLocalTree({ rootDir: tempDir, ignoreEngine });
      const remoteTree = await scanRemoteTree(fakeDrive, 'root');
      const plan = computePullPlan(localTree, remoteTree, ignoreEngine);
      const result = await executePullPlan({ drive: fakeDrive, plan, dryRun: true });

      expect(result.dryRun).toBe(true);
      expect(result.foldersCreated).toBe(1);
      expect(result.filesDownloaded).toBe(2);
      expect(result.skippedGoogleNative).toBe(1);
      expect(fakeDrive.downloadLog).toEqual([]);
    }

    // 2. Real pull downloads files and skips native Google Doc
    {
      const localTree = await scanLocalTree({ rootDir: tempDir, ignoreEngine });
      const remoteTree = await scanRemoteTree(fakeDrive, 'root');
      const plan = computePullPlan(localTree, remoteTree, ignoreEngine);
      const result = await executePullPlan({ drive: fakeDrive, plan });

      expect(result.foldersCreated).toBe(1);
      expect(result.filesDownloaded).toBe(2);
      expect(result.skippedGoogleNative).toBe(1);
      expect(await fs.readFile(path.join(tempDir, 'README.md'), 'utf8')).toBe('hello from drive');
      expect(await fs.readFile(path.join(tempDir, 'docs', 'guide.md'), 'utf8')).toBe(
        'nested guide',
      );
    }

    // 3. Second pull is idempotent (0 downloads)
    {
      fakeDrive.downloadLog.length = 0;
      const localTree = await scanLocalTree({ rootDir: tempDir, ignoreEngine });
      const remoteTree = await scanRemoteTree(fakeDrive, 'root');
      const plan = computePullPlan(localTree, remoteTree, ignoreEngine);
      const result = await executePullPlan({ drive: fakeDrive, plan });

      expect(result.filesUnchanged).toBe(2);
      expect(fakeDrive.downloadLog).toEqual([]);
    }

    // 4. --force re-downloads unchanged files
    {
      fakeDrive.downloadLog.length = 0;
      const localTree = await scanLocalTree({ rootDir: tempDir, ignoreEngine });
      const remoteTree = await scanRemoteTree(fakeDrive, 'root');
      const plan = computePullPlan(localTree, remoteTree, ignoreEngine, { force: true });
      const result = await executePullPlan({ drive: fakeDrive, plan });

      expect(result.filesUpdated).toBe(2);
      expect(fakeDrive.downloadLog).toHaveLength(2);
    }
  });

  it('respects .sapfignore on pull and preserves ignored local files even with --delete', async () => {
    // Remote has an ignored file (.env) and an unsafe filename (../escape.txt)
    fakeDrive.seedFile('f-env', '.env', 'REMOTE_SECRET=bad', 'root');
    fakeDrive.seedFile('f-unsafe', '../escape.txt', 'evil', 'root');
    fakeDrive.seedFile('f-keep', 'keep.txt', 'from drive', 'root');

    // Local has .env, an orphan tracked file, and an orphan folder containing an ignored file
    await fs.writeFile(path.join(tempDir, '.env'), 'LOCAL_SECRET=safe');
    await fs.writeFile(path.join(tempDir, 'orphan.txt'), 'delete me');
    await fs.mkdir(path.join(tempDir, 'local-only-with-secret'), { recursive: true });
    await fs.writeFile(path.join(tempDir, 'local-only-with-secret', '.env'), 'KEEP_ME');
    await fs.mkdir(path.join(tempDir, 'local-empty-orphan'), { recursive: true });
    await fs.writeFile(path.join(tempDir, 'local-empty-orphan', 'old.txt'), 'gone');

    const ignoreEngine = new IgnoreEngine('.env\n');
    const localTree = await scanLocalTree({ rootDir: tempDir, ignoreEngine });
    const remoteTree = await scanRemoteTree(fakeDrive, 'root');
    const plan = computePullPlan(localTree, remoteTree, ignoreEngine, { deleteLocal: true });
    const result = await executePullPlan({ drive: fakeDrive, plan });

    // Remote .env ignored, unsafe path skipped with warning, keep.txt downloaded
    expect(result.filesDownloaded).toBe(1);
    expect(result.skippedIgnored).toBe(1);
    expect(result.warnings.some((w) => w.includes('unsafe Drive file path'))).toBe(true);
    expect(await fs.readFile(path.join(tempDir, '.env'), 'utf8')).toBe('LOCAL_SECRET=safe');

    // Orphan files deleted; empty orphan folder deleted; folder containing ignored .env preserved!
    expect(result.filesDeleted).toBe(2);
    expect(result.foldersDeleted).toBe(1);
    expect(
      await fs.readFile(path.join(tempDir, 'local-only-with-secret', '.env'), 'utf8'),
    ).toBe('KEEP_ME');
    await expect(fs.access(path.join(tempDir, 'orphan.txt'))).rejects.toThrow();
    await expect(fs.access(path.join(tempDir, 'local-empty-orphan'))).rejects.toThrow();
  });
});
