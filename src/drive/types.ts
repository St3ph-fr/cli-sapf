export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
export const GOOGLE_APPS_MIME_PREFIX = 'application/vnd.google-apps.';

export interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  md5Checksum?: string;
  modifiedTime?: string;
  size?: string;
  trashed?: boolean;
}

export interface UploadFileInput {
  name: string;
  parentId: string;
  localFilePath: string;
  mimeType: string;
}

export interface UpdateFileInput {
  fileId: string;
  localFilePath: string;
  mimeType: string;
}

export interface DriveApi {
  getFolder(folderId: string): Promise<DriveItem>;
  listChildren(folderId: string): Promise<DriveItem[]>;
  createFolder(name: string, parentId?: string): Promise<DriveItem>;
  uploadFile(input: UploadFileInput): Promise<DriveItem>;
  updateFile(input: UpdateFileInput): Promise<DriveItem>;
  downloadFile(fileId: string, destinationPath: string): Promise<void>;
  trashItem(fileId: string): Promise<void>;
}
