import fsp from 'node:fs/promises';
import { type DriveApi } from '../drive/types.js';
import { type PullPlan } from './pull-engine.js';

export interface PullExecutionResult {
  dryRun: boolean;
  foldersCreated: number;
  filesDownloaded: number;
  filesUpdated: number;
  filesUnchanged: number;
  filesDeleted: number;
  foldersDeleted: number;
  skippedGoogleNative: number;
  skippedIgnored: number;
  warnings: string[];
}

export interface PullExecutionCallbacks {
  onFolderCreated?: (relativePath: string) => void;
  onFileDownloaded?: (relativePath: string) => void;
  onFileUpdated?: (relativePath: string) => void;
  onItemDeleted?: (relativePath: string, kind: 'file' | 'folder') => void;
}

export interface ExecutePullOptions {
  drive: DriveApi;
  plan: PullPlan;
  dryRun?: boolean;
  concurrency?: number;
  callbacks?: PullExecutionCallbacks;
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

export async function executePullPlan(options: ExecutePullOptions): Promise<PullExecutionResult> {
  const { drive, plan, callbacks } = options;
  const dryRun = Boolean(options.dryRun);
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const warnings = [...plan.warnings];

  if (dryRun) {
    return {
      dryRun: true,
      foldersCreated: plan.createFolders.length,
      filesDownloaded: plan.downloadFiles.length,
      filesUpdated: plan.updateFiles.length,
      filesUnchanged: plan.unchangedFiles.length,
      filesDeleted: plan.deleteFiles.length,
      foldersDeleted: plan.deleteFolders.length,
      skippedGoogleNative: plan.skippedGoogleNative.length,
      skippedIgnored: plan.skippedIgnored.length,
      warnings,
    };
  }

  // 1. Create missing local folders
  let foldersCreated = 0;
  for (const folder of plan.createFolders) {
    await fsp.mkdir(folder.absolutePath, { recursive: true });
    foldersCreated++;
    callbacks?.onFolderCreated?.(folder.relativePath);
  }

  // 2. Download new & updated files in parallel
  let filesDownloaded = 0;
  let filesUpdated = 0;

  type DownloadTask =
    | { kind: 'download'; action: (typeof plan.downloadFiles)[number] }
    | { kind: 'update'; action: (typeof plan.updateFiles)[number] };

  const tasks: DownloadTask[] = [
    ...plan.downloadFiles.map((action) => ({ kind: 'download' as const, action })),
    ...plan.updateFiles.map((action) => ({ kind: 'update' as const, action })),
  ];

  await runPool(tasks, concurrency, async (task) => {
    await drive.downloadFile(task.action.fileId, task.action.absolutePath);
    if (task.kind === 'download') {
      filesDownloaded++;
      callbacks?.onFileDownloaded?.(task.action.relativePath);
    } else {
      filesUpdated++;
      callbacks?.onFileUpdated?.(task.action.relativePath);
    }
  });

  // 3. Delete orphaned local files (never ignored files)
  let filesDeleted = 0;
  for (const file of plan.deleteFiles) {
    await fsp.unlink(file.absolutePath);
    filesDeleted++;
    callbacks?.onItemDeleted?.(file.relativePath, 'file');
  }

  // 4. Delete orphaned local folders deepest-first ONLY when empty (preserves ignored files inside)
  let foldersDeleted = 0;
  for (const folder of plan.deleteFolders) {
    try {
      const remaining = await fsp.readdir(folder.absolutePath);
      if (remaining.length === 0) {
        await fsp.rmdir(folder.absolutePath);
        foldersDeleted++;
        callbacks?.onItemDeleted?.(folder.relativePath, 'folder');
      } else {
        warnings.push(
          `Preserved local folder "${folder.relativePath}" because it still contains ignored or untracked files.`,
        );
      }
    } catch {
      // Folder may already be gone
    }
  }

  return {
    dryRun: false,
    foldersCreated,
    filesDownloaded,
    filesUpdated,
    filesUnchanged: plan.unchangedFiles.length,
    filesDeleted,
    foldersDeleted,
    skippedGoogleNative: plan.skippedGoogleNative.length,
    skippedIgnored: plan.skippedIgnored.length,
    warnings,
  };
}
