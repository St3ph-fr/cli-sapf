import fs from 'node:fs/promises';
import path from 'node:path';
import ignore, { type Ignore } from 'ignore';

/**
 * Security & metadata rules always ignored by sapf so credentials,
 * git internals, and sapf config files are never uploaded to Drive.
 */
export const BUILTIN_IGNORE_PATTERNS = [
  '.git/',
  '.sapf.json',
  '.sapfignore',
  '.sapfignore.*',
  '.sapfrc.json',
  '.DS_Store',
  'Thumbs.db',
];

export const DEFAULT_SAPFIGNORE_TEMPLATE = `# sapf ignore rules (uses standard .gitignore syntax)
# Note: .git/, .sapf.json, .sapfignore*, and .sapfrc.json are always ignored automatically.

node_modules/
.env
.env.*
dist/
build/
coverage/
*.log
`;

export class IgnoreEngine {
  private readonly builtinMatcher: Ignore;
  private readonly userMatcher: Ignore;

  constructor(userRules: string = '') {
    this.builtinMatcher = ignore().add(BUILTIN_IGNORE_PATTERNS);
    this.userMatcher = ignore().add(userRules);
  }

  /**
   * Tests whether a POSIX relative path (e.g. "src/index.ts" or "docs") is ignored.
   */
  isIgnored(relativePosixPath: string, isDirectory: boolean = false): boolean {
    const cleaned = relativePosixPath.replace(/^\/+/, '').replace(/\/+$/, '');
    if (!cleaned || cleaned === '.') return false;

    const candidate = isDirectory ? `${cleaned}/` : cleaned;
    if (this.builtinMatcher.ignores(candidate)) {
      return true;
    }
    return this.userMatcher.ignores(candidate);
  }
}

export async function loadIgnoreEngine(options: {
  projectRoot: string;
  ignoreFile: string;
}): Promise<{ engine: IgnoreEngine; loadedFrom: string | null }> {
  const candidatePath = path.isAbsolute(options.ignoreFile)
    ? options.ignoreFile
    : path.join(options.projectRoot, options.ignoreFile);

  try {
    const content = await fs.readFile(candidatePath, 'utf8');
    return {
      engine: new IgnoreEngine(content),
      loadedFrom: candidatePath,
    };
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      return {
        engine: new IgnoreEngine(''),
        loadedFrom: null,
      };
    }
    throw error;
  }
}

export async function ensureDefaultIgnoreFile(
  projectRoot: string,
  ignoreFile: string,
): Promise<{ path: string; created: boolean }> {
  const targetPath = path.isAbsolute(ignoreFile)
    ? ignoreFile
    : path.join(projectRoot, ignoreFile);
  try {
    await fs.access(targetPath);
    return { path: targetPath, created: false };
  } catch {
    await fs.writeFile(targetPath, DEFAULT_SAPFIGNORE_TEMPLATE, 'utf8');
    return { path: targetPath, created: true };
  }
}
