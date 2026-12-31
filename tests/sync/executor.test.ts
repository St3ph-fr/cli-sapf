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
import { computeSyncPlan } from '../../src/sync/diff-engine.js';
import { executeSyncPlan } from '../../src/sync/executor.js';
import { scanLocalTree } from '../../src/sync/local-scanner.js';

class FakeDriveApi implements DriveApi {
  private seq = 1;
  public readonly items = new Map<string, DriveItem & { content?: Buffer }>();
  public readonly callLog: string[] = [];

  constructor() {
    this.items.set('root', {
      id: 'root',
      name: 'DriveRoot',
      mimeType: DRIVE_FOLDER_MIME,
      trashed: false,
    });
  }

  seedItem(item: DriveItem & { content?: Buffer }): void {
    this.items.set(item.id, item);
  }

  async getFolder(folderId: string): Promise<DriveItem> {
    const item = this.items.get(folderId);
    if (!item) throw new Error(`Folder not found: ${folderId}`);
    return { ...item };
  }

  async listChildren(folderId: string): Promise<DriveItem[]> {
    const result: DriveItem[] = [];
    for (const item of this.items.values()) {
      if (!item.trashed && item.parents?.includes(folderId)) {
        result.push({ ...item });
      }
    }
    return result;
  }

  async createFolder(name: string, parentId?: string): Promise<DriveItem> {
    const id = `folder-${this.seq++}`;
    this.callLog.push(`createFolder:${name}:${parentId ?? ''}`);
    const created: DriveItem = {
      id,
      name,
      mimeType: DRIVE_FOLDER_MIME,
      parents: parentId ? [parentId] : undefined,
      modifiedTime: new Date().toISOString(),
      trashed: false,
    };
    this.items.set(id, created);
    return { ...created };
  }

  async uploadFile(input: UploadFileInput): Promise<DriveItem> {
    const content = await fs.readFile(input.localFilePath);
    const md5Checksum = crypto.createHash('md5').update(content).digest('hex');
    const id = `file-${this.seq++}`;
    this.callLog.push(`uploadFile:${input.name}:${input.parentId}`);
    const created: DriveItem & { content: Buffer } = {
      id,
      name: input.name,
      mimeType: input.mimeType,
      parents: [input.parentId],
      md5Checksum,
      modifiedTime: new Date().toISOString(),
      size: String(content.length),
      trashed: false,
      content,
    };
    this.items.set(id, created);
    return { ...created };
  }

  async updateFile(input: UpdateFileInput): Promise<DriveItem> {
    const existing = this.items.get(input.fileId);
    if (!existing) throw new Error(`File not found: ${input.fileId}`);
    const content = await fs.readFile(input.localFilePath);
    const md5Checksum = crypto.createHash('md5').update(content).digest('hex');
    this.callLog.push(`updateFile:${input.fileId}`);
    existing.mimeType = input.mimeType;
    existing.md5Checksum = md5Checksum;
    existing.size = String(content.length);
    existing.modifiedTime = new Date().toISOString();
    existing.content = content;
    return { ...existing };
  }

  async downloadFile(fileId: string, destinationPath: string): Promise<void> {
    const existing = this.items.get(fileId);
    if (!existing) throw new Error(`File not found: ${fileId}`);
    this.callLog.push(`downloadFile:${fileId}`);
    await fs.mkdir(path.dirname(destinationPath), { recursive: true });
    await fs.writeFile(destinationPath, existing.content ?? Buffer.alloc(0));
  }

  async trashItem(fileId: string): Promise<void> {
    const existing = this.items.get(fileId);
    if (!existing) throw new Error(`Item not found: ${fileId}`);
    this.callLog.push(`trashItem:${fileId}`);
    existing.trashed = true;
  }
}

