import path from 'node:path';
import { type IgnoreEngine } from '../config/ignore.js';
import { type RemoteFileEntry, type RemoteTree } from '../drive/remote-scanner.js';
import { type LocalFileEntry, type LocalTree } from './local-scanner.js';

export interface PullCreateFolderAction {
  relativePath: string;
  absolutePath: string;
  depth: number;
}

export interface PullDownloadFileAction {
  relativePath: string;
  absolutePath: string;
  fileId: string;
  remote: RemoteFileEntry;
}

export interface PullUpdateFileAction {
  relativePath: string;
  absolutePath: string;
  fileId: string;
  remote: RemoteFileEntry;
  local: LocalFileEntry;
  reason: 'md5_changed' | 'force';
}

export interface PullUnchangedFileEntry {
  relativePath: string;
  fileId: string;
  md5: string;
}

export interface PullDeleteFileAction {
  relativePath: string;
  absolutePath: string;
}

export interface PullDeleteFolderAction {
  relativePath: string;
  absolutePath: string;
  depth: number;
}

export interface PullSkippedGoogleNativeEntry {
  relativePath: string;
  fileId: string;
  mimeType: string;
}

export interface PullPlan {
  createFolders: PullCreateFolderAction[];
  downloadFiles: PullDownloadFileAction[];
  updateFiles: PullUpdateFileAction[];
  unchangedFiles: PullUnchangedFileEntry[];
  deleteFiles: PullDeleteFileAction[];
  deleteFolders: PullDeleteFolderAction[];
  orphanLocalFiles: string[];
  orphanLocalFolders: string[];
  skippedGoogleNative: PullSkippedGoogleNativeEntry[];
  skippedIgnored: string[];
  warnings: string[];
}

export interface PullDiffOptions {
  deleteLocal?: boolean;
  force?: boolean;
}

function isSafeRelativePosixPath(relativePath: string): boolean {
  if (!relativePath || relativePath.startsWith('/') || relativePath.includes('\0')) {
    return false;
  }
  const segments = relativePath.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.includes('\\')) {
      return false;
    }
  }
  return true;
}

function resolveSafeLocalPath(rootDir: string, relativePath: string): string | null {
  if (!isSafeRelativePosixPath(relativePath)) {
    return null;
  }
  const resolvedRoot = path.resolve(rootDir);
  const candidate = path.resolve(resolvedRoot, ...relativePath.split('/'));
  const rel = path.relative(resolvedRoot, candidate);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  return candidate;
}

function getDepth(relativePath: string): number {
  return relativePath.split('/').length;
}

