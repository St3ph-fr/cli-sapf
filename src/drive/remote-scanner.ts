import { SapfError } from '../utils/errors.js';
import {
  DRIVE_FOLDER_MIME,
  type DriveApi,
  type DriveItem,
  GOOGLE_APPS_MIME_PREFIX,
} from './types.js';

export interface RemoteFolderEntry {
  id: string;
  name: string;
  relativePath: string;
  duplicates: DriveItem[];
}

export interface RemoteFileEntry {
  id: string;
  name: string;
  relativePath: string;
  mimeType: string;
  md5Checksum?: string;
  modifiedTime?: string;
  isGoogleNative: boolean;
  duplicates: DriveItem[];
}

export interface RemoteTree {
  rootFolder: DriveItem;
  folders: Map<string, RemoteFolderEntry>;
  files: Map<string, RemoteFileEntry>;
  warnings: string[];
}

export function isGoogleNativeMime(mimeType: string): boolean {
  return mimeType.startsWith(GOOGLE_APPS_MIME_PREFIX) && mimeType !== DRIVE_FOLDER_MIME;
}

function compareByModifiedDesc(a: DriveItem, b: DriveItem): number {
  const timeA = a.modifiedTime ? Date.parse(a.modifiedTime) : 0;
  const timeB = b.modifiedTime ? Date.parse(b.modifiedTime) : 0;
  if (timeA !== timeB) return timeB - timeA;
  return a.id.localeCompare(b.id);
}

export async function scanRemoteTree(
  drive: DriveApi,
  rootFolderId: string,
  options: { concurrency?: number } = {},
): Promise<RemoteTree> {
  const rootFolder = await drive.getFolder(rootFolderId);
  if (rootFolder.trashed) {
    throw new SapfError(
      'DRIVE_API_ERROR',
      `Target Drive folder "${rootFolder.name}" (${rootFolderId}) is in the Trash.`,
      { hint: 'Restore the folder in Google Drive or point sapf to another folder.' },
    );
  }
  if (rootFolder.mimeType !== DRIVE_FOLDER_MIME) {
    throw new SapfError(
      'DRIVE_API_ERROR',
      `Drive item "${rootFolder.name}" (${rootFolderId}) is not a folder (mimeType: ${rootFolder.mimeType}).`,
    );
  }

  const folders = new Map<string, RemoteFolderEntry>();
  const files = new Map<string, RemoteFileEntry>();
  const warnings: string[] = [];
  const concurrency = Math.max(1, options.concurrency ?? 5);

  interface QueueNode {
    folderId: string;
    prefix: string;
  }

  let currentWave: QueueNode[] = [{ folderId: rootFolder.id, prefix: '' }];

  while (currentWave.length > 0) {
    const nextWave: QueueNode[] = [];

    for (let i = 0; i < currentWave.length; i += concurrency) {
      const batch = currentWave.slice(i, i + concurrency);
      const batchResults = await Promise.all(
        batch.map(async (node) => ({
          node,
          children: await drive.listChildren(node.folderId),
        })),
      );

      for (const { node, children } of batchResults) {
        const groupedFolders = new Map<string, DriveItem[]>();
        const groupedFiles = new Map<string, DriveItem[]>();

        for (const child of children) {
          if (child.trashed) continue;
          const normalizedName = child.name.normalize('NFC');
          const relativePath = node.prefix ? `${node.prefix}/${normalizedName}` : normalizedName;

          if (child.mimeType === DRIVE_FOLDER_MIME) {
            const list = groupedFolders.get(relativePath) ?? [];
            list.push(child);
            groupedFolders.set(relativePath, list);
          } else {
            const list = groupedFiles.get(relativePath) ?? [];
            list.push(child);
            groupedFiles.set(relativePath, list);
          }
        }

        for (const [relativePath, group] of groupedFolders.entries()) {
          group.sort(compareByModifiedDesc);
          const [primary, ...duplicates] = group;
          if (!primary) continue;

          if (duplicates.length > 0) {
            warnings.push(
              `Duplicate Drive folders found at "${relativePath}" (${group.length} copies); targeting most recently modified (${primary.id}).`,
            );
          }

          folders.set(relativePath, {
            id: primary.id,
            name: primary.name.normalize('NFC'),
            relativePath,
            duplicates,
          });
          nextWave.push({ folderId: primary.id, prefix: relativePath });
        }

        for (const [relativePath, group] of groupedFiles.entries()) {
          group.sort(compareByModifiedDesc);
          const [primary, ...duplicates] = group;
          if (!primary) continue;

          if (duplicates.length > 0) {
            warnings.push(
              `Duplicate Drive files found at "${relativePath}" (${group.length} copies); targeting most recently modified (${primary.id}).`,
            );
          }

          files.set(relativePath, {
            id: primary.id,
            name: primary.name.normalize('NFC'),
            relativePath,
            mimeType: primary.mimeType,
            md5Checksum: primary.md5Checksum,
            modifiedTime: primary.modifiedTime,
            isGoogleNative: isGoogleNativeMime(primary.mimeType),
            duplicates,
          });
        }
      }
    }

    currentWave = nextWave;
  }

  return {
    rootFolder,
    folders,
    files,
    warnings,
  };
}
