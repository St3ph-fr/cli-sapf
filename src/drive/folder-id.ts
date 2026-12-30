import { SapfError } from '../utils/errors.js';

const FOLDER_ID_PATTERN = /^[a-zA-Z0-9_-]{10,128}$/;

export function extractDriveFolderId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new SapfError('FOLDER_ID_INVALID', 'Drive folder ID or URL cannot be empty.');
  }

  // Raw Drive ID
  if (FOLDER_ID_PATTERN.test(trimmed)) {
    return trimmed;
  }

  // Try parsing as Google Drive URL
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new SapfError('FOLDER_ID_INVALID', `Invalid Google Drive folder ID or URL: "${input}"`, {
      hint: 'Pass either a Drive folder ID (e.g. 1AbCdEfGhIjKlMnOpQrStUvWxYz) or a Google Drive folder URL.',
    });
  }

  // Pattern 1: /drive/folders/<ID> or /drive/u/0/folders/<ID>
  const foldersMatch = url.pathname.match(/\/folders\/([a-zA-Z0-9_-]{10,128})/);
  if (foldersMatch?.[1]) {
    return foldersMatch[1];
  }

  // Pattern 2: /open?id=<ID> or ?id=<ID>
  const idParam = url.searchParams.get('id');
  if (idParam && FOLDER_ID_PATTERN.test(idParam)) {
    return idParam;
  }

  throw new SapfError(
    'FOLDER_ID_INVALID',
    `Could not extract a Google Drive folder ID from "${input}".`,
    {
      hint: 'Expected a URL like https://drive.google.com/drive/folders/<FOLDER_ID> or a raw folder ID.',
    },
  );
}

export function buildDriveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}