export function computePullPlan(
  localTree: LocalTree,
  remoteTree: RemoteTree,
  ignoreEngine: IgnoreEngine,
  options: PullDiffOptions = {},
): PullPlan {
  const deleteLocal = Boolean(options.deleteLocal);
  const force = Boolean(options.force);

  const createFolders: PullCreateFolderAction[] = [];
  const downloadFiles: PullDownloadFileAction[] = [];
  const updateFiles: PullUpdateFileAction[] = [];
  const unchangedFiles: PullUnchangedFileEntry[] = [];
  const deleteFiles: PullDeleteFileAction[] = [];
  const deleteFolders: PullDeleteFolderAction[] = [];
  const orphanLocalFiles: string[] = [];
  const orphanLocalFolders: string[] = [];
  const skippedGoogleNative: PullSkippedGoogleNativeEntry[] = [];
  const skippedIgnored: string[] = [];
  const warnings: string[] = [...localTree.warnings, ...remoteTree.warnings];

  const localFolderSet = new Set(localTree.folders);

  // 1. Remote folders to create locally
  const sortedRemoteFolders = Array.from(remoteTree.folders.values()).sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );

  for (const remoteFolder of sortedRemoteFolders) {
    const absPath = resolveSafeLocalPath(localTree.rootDir, remoteFolder.relativePath);
    if (!absPath) {
      warnings.push(
        `Skipping unsafe Drive folder path "${remoteFolder.relativePath}" (invalid path segment).`,
      );
      continue;
    }
    if (ignoreEngine.isIgnored(remoteFolder.relativePath, true)) {
      skippedIgnored.push(`${remoteFolder.relativePath}/`);
      continue;
    }
    if (!localFolderSet.has(remoteFolder.relativePath)) {
      createFolders.push({
        relativePath: remoteFolder.relativePath,
        absolutePath: absPath,
        depth: getDepth(remoteFolder.relativePath),
      });
    }
  }
  createFolders.sort((a, b) => a.depth - b.depth || a.relativePath.localeCompare(b.relativePath));

  // 2. Remote files to download, update, or keep unchanged
  const sortedRemoteFiles = Array.from(remoteTree.files.values()).sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );

  for (const remote of sortedRemoteFiles) {
    const absPath = resolveSafeLocalPath(localTree.rootDir, remote.relativePath);
    if (!absPath) {
      warnings.push(
        `Skipping unsafe Drive file path "${remote.relativePath}" (invalid path segment).`,
      );
      continue;
    }

    if (ignoreEngine.isIgnored(remote.relativePath, false)) {
      skippedIgnored.push(remote.relativePath);
      continue;
    }

    if (remote.isGoogleNative) {
      skippedGoogleNative.push({
        relativePath: remote.relativePath,
        fileId: remote.id,
        mimeType: remote.mimeType,
      });
      warnings.push(
        `Skipping native Google file "${remote.relativePath}" (${remote.mimeType}): native Google Docs/Sheets/Slides cannot be pulled directly.`,
      );
      continue;
    }

    const local = localTree.files.get(remote.relativePath);
    if (!local) {
      downloadFiles.push({
        relativePath: remote.relativePath,
        absolutePath: absPath,
        fileId: remote.id,
        remote,
      });
      continue;
    }

    const md5Matches = Boolean(
      remote.md5Checksum && remote.md5Checksum.toLowerCase() === local.md5.toLowerCase(),
    );

    if (md5Matches && !force) {
      unchangedFiles.push({
        relativePath: remote.relativePath,
        fileId: remote.id,
        md5: local.md5,
      });
    } else {
      updateFiles.push({
        relativePath: remote.relativePath,
        absolutePath: absPath,
        fileId: remote.id,
        remote,
        local,
        reason: md5Matches ? 'force' : 'md5_changed',
      });
    }
  }

  // 3. Local-only files (orphans)
  const sortedLocalFiles = Array.from(localTree.files.values()).sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );

  for (const local of sortedLocalFiles) {
    if (remoteTree.files.has(local.relativePath)) continue;
    orphanLocalFiles.push(local.relativePath);
    if (deleteLocal) {
      deleteFiles.push({
        relativePath: local.relativePath,
        absolutePath: local.absolutePath,
      });
    }
  }

  // 4. Local-only folders (orphans, deepest-first)
  const sortedLocalFolders = [...localTree.folders].sort((a, b) => a.localeCompare(b));
  for (const relFolder of sortedLocalFolders) {
    if (remoteTree.folders.has(relFolder)) continue;
    orphanLocalFolders.push(relFolder);
    if (deleteLocal) {
      const absPath = resolveSafeLocalPath(localTree.rootDir, relFolder);
      if (absPath) {
        deleteFolders.push({
          relativePath: relFolder,
          absolutePath: absPath,
          depth: getDepth(relFolder),
        });
      }
    }
  }
  deleteFolders.sort((a, b) => b.depth - a.depth || a.relativePath.localeCompare(b.relativePath));

  return {
    createFolders,
    downloadFiles,
    updateFiles,
    unchangedFiles,
    deleteFiles,
    deleteFolders,
    orphanLocalFiles,
    orphanLocalFolders,
    skippedGoogleNative,
    skippedIgnored,
    warnings,
  };
}
