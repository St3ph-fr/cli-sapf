import { type RemoteFileEntry, type RemoteTree } from '../drive/remote-scanner.js';
import { type LocalFileEntry, type LocalTree } from './local-scanner.js';

export interface CreateFolderAction {
  relativePath: string;
  parentPath: string;
  name: string;
  depth: number;
}

export interface CreateFileAction {
  relativePath: string;
  parentPath: string;
  name: string;
  local: LocalFileEntry;
}

export interface UpdateFileAction {
  relativePath: string;
  fileId: string;
  local: LocalFileEntry;
  remote: RemoteFileEntry;
  reason: 'md5_changed' | 'force';
}

export interface UnchangedFileEntry {
  relativePath: string;
  fileId: string;
  md5: string;
}

export interface TrashFileAction {
  relativePath: string;
  fileId: string;
  name: string;
}

export interface TrashFolderAction {
  relativePath: string;
  folderId: string;
  name: string;
  depth: number;
}

export interface OrphanFileEntry {
  relativePath: string;
  fileId: string;
  name: string;
  isGoogleNative: boolean;
}

export interface OrphanFolderEntry {
  relativePath: string;
  folderId: string;
  name: string;
}

export interface SkippedGoogleNativeEntry {
  relativePath: string;
  fileId: string;
  mimeType: string;
  reason: 'conflict_with_local' | 'protected_from_delete';
}

export interface SyncPlan {
  createFolders: CreateFolderAction[];
  createFiles: CreateFileAction[];
  updateFiles: UpdateFileAction[];
  unchangedFiles: UnchangedFileEntry[];
  trashFiles: TrashFileAction[];
  trashFolders: TrashFolderAction[];
  orphanFiles: OrphanFileEntry[];
  orphanFolders: OrphanFolderEntry[];
  skippedGoogleNative: SkippedGoogleNativeEntry[];
  warnings: string[];
}

export interface DiffOptions {
  deleteOrphans?: boolean;
  force?: boolean;
}

function splitParentAndName(relativePath: string): { parentPath: string; name: string; depth: number } {
  const parts = relativePath.split('/');
  const name = parts[parts.length - 1] ?? relativePath;
  const parentPath = parts.slice(0, -1).join('/');
  return { parentPath, name, depth: parts.length };
}

function collectAncestorPaths(relativePath: string): string[] {
  const parts = relativePath.split('/');
  const ancestors: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    ancestors.push(parts.slice(0, i).join('/'));
  }
  return ancestors;
}

export function computeSyncPlan(
  localTree: LocalTree,
  remoteTree: RemoteTree,
  options: DiffOptions = {},
): SyncPlan {
  const deleteOrphans = Boolean(options.deleteOrphans);
  const force = Boolean(options.force);

  const createFolders: CreateFolderAction[] = [];
  const createFiles: CreateFileAction[] = [];
  const updateFiles: UpdateFileAction[] = [];
  const unchangedFiles: UnchangedFileEntry[] = [];
  const trashFiles: TrashFileAction[] = [];
  const trashFolders: TrashFolderAction[] = [];
  const orphanFiles: OrphanFileEntry[] = [];
  const orphanFolders: OrphanFolderEntry[] = [];
  const skippedGoogleNative: SkippedGoogleNativeEntry[] = [];
  const warnings: string[] = [...localTree.warnings, ...remoteTree.warnings];

  const localFolderSet = new Set(localTree.folders);

  // 1. Folders to create (present locally, missing remotely)
  for (const folderPath of localTree.folders) {
    if (!remoteTree.folders.has(folderPath)) {
      const { parentPath, name, depth } = splitParentAndName(folderPath);
      createFolders.push({ relativePath: folderPath, parentPath, name, depth });
    }
  }
  createFolders.sort((a, b) => a.depth - b.depth || a.relativePath.localeCompare(b.relativePath));

  // 2. Files to create, update, or keep unchanged
  const sortedLocalFiles = Array.from(localTree.files.values()).sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );

  for (const local of sortedLocalFiles) {
    const remote = remoteTree.files.get(local.relativePath);
    if (!remote) {
      const { parentPath, name } = splitParentAndName(local.relativePath);
      createFiles.push({
        relativePath: local.relativePath,
        parentPath,
        name,
        local,
      });
      continue;
    }

    if (remote.isGoogleNative) {
      skippedGoogleNative.push({
        relativePath: local.relativePath,
        fileId: remote.id,
        mimeType: remote.mimeType,
        reason: 'conflict_with_local',
      });
      warnings.push(
        `Skipping "${local.relativePath}": a native Google file (${remote.mimeType}) with the same name exists on Drive and will not be overwritten.`,
      );
      continue;
    }

    const md5Matches = Boolean(
      remote.md5Checksum && remote.md5Checksum.toLowerCase() === local.md5.toLowerCase(),
    );

    if (md5Matches && !force) {
      unchangedFiles.push({
        relativePath: local.relativePath,
        fileId: remote.id,
        md5: local.md5,
      });
    } else {
      updateFiles.push({
        relativePath: local.relativePath,
        fileId: remote.id,
        local,
        remote,
        reason: md5Matches ? 'force' : 'md5_changed',
      });
    }
  }

  // 3. Remote-only files (orphans)
  const protectedFolders = new Set<string>();
  const sortedRemoteFiles = Array.from(remoteTree.files.values()).sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );

  for (const remote of sortedRemoteFiles) {
    if (localTree.files.has(remote.relativePath)) continue;

    orphanFiles.push({
      relativePath: remote.relativePath,
      fileId: remote.id,
      name: remote.name,
      isGoogleNative: remote.isGoogleNative,
    });

    if (remote.isGoogleNative) {
      for (const ancestor of collectAncestorPaths(remote.relativePath)) {
        protectedFolders.add(ancestor);
      }
      if (deleteOrphans) {
        skippedGoogleNative.push({
          relativePath: remote.relativePath,
          fileId: remote.id,
          mimeType: remote.mimeType,
          reason: 'protected_from_delete',
        });
        warnings.push(
          `Preserving native Google file "${remote.relativePath}" (${remote.mimeType}) despite --delete.`,
        );
      }
      continue;
    }

    if (deleteOrphans) {
      trashFiles.push({
        relativePath: remote.relativePath,
        fileId: remote.id,
        name: remote.name,
      });
    }
  }

  // 4. Remote-only folders (orphans) — trash deepest-first only if not protecting a Google native file
  const sortedRemoteFolders = Array.from(remoteTree.folders.values()).sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );

  for (const remoteFolder of sortedRemoteFolders) {
    if (localFolderSet.has(remoteFolder.relativePath)) continue;

    orphanFolders.push({
      relativePath: remoteFolder.relativePath,
      folderId: remoteFolder.id,
      name: remoteFolder.name,
    });

    if (deleteOrphans) {
      if (protectedFolders.has(remoteFolder.relativePath)) {
        warnings.push(
          `Preserving folder "${remoteFolder.relativePath}" despite --delete because it contains a protected native Google file.`,
        );
      } else {
        const { depth } = splitParentAndName(remoteFolder.relativePath);
        trashFolders.push({
          relativePath: remoteFolder.relativePath,
          folderId: remoteFolder.id,
          name: remoteFolder.name,
          depth,
        });
      }
    }
  }

  trashFolders.sort((a, b) => b.depth - a.depth || a.relativePath.localeCompare(b.relativePath));

  return {
    createFolders,
    createFiles,
    updateFiles,
    unchangedFiles,
    trashFiles,
    trashFolders,
    orphanFiles,
    orphanFolders,
    skippedGoogleNative,
    warnings,
  };
}
