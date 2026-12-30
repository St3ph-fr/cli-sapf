import { describe, expect, it } from 'vitest';
import { DRIVE_FOLDER_MIME } from '../../src/drive/types.js';
import type { RemoteTree } from '../../src/drive/remote-scanner.js';
import { computeSyncPlan } from '../../src/sync/diff-engine.js';
import type { LocalTree } from '../../src/sync/local-scanner.js';

function makeLocalTree(
  folders: string[],
  files: Array<{ path: string; md5: string; size?: number }>,
): LocalTree {
  return {
    rootDir: '/tmp/project',
    folders,
    files: new Map(
      files.map((f) => [
        f.path,
        {
          relativePath: f.path,
          absolutePath: `/tmp/project/${f.path}`,
          name: f.path.split('/').pop()!,
          size: f.size ?? 10,
          md5: f.md5,
          mimeType: 'text/plain',
        },
      ]),
    ),
    warnings: [],
  };
}

function makeRemoteTree(
  folders: Array<{ path: string; id: string }>,
  files: Array<{
    path: string;
    id: string;
    md5?: string;
    mimeType?: string;
    isGoogleNative?: boolean;
  }>,
): RemoteTree {
  return {
    rootFolder: {
      id: 'root-id',
      name: 'Root',
      mimeType: DRIVE_FOLDER_MIME,
    },
    folders: new Map(
      folders.map((f) => [
        f.path,
        {
          id: f.id,
          name: f.path.split('/').pop()!,
          relativePath: f.path,
          duplicates: [],
        },
      ]),
    ),
    files: new Map(
      files.map((f) => [
        f.path,
        {
          id: f.id,
          name: f.path.split('/').pop()!,
          relativePath: f.path,
          mimeType: f.mimeType ?? 'text/plain',
          md5Checksum: f.md5,
          isGoogleNative: Boolean(f.isGoogleNative),
          duplicates: [],
        },
      ]),
    ),
    warnings: [],
  };
}

describe('computeSyncPlan', () => {
  it('detects new folders, new files, modified files, and unchanged files by MD5', () => {
    const local = makeLocalTree(
      ['a', 'a/b'],
      [
        { path: 'same.txt', md5: 'aaaa' },
        { path: 'changed.txt', md5: 'bbbb' },
        { path: 'a/b/new.txt', md5: 'cccc' },
      ],
    );
    const remote = makeRemoteTree(
      [],
      [
        { path: 'same.txt', id: 'f1', md5: 'AAAA' },
        { path: 'changed.txt', id: 'f2', md5: 'old-hash' },
      ],
    );

    const plan = computeSyncPlan(local, remote);
    expect(plan.createFolders.map((f) => f.relativePath)).toEqual(['a', 'a/b']);
    expect(plan.createFiles.map((f) => f.relativePath)).toEqual(['a/b/new.txt']);
    expect(plan.updateFiles.map((f) => ({ path: f.relativePath, reason: f.reason }))).toEqual([
      { path: 'changed.txt', reason: 'md5_changed' },
    ]);
    expect(plan.unchangedFiles.map((f) => f.relativePath)).toEqual(['same.txt']);
  });

  it('re-uploads unchanged files when force=true', () => {
    const local = makeLocalTree([], [{ path: 'same.txt', md5: 'aaaa' }]);
    const remote = makeRemoteTree([], [{ path: 'same.txt', id: 'f1', md5: 'aaaa' }]);

    const plan = computeSyncPlan(local, remote, { force: true });
    expect(plan.unchangedFiles).toHaveLength(0);
    expect(plan.updateFiles).toHaveLength(1);
    expect(plan.updateFiles[0]?.reason).toBe('force');
  });

  it('protects Google Docs/Sheets/Slides from overwrite and from --delete (including parent folders)', () => {
    const local = makeLocalTree(
      [],
      [{ path: 'Roadmap', md5: 'local-md5' }],
    );
    const remote = makeRemoteTree(
      [
        { path: 'legacy', id: 'dir-legacy' },
        { path: 'legacy/sub', id: 'dir-legacy-sub' },
        { path: 'empty-old', id: 'dir-empty-old' },
      ],
      [
        {
          path: 'Roadmap',
          id: 'doc-1',
          mimeType: 'application/vnd.google-apps.document',
          isGoogleNative: true,
        },
        {
          path: 'legacy/sub/Notes',
          id: 'doc-2',
          mimeType: 'application/vnd.google-apps.document',
          isGoogleNative: true,
        },
        { path: 'legacy/sub/obsolete.txt', id: 'f-obs', md5: '111' },
        { path: 'empty-old/gone.txt', id: 'f-gone', md5: '222' },
      ],
    );

    const plan = computeSyncPlan(local, remote, { deleteOrphans: true });

    // Local file conflicting with native Google Doc is skipped
    expect(plan.updateFiles).toHaveLength(0);
    expect(plan.createFiles).toHaveLength(0);
    expect(plan.skippedGoogleNative).toEqual([
      {
        relativePath: 'Roadmap',
        fileId: 'doc-1',
        mimeType: 'application/vnd.google-apps.document',
        reason: 'conflict_with_local',
      },
      {
        relativePath: 'legacy/sub/Notes',
        fileId: 'doc-2',
        mimeType: 'application/vnd.google-apps.document',
        reason: 'protected_from_delete',
      },
    ]);

    // Regular orphan files are trashed, native doc is NOT
    expect(plan.trashFiles.map((f) => f.relativePath)).toEqual([
      'empty-old/gone.txt',
      'legacy/sub/obsolete.txt',
    ]);

    // Folders protecting the native doc ('legacy' and 'legacy/sub') are NOT trashed; 'empty-old' IS trashed
    expect(plan.trashFolders.map((f) => f.relativePath)).toEqual(['empty-old']);
  });

  it('sorts trashFolders deepest-first when deleteOrphans=true', () => {
    const local = makeLocalTree([], []);
    const remote = makeRemoteTree(
      [
        { path: 'old', id: 'd1' },
        { path: 'old/nested', id: 'd2' },
        { path: 'old/nested/deep', id: 'd3' },
      ],
      [],
    );

    const plan = computeSyncPlan(local, remote, { deleteOrphans: true });
    expect(plan.trashFolders.map((f) => f.relativePath)).toEqual([
      'old/nested/deep',
      'old/nested',
      'old',
    ]);
  });
});
