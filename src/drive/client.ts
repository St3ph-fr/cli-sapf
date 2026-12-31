import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { drive as createDriveClient, type drive_v3 } from '@googleapis/drive';
import { type OAuth2Client } from 'google-auth-library';
import { SapfError } from '../utils/errors.js';
import {
  DRIVE_FOLDER_MIME,
  type DriveApi,
  type DriveItem,
  type UpdateFileInput,
  type UploadFileInput,
} from './types.js';

export * from './types.js';

const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);
const RETRYABLE_ERROR_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE']);

interface GaxiosLikeError {
  code?: number | string;
  status?: number;
  response?: {
    status?: number;
    data?: {
      error?: string | { message?: string; code?: number };
      error_description?: string;
    };
  };
  message?: string;
}

function getHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const err = error as GaxiosLikeError;
  if (typeof err.response?.status === 'number') return err.response.status;
  if (typeof err.status === 'number') return err.status;
  if (typeof err.code === 'number') return err.code;
  return undefined;
}

function isRetryableError(error: unknown): boolean {
  const status = getHttpStatus(error);
  if (status !== undefined && RETRYABLE_STATUS_CODES.has(status)) {
    return true;
  }
  if (error && typeof error === 'object') {
    const code = (error as GaxiosLikeError).code;
    if (typeof code === 'string' && RETRYABLE_ERROR_CODES.has(code)) {
      return true;
    }
  }
  return false;
}

function translateDriveError(error: unknown, context: string): SapfError {
  if (error instanceof SapfError) return error;

  const status = getHttpStatus(error);
  const err = (error ?? {}) as GaxiosLikeError;
  const rawData = err.response?.data;
  const apiMessage =
    typeof rawData?.error === 'object'
      ? rawData.error?.message
      : rawData?.error_description || (typeof rawData?.error === 'string' ? rawData.error : undefined);
  const message = apiMessage || err.message || String(error);

  if (
    status === 401 ||
    (typeof rawData?.error === 'string' && rawData.error === 'invalid_grant') ||
    message.includes('invalid_grant')
  ) {
    return new SapfError('TOKEN_EXPIRED', `Google authentication expired or revoked (${context}).`, {
      hint: 'Run "sapf login" to re-authenticate. Make sure your GCP OAuth consent screen Audience is set to "Production" to avoid 7-day token expiration.',
      cause: error,
    });
  }

  if (status === 404) {
    return new SapfError('DRIVE_API_ERROR', `Google Drive resource not found (${context}): ${message}`, {
      hint: 'Check that the rootFolderId exists, is not in Trash, and is accessible with your current profile/scope (note: "drive.file" only sees folders created by sapf).',
      cause: error,
    });
  }

  if (status === 403) {
    return new SapfError('DRIVE_API_ERROR', `Google Drive permission denied (${context}): ${message}`, {
      hint: 'Verify that the Google Drive API is enabled in your GCP project and that the signed-in account has write access to this folder.',
      cause: error,
    });
  }

  return new SapfError('DRIVE_API_ERROR', `Google Drive API error (${context}): ${message}`, {
    cause: error,
  });
}

async function withRetry<T>(fn: () => Promise<T>, context: string, maxAttempts: number = 5): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (!isRetryableError(error) || attempt === maxAttempts) {
        throw translateDriveError(error, context);
      }
      const baseDelayMs = Math.min(1000 * 2 ** (attempt - 1), 16_000);
      const jitterMs = Math.floor(Math.random() * 250);
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs + jitterMs));
    }
  }
  throw translateDriveError(lastError, context);
}

