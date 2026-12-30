import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { DEFAULT_PROFILE, validateProfileName } from '../auth/paths.js';
import { SapfError } from '../utils/errors.js';

export const SAPF_CONFIG_FILENAME = '.sapf.json';
export const SAPF_IGNORE_FILENAME = '.sapfignore';

const TARGET_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export function validateTargetName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || !TARGET_NAME_PATTERN.test(trimmed)) {
    throw new SapfError('VALIDATION_ERROR', `Invalid target name "${name}".`, {
      hint: 'Use 1–64 characters: letters, digits, ".", "_" or "-" (starting with a letter or digit).',
    });
  }
  return trimmed;
}

export const targetConfigSchema = z.object({
  profile: z.string().min(1).default(DEFAULT_PROFILE),
  rootFolderId: z.string().min(1),
  rootDir: z.string().min(1).default('.'),
  ignoreFile: z.string().min(1).default(SAPF_IGNORE_FILENAME),
  authPath: z.string().min(1).optional(),
});

export type TargetConfig = z.infer<typeof targetConfigSchema>;

export const projectConfigSchema = z
  .object({
    version: z.literal(1).default(1),
    defaultTarget: z.string().min(1),
    targets: z.record(z.string().min(1), targetConfigSchema),
  })
  .superRefine((data, ctx) => {
    const names = Object.keys(data.targets);
    if (names.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targets'],
        message: 'At least one target must be defined.',
      });
    }
    if (!data.targets[data.defaultTarget]) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['defaultTarget'],
        message: `defaultTarget "${data.defaultTarget}" does not exist in targets.`,
      });
    }
  });

export type ProjectConfig = z.infer<typeof projectConfigSchema>;

export interface ResolvedTarget {
  name: string;
  config: TargetConfig;
  isDefault: boolean;
}

export function getProjectConfigPath(cwd: string): string {
  return path.join(cwd, SAPF_CONFIG_FILENAME);
}

export async function projectConfigExists(cwd: string): Promise<boolean> {
  try {
    await fs.access(getProjectConfigPath(cwd));
    return true;
  } catch {
    return false;
  }
}

export async function readProjectConfig(cwd: string): Promise<ProjectConfig> {
  const configPath = getProjectConfigPath(cwd);
  let raw: string;
  try {
    raw = await fs.readFile(configPath, 'utf8');
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      throw new SapfError('CONFIG_NOT_FOUND', `No ${SAPF_CONFIG_FILENAME} found in ${cwd}.`, {
        hint: 'Run "sapf init" to initialize this folder for Google Drive synchronization.',
      });
    }
    throw new SapfError('FILESYSTEM_ERROR', `Failed to read ${configPath}`, { cause: error });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new SapfError('CONFIG_INVALID', `Invalid JSON in ${configPath}.`, { cause: error });
  }

  const result = projectConfigSchema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new SapfError('CONFIG_INVALID', `Invalid ${SAPF_CONFIG_FILENAME}: ${details}`);
  }

  return result.data;
}

export async function writeProjectConfig(cwd: string, config: ProjectConfig): Promise<string> {
  const validated = projectConfigSchema.parse(config);
  const configPath = getProjectConfigPath(cwd);
  await fs.writeFile(configPath, JSON.stringify(validated, null, 2) + '\n', 'utf8');
  return configPath;
}

export function resolveTargets(
  config: ProjectConfig,
  options: { target?: string; all?: boolean } = {},
): ResolvedTarget[] {
  if (options.all && options.target) {
    throw new SapfError('VALIDATION_ERROR', 'Cannot combine --all and --target options.');
  }

  if (options.all) {
    return Object.entries(config.targets)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, targetConfig]) => ({
        name,
        config: targetConfig,
        isDefault: name === config.defaultTarget,
      }));
  }

  const targetName = options.target ?? config.defaultTarget;
  const found = config.targets[targetName];
  if (!found) {
    const available = Object.keys(config.targets).join(', ');
    throw new SapfError('TARGET_NOT_FOUND', `Target "${targetName}" not found in ${SAPF_CONFIG_FILENAME}.`, {
      hint: `Available targets: ${available}`,
    });
  }

  return [
    {
      name: targetName,
      config: found,
      isDefault: targetName === config.defaultTarget,
    },
  ];
}

export function upsertTarget(
  existing: ProjectConfig | null,
  name: string,
  target: Partial<TargetConfig> & { rootFolderId: string },
  makeDefault?: boolean,
): ProjectConfig {
  const safeName = validateTargetName(name);
  const normalizedTarget: TargetConfig = targetConfigSchema.parse({
    profile: validateProfileName(target.profile ?? DEFAULT_PROFILE),
    rootFolderId: target.rootFolderId,
    rootDir: target.rootDir ?? '.',
    ignoreFile: target.ignoreFile ?? SAPF_IGNORE_FILENAME,
    ...(target.authPath ? { authPath: target.authPath } : {}),
  });

  if (!existing) {
    return {
      version: 1,
      defaultTarget: safeName,
      targets: { [safeName]: normalizedTarget },
    };
  }

  return {
    version: 1,
    defaultTarget: makeDefault ? safeName : existing.defaultTarget,
    targets: {
      ...existing.targets,
      [safeName]: normalizedTarget,
    },
  };
}

export function removeTargetFromConfig(config: ProjectConfig, name: string): ProjectConfig {
  if (!config.targets[name]) {
    throw new SapfError('TARGET_NOT_FOUND', `Target "${name}" does not exist.`);
  }
  const remainingEntries = Object.entries(config.targets).filter(([k]) => k !== name);
  if (remainingEntries.length === 0) {
    throw new SapfError(
      'VALIDATION_ERROR',
      'Cannot remove the last remaining target from .sapf.json.',
      { hint: 'Add another target first or delete .sapf.json to de-initialize this directory.' },
    );
  }
  const nextTargets = Object.fromEntries(remainingEntries);
  const nextDefault =
    config.defaultTarget === name ? remainingEntries[0]![0] : config.defaultTarget;

  return {
    version: 1,
    defaultTarget: nextDefault,
    targets: nextTargets,
  };
}