describe('end-to-end sync execution with FakeDriveApi', () => {
  let tempDir: string;
  let fakeDrive: FakeDriveApi;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sapf-exec-test-'));
    fakeDrive = new FakeDriveApi();
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('performs initial push, idempotent second push, incremental update, dry-run, and --delete to Trash', async () => {
    await fs.mkdir(path.join(tempDir, 'src', 'utils'), { recursive: true });
    await fs.writeFile(path.join(tempDir, 'README.md'), 'v1');
    await fs.writeFile(path.join(tempDir, 'src', 'utils', 'helper.ts'), 'export const x = 1;');

    const ignoreEngine = new IgnoreEngine('');

    // 1. Dry-run performs zero mutations
    {
      const localTree = await scanLocalTree({ rootDir: tempDir, ignoreEngine });
      const remoteTree = await scanRemoteTree(fakeDrive, 'root');
      const plan = computeSyncPlan(localTree, remoteTree);
      const result = await executeSyncPlan({
        drive: fakeDrive,
        remoteTree,
        plan,
        dryRun: true,
      });

      expect(result.dryRun).toBe(true);
      expect(result.foldersCreated).toBe(2);
      expect(result.filesCreated).toBe(2);
      expect(fakeDrive.callLog).toEqual([]);
    }

    // 2. Real initial push creates folders parent -> child and uploads both files
    {
      const localTree = await scanLocalTree({ rootDir: tempDir, ignoreEngine });
      const remoteTree = await scanRemoteTree(fakeDrive, 'root');
      const plan = computeSyncPlan(localTree, remoteTree);
      const result = await executeSyncPlan({ drive: fakeDrive, remoteTree, plan });

      expect(result.foldersCreated).toBe(2);
      expect(result.filesCreated).toBe(2);
      expect(result.filesUpdated).toBe(0);
      expect(fakeDrive.callLog[0]).toBe('createFolder:src:root');
      expect(fakeDrive.callLog[1]).toMatch(/^createFolder:utils:folder-/);
    }

    // 3. Second push with no changes performs zero write API calls
    {
      fakeDrive.callLog.length = 0;
      const localTree = await scanLocalTree({ rootDir: tempDir, ignoreEngine });
      const remoteTree = await scanRemoteTree(fakeDrive, 'root');
      const plan = computeSyncPlan(localTree, remoteTree);
      const result = await executeSyncPlan({ drive: fakeDrive, remoteTree, plan });

      expect(result.filesUnchanged).toBe(2);
      expect(fakeDrive.callLog).toEqual([]);
    }

    // 4. Modify one file -> only that file is updated, preserving its Drive ID
    const remoteBeforeUpdate = await scanRemoteTree(fakeDrive, 'root');
    const readmeIdBefore = remoteBeforeUpdate.files.get('README.md')!.id;

    await fs.writeFile(path.join(tempDir, 'README.md'), 'v2 updated');
    {
      fakeDrive.callLog.length = 0;
      const localTree = await scanLocalTree({ rootDir: tempDir, ignoreEngine });
      const remoteTree = await scanRemoteTree(fakeDrive, 'root');
      const plan = computeSyncPlan(localTree, remoteTree);
      const result = await executeSyncPlan({ drive: fakeDrive, remoteTree, plan });

      expect(result.filesUpdated).toBe(1);
      expect(result.filesUnchanged).toBe(1);
      expect(fakeDrive.callLog).toEqual([`updateFile:${readmeIdBefore}`]);
    }

    // 5. Delete local file + seed a native Google Doc -> --delete trashes only the deleted regular file
    fakeDrive.seedItem({
      id: 'gdoc-keep',
      name: 'Meeting Notes',
      mimeType: 'application/vnd.google-apps.document',
      parents: ['root'],
      trashed: false,
    });
    await fs.rm(path.join(tempDir, 'src'), { recursive: true, force: true });

    {
      fakeDrive.callLog.length = 0;
      const localTree = await scanLocalTree({ rootDir: tempDir, ignoreEngine });
      const remoteTree = await scanRemoteTree(fakeDrive, 'root');
      const plan = computeSyncPlan(localTree, remoteTree, { deleteOrphans: true });
      const result = await executeSyncPlan({ drive: fakeDrive, remoteTree, plan });

      expect(result.filesTrashed).toBe(1);
      expect(result.foldersTrashed).toBe(2);
      expect(result.skippedGoogleNative).toBe(1);
      expect(fakeDrive.items.get('gdoc-keep')?.trashed).toBe(false);
    }
  });

  it('warns on duplicate Drive filenames and targets the most recently modified copy', async () => {
    fakeDrive.seedItem({
      id: 'dup-old',
      name: 'report.txt',
      mimeType: 'text/plain',
      parents: ['root'],
      md5Checksum: 'old',
      modifiedTime: '2026-01-01T10:00:00.000Z',
      trashed: false,
    });
    fakeDrive.seedItem({
      id: 'dup-new',
      name: 'report.txt',
      mimeType: 'text/plain',
      parents: ['root'],
      md5Checksum: 'different',
      modifiedTime: '2026-06-01T10:00:00.000Z',
      trashed: false,
    });

    await fs.writeFile(path.join(tempDir, 'report.txt'), 'latest content');
    const localTree = await scanLocalTree({
      rootDir: tempDir,
      ignoreEngine: new IgnoreEngine(''),
    });
    const remoteTree = await scanRemoteTree(fakeDrive, 'root');
    expect(remoteTree.warnings.some((w) => w.includes('Duplicate Drive files'))).toBe(true);

    const plan = computeSyncPlan(localTree, remoteTree);
    await executeSyncPlan({ drive: fakeDrive, remoteTree, plan });

    expect(fakeDrive.callLog).toEqual(['updateFile:dup-new']);
    expect(fakeDrive.items.get('dup-old')?.trashed).toBe(false);
  });
});