function toDriveItem(file: drive_v3.Schema$File): DriveItem {
  return {
    id: file.id ?? '',
    name: file.name ?? '',
    mimeType: file.mimeType ?? 'application/octet-stream',
    parents: file.parents ?? undefined,
    md5Checksum: file.md5Checksum ?? undefined,
    modifiedTime: file.modifiedTime ?? undefined,
    size: file.size ?? undefined,
    trashed: file.trashed ?? undefined,
  };
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export class GoogleDriveClient implements DriveApi {
  private readonly drive: drive_v3.Drive;

  constructor(auth: OAuth2Client) {
    this.drive = createDriveClient({ version: 'v3', auth });
  }

  async getFolder(folderId: string): Promise<DriveItem> {
    return withRetry(async () => {
      const response = await this.drive.files.get({
        fileId: folderId,
        fields: 'id,name,mimeType,parents,modifiedTime,trashed',
        supportsAllDrives: true,
      });
      return toDriveItem(response.data);
    }, `getFolder(${folderId})`);
  }

  async listChildren(folderId: string): Promise<DriveItem[]> {
    const items: DriveItem[] = [];
    let pageToken: string | undefined;
    const escapedId = escapeDriveQueryValue(folderId);

    do {
      const response = await withRetry(async () => {
        return this.drive.files.list({
          q: `'${escapedId}' in parents and trashed = false`,
          fields:
            'nextPageToken,files(id,name,mimeType,parents,md5Checksum,modifiedTime,size,trashed)',
          pageSize: 1000,
          pageToken,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
        });
      }, `listChildren(${folderId})`);

      for (const file of response.data.files ?? []) {
        if (file.id && file.name) {
          items.push(toDriveItem(file));
        }
      }
      pageToken = response.data.nextPageToken ?? undefined;
    } while (pageToken);

    return items;
  }

  async createFolder(name: string, parentId?: string): Promise<DriveItem> {
    return withRetry(async () => {
      const response = await this.drive.files.create({
        requestBody: {
          name,
          mimeType: DRIVE_FOLDER_MIME,
          ...(parentId ? { parents: [parentId] } : {}),
        },
        fields: 'id,name,mimeType,parents,modifiedTime',
        supportsAllDrives: true,
      });
      return toDriveItem(response.data);
    }, `createFolder(${name})`);
  }

  async uploadFile(input: UploadFileInput): Promise<DriveItem> {
    return withRetry(async () => {
      const response = await this.drive.files.create({
        requestBody: {
          name: input.name,
          parents: [input.parentId],
        },
        media: {
          mimeType: input.mimeType,
          body: fs.createReadStream(input.localFilePath),
        },
        fields: 'id,name,mimeType,parents,md5Checksum,modifiedTime,size',
        supportsAllDrives: true,
      });
      return toDriveItem(response.data);
    }, `uploadFile(${input.name})`);
  }

  async updateFile(input: UpdateFileInput): Promise<DriveItem> {
    return withRetry(async () => {
      const response = await this.drive.files.update({
        fileId: input.fileId,
        media: {
          mimeType: input.mimeType,
          body: fs.createReadStream(input.localFilePath),
        },
        fields: 'id,name,mimeType,parents,md5Checksum,modifiedTime,size',
        supportsAllDrives: true,
      });
      return toDriveItem(response.data);
    }, `updateFile(${input.fileId})`);
  }

  async downloadFile(fileId: string, destinationPath: string): Promise<void> {
    await fsp.mkdir(path.dirname(destinationPath), { recursive: true });
    await withRetry(async () => {
      const tmpPath = `${destinationPath}.sapf-tmp-${crypto.randomBytes(6).toString('hex')}`;
      try {
        const response = await this.drive.files.get(
          {
            fileId,
            alt: 'media',
            supportsAllDrives: true,
          },
          { responseType: 'stream' },
        );
        await pipeline(response.data, fs.createWriteStream(tmpPath));
        await fsp.rename(tmpPath, destinationPath);
      } catch (error) {
        await fsp.rm(tmpPath, { force: true }).catch(() => undefined);
        throw error;
      }
    }, `downloadFile(${fileId})`);
  }

  async trashItem(fileId: string): Promise<void> {
    await withRetry(async () => {
      await this.drive.files.update({
        fileId,
        requestBody: { trashed: true },
        supportsAllDrives: true,
      });
    }, `trashItem(${fileId})`);
  }
}
