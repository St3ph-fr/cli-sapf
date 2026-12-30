import { describe, expect, it } from 'vitest';
import { buildDriveFolderUrl, extractDriveFolderId } from '../../src/drive/folder-id.js';
import { SapfError } from '../../src/utils/errors.js';

describe('extractDriveFolderId', () => {
  it('accepts raw Drive folder IDs', () => {
    expect(extractDriveFolderId('1AbCdEfGhIjKlMnOpQrStUvWxYz')).toBe(
      '1AbCdEfGhIjKlMnOpQrStUvWxYz',
    );
  });

  it('extracts IDs from standard Google Drive folder URLs', () => {
    expect(
      extractDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr?usp=sharing'),
    ).toBe('1AbCdEfGhIjKlMnOpQr');

    expect(
      extractDriveFolderId('https://drive.google.com/drive/u/2/folders/1AbCdEfGhIjKlMnOpQr/'),
    ).toBe('1AbCdEfGhIjKlMnOpQr');

    expect(
      extractDriveFolderId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQr'),
    ).toBe('1AbCdEfGhIjKlMnOpQr');
  });

  it('rejects empty or invalid inputs', () => {
    expect(() => extractDriveFolderId('')).toThrow(SapfError);
    expect(() => extractDriveFolderId('short')).toThrow(SapfError);
    expect(() => extractDriveFolderId('https://example.com/no-folder')).toThrow(SapfError);
  });

  it('builds canonical Google Drive folder URL', () => {
    expect(buildDriveFolderUrl('1AbCdEfGhIjKlMnOpQr')).toBe(
      'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr',
    );
  });
});
