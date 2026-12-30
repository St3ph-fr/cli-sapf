import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { lookup as lookupMime } from 'mime-types';
import { type IgnoreEngine } from '../config/ignore.js';
import { SapfError } from '../utils/errors.js';

export interface LocalFileEntry {
  relativePath: string;
  absolutePath: string;
  name: string;
  size: number;
  md5: string;
  mimeType: string;
}

export interface LocalTree {
  rootDir: string;
  folders: string[];
  files: Map<string, LocalFileEntry>;
  warnings: string[];
}

export async function computeFileMd5(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash('md5');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export function toNormalizedPosixPath(segments: string[]): string {
  return segments.map((s) => s.normalize('NFC')).join('/');
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]!);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

export async function scanLocalTree(options: {
  rootDir: string;
  ignoreEngine: IgnoreEngine;
  hashConcurrency?: number;
}): Promise<LocalTree> {
  const resolvedRoot = path.resolve(options.rootDir);

  let stat: fs.Stats;
  try {
    stat = await fsp.stat(resolvedRoot);
  } catch (error) {
    throw new SapfError('FILESYSTEM_ERROR', `Local rootDir does not exist: ${resolvedRoot}`, {
      cause: error,
    });
  }
  if (!stat.isDirectory()) {
    throw new SapfError('FILESYSTEM_ERROR', `Local rootDir is not a directory: ${resolvedRoot}`);
  }

  const folders: string[] = [];
  const pendingFiles: Array<{
    relativePath: string;
    absolutePath: string;
    name: string;
  }> = [];
  const warnings: string[] = [];

  async function walk(currentAbsDir: string, relativeSegments: string[]): Promise<void> {
    const entries = await fsp.readdir(currentAbsDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const nextSegments = [...relativeSegments, entry.name];
      const relPosix = toNormalizedPosixPath(nextSegments);
      const absPath = path.join(currentAbsDir, entry.name);

      if (entry.isSymbolicLink()) {
        if (!options.ignoreEngine.isIgnored(relPosix, false)) {
          warnings.push(`Skipping symbolic link "${relPosix}" (symlinks are not synced to Drive).`);
        }
        continue;
      }

      if (entry.isDirectory()) {
        if (options.ignoreEngine.isIgnored(relPosix, true)) {
          continue;
        }
        folders.push(relPosix);
        await walk(absPath, nextSegments);
        continue;
      }

      if (entry.isFile()) {
        if (options.ignoreEngine.isIgnored(relPosix, false)) {
          continue;
        }
        pendingFiles.push({
          relativePath: relPosix,
          absolutePath: absPath,
          name: entry.name.normalize('NFC'),
        });
      }
    }
  }

  await walk(resolvedRoot, []);

  const concurrency = Math.max(1, options.hashConcurrency ?? 8);
  const hashedEntries = await runPool(pendingFiles, concurrency, async (item) => {
    const [fileStat, md5] = await Promise.all([
      fsp.stat(item.absolutePath),
      computeFileMd5(item.absolutePath),
    ]);
    const detectedMime = lookupMime(item.name);
    return {
      relativePath: item.relativePath,
      absolutePath: item.absolutePath,
      name: item.name,
      size: fileStat.size,
      md5,
      mimeType: typeof detectedMime === 'string' ? detectedMime : 'application/octet-stream',
    } satisfies LocalFileEntry;
  });

  const files = new Map<string, LocalFileEntry>();
  for (const entry of hashedEntries) {
    files.set(entry.relativePath, entry);
  }

  return {
    rootDir: resolvedRoot,
    folders,
    files,
    warnings,
  };
}
