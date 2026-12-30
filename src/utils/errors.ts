export type SapfErrorCode =
  | 'CREDENTIALS_NOT_FOUND'
  | 'CREDENTIALS_INVALID'
  | 'TOKEN_NOT_FOUND'
  | 'TOKEN_EXPIRED'
  | 'OAUTH_FAILED'
  | 'CONFIG_NOT_FOUND'
  | 'CONFIG_INVALID'
  | 'TARGET_NOT_FOUND'
  | 'FOLDER_ID_INVALID'
  | 'DRIVE_API_ERROR'
  | 'FILESYSTEM_ERROR'
  | 'VALIDATION_ERROR';

export class SapfError extends Error {
  public readonly code: SapfErrorCode;
  public readonly hint?: string;

  constructor(code: SapfErrorCode, message: string, options?: { hint?: string; cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'SapfError';
    this.code = code;
    this.hint = options?.hint;
  }
}

export function isSapfError(error: unknown): error is SapfError {
  return error instanceof SapfError;
}

export function formatError(error: unknown): { message: string; hint?: string; code?: string } {
  if (isSapfError(error)) {
    return {
      code: error.code,
      message: error.message,
      hint: error.hint,
    };
  }
  if (error instanceof Error) {
    return { message: error.message };
  }
  return { message: String(error) };
}
