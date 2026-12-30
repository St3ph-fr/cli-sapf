import { type DriveApi } from '../drive/types.js';
import { type RemoteTree } from '../drive/remote-scanner.js';
import { SapfError } from '../utils/errors.js';
import { type SyncPlan } from './diff-engine.js';

export interface SyncExecutionResult {
  dryRun: boolean;
  foldersCreated: number;
  filesCreated: number;
  filesUpdated: number;
  filesUnchanged: number;
  filesTrashed: number;
  foldersTrashed: number;
  skippedGoogleNative: number;
  warnings: string[];
}

export interface SyncExecutionCallbacks {
  onFolderCreated?: (relativePath: string, folderId: string) => void;
  onFileCreated?: (relativePath: string, fileId: string) => void;
  onFileUpdated?: (relativePath: string, fileId: string) => void;
  onItemTrashed?: (relativePath: string, kind: 'file' | 'folder') => void;
}

export interface ExecuteSyncOptions {
  drive: DriveApi;
  remoteTree: RemoteTree;
  plan: SyncPlan;
  dryRun?: boolean;
  concurrency?: number;
  callbacks?: SyncExecutionCallbacks;
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor++;
      await worker(items[index]!);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(workers);
}

export async function executeSyncPlan(options: ExecuteSyncOptions): Promise<SyncExecutionResult> {
  const { drive, remoteTree, plan, callbacks } = options;
  const dryRun = Boolean(options.dryRun);
  const concurrency = Math.max(1, options.concurrency ?? 4);

  if (dryRun) {
    return {
      dryRun: true,
      foldersCreated: plan.createFolders.length,
      filesCreated: plan.createFiles.length,
      filesUpdated: plan.updateFiles.length,
      filesUnchanged: plan.unchangedFiles.length,
      filesTrashed: plan.trashFiles.length,
      foldersTrashed: plan.trashFolders.length,
      skippedGoogleNative: plan.skippedGoogleNative.length,
      warnings: [...plan.warnings],
    };
  }

  // Map relativePath -> Drive folder ID ('' represents rootFolderId)
  const folderIdByPath = new Map<string, string>();
  folderIdByPath.set('', remoteTree.rootFolder.id);
  for (const [relPath, entry] of remoteTree.folders.entries()) {
    folderIdByPath.set(relPath, entry.id);
  }

  // 1. Create folders level by level (depth ascending)
  const foldersByDepth = new Map<number, typeof plan.createFolders>();
  for (const action of plan.createFolders) {
    const bucket = foldersByDepth.get(action.depth) ?? [];
    bucket.push(action);
    foldersByDepth.set(action.depth, bucket);
  }

  const sortedDepths = Array.from(foldersByDepth.keys()).sort((a, b) => a - b);
  let foldersCreated = 0;

  for (const depth of sortedDepths) {
    const batch = foldersByDepth.get(depth) ?? [];
    await runPool(batch, concurrency, async (action) => {
      const parentId = folderIdByPath.get(action.parentPath);
      if (!parentId) {
        throw new SapfError(
          'DRIVE_API_ERROR',
          `Internal sync error: parent folder "${action.parentPath}" has no Drive ID for "${action.relativePath}".`,
        );
      }
      const created = await drive.createFolder(action.name, parentId);
      folderIdByPath.set(action.relativePath, created.id);
      foldersCreated++;
      callbacks?.onFolderCreated?.(action.relativePath, created.id);
    });
  }

  // 2. Upload new files and update modified files in parallel
  let filesCreated = 0;
  let filesUpdated = 0;

  type FileTransferTask =
    | { kind: 'create'; action: (typeof plan.createFiles)[number] }
    | { kind: 'update'; action: (typeof plan.updateFiles)[number] };

  const transferTasks: FileTransferTask[] = [
    ...plan.createFiles.map((action) => ({ kind: 'create' as const, action })),
    ...plan.updateFiles.map((action) => ({ kind: 'update' as const, action })),
  ];

  await runPool(transferTasks, concurrency, async (task) => {
    if (task.kind === 'create') {
      const parentId = folderIdByPath.get(task.action.parentPath);
      if (!parentId) {
        throw new SapfError(
          'DRIVE_API_ERROR',
          `Internal sync error: parent folder "${task.action.parentPath}" has no Drive ID for file "${task.action.relativePath}".`,
        );
      }
      const uploaded = await drive.uploadFile({
        name: task.action.name,
        parentId,
        localFilePath: task.action.local.absolutePath,
        mimeType: task.action.local.mimeType,
      });
      filesCreated++;
      callbacks?.onFileCreated?.(task.action.relativePath, uploaded.id);
    } else {
      await drive.updateFile({
        fileId: task.action.fileId,
        localFilePath: task.action.local.absolutePath,
        mimeType: task.action.local.mimeType,
      });
      filesUpdated++;
      callbacks?.onFileUpdated?.(task.action.relativePath, task.action.fileId);
    }
  });

  // 3. Move orphaned files to Trash
  let filesTrashed = 0;
  await runPool(plan.trashFiles, concurrency, async (action) => {
    await drive.trashItem(action.fileId);
    filesTrashed++;
    callbacks?.onItemTrashed?.(action.relativePath, 'file');
  });

  // 4. Move orphaned folders to Trash (deepest first)
  let foldersTrashed = 0;
  const trashFoldersByDepth = new Map<number, typeof plan.trashFolders>();
  for (const action of plan.trashFolders) {
    const bucket = trashFoldersByDepth.get(action.depth) ?? [];
    bucket.push(action);
    trashFoldersByDepth.set(action.depth, bucket);
  }
  const descendingDepths = Array.from(trashFoldersByDepth.keys()).sort((a, b) => b - a);

  for (const depth of descendingDepths) {
    const batch = trashFoldersByDepth.get(depth) ?? [];
    await runPool(batch, concurrency, async (action) => {
      await drive.trashItem(action.folderId);
      foldersTrashed++;
      callbacks?.onItemTrashed?.(action.relativePath, 'folder');
    });
  }

  return {
    dryRun: false,
    foldersCreated,
    filesCreated,
    filesUpdated,
    filesUnchanged: plan.unchangedFiles.length,
    filesTrashed,
    foldersTrashed,
    skippedGoogleNative: plan.skippedGoogleNative.length,
    warnings: [...plan.warnings],
  };
}
