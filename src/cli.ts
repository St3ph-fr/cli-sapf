import { createRequire } from 'node:module';
import { Command } from 'commander';
import { runInitCommand } from './commands/init.js';
import { runLoginCommand } from './commands/login.js';
import { runLogoutCommand } from './commands/logout.js';
import { runOpenCommand } from './commands/open.js';
import { runProfilesCommand } from './commands/profiles.js';
import { runPullCommand } from './commands/pull.js';
import { runPushCommand } from './commands/push.js';
import { runSetupCommand } from './commands/setup.js';
import { runStatusCommand } from './commands/status.js';
import {
  runTargetAddCommand,
  runTargetDefaultCommand,
  runTargetListCommand,
  runTargetRemoveCommand,
} from './commands/target.js';
import { runWhoamiCommand } from './commands/whoami.js';
import { formatError } from './utils/errors.js';
import { Logger } from './utils/logger.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { version?: string; description?: string };

interface GlobalOptions {
  auth?: string;
  creds?: string;
  verbose?: boolean;
  json?: boolean;
}

function parsePositiveInt(value: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new Error(`Expected a positive integer, got "${value}"`);
  }
  return parsed;
}

export function createCli(): Command {
  const program = new Command();

  program
    .name('sapf')
    .description(
      pkg.description ??
        'Sync Antigravity Project Folder — CLI inspired by clasp to sync local folders to Google Drive',
    )
    .version(pkg.version ?? '0.1.0')
    .option('-A, --auth <path>', 'Use a local token file instead of a global profile (clasp-style)')
    .option('--creds <path>', 'Explicit path to Google Cloud OAuth Desktop credentials.json')
    .option('-v, --verbose', 'Enable verbose debug logging')
    .option('--json', 'Output machine-readable JSON');

  const getGlobal = (): GlobalOptions => program.opts<GlobalOptions>();
  const makeLogger = (): Logger => {
    const opts = getGlobal();
    return new Logger({ verbose: opts.verbose, json: opts.json });
  };

  program
    .command('setup')
    .description('Configure your Google Cloud OAuth Desktop credentials.json (BYOC)')
    .option('-p, --profile <name>', 'Save credentials specifically for one profile instead of globally')
    .option('--creds <path>', 'Path to downloaded credentials.json (non-interactive)')
    .option('--no-open', 'Do not prompt to open Google Cloud Console URLs in browser')
    .action(async (cmdOpts: { profile?: string; creds?: string; open?: boolean }) => {
      const globalOpts = getGlobal();
      await runSetupCommand(
        {
          profile: cmdOpts.profile,
          creds: cmdOpts.creds ?? globalOpts.creds,
          open: cmdOpts.open,
        },
        makeLogger(),
      );
    });

  program
    .command('login')
    .description('Authenticate a Google Drive account via OAuth 2.0 loopback')
    .option('-p, --profile <name>', 'Profile name (default: "default")')
    .option(
      '-s, --scope <scope>',
      'Google Drive OAuth scope: "drive" (default, existing folders & Shared Drives) or "drive.file"',
      'drive',
    )
    .option('--no-open', 'Do not automatically open the browser')
    .action(async (cmdOpts: { profile?: string; scope?: string; open?: boolean }) => {
      const globalOpts = getGlobal();
      await runLoginCommand(
        {
          profile: cmdOpts.profile,
          scope: cmdOpts.scope,
          open: cmdOpts.open,
          authPath: globalOpts.auth,
          creds: globalOpts.creds,
        },
        makeLogger(),
      );
    });

  program
    .command('logout')
    .description('Revoke and delete stored credentials for a profile or local auth file')
    .option('-p, --profile <name>', 'Profile name (default: "default")')
    .action(async (cmdOpts: { profile?: string }) => {
      const globalOpts = getGlobal();
      await runLogoutCommand(
        {
          profile: cmdOpts.profile,
          authPath: globalOpts.auth,
          creds: globalOpts.creds,
        },
        makeLogger(),
      );
    });

  program
    .command('whoami')
    .description('Display the currently authenticated Google account for a profile')
    .option('-p, --profile <name>', 'Profile name (default: "default")')
    .action(async (cmdOpts: { profile?: string }) => {
      const globalOpts = getGlobal();
      await runWhoamiCommand(
        {
          profile: cmdOpts.profile,
          authPath: globalOpts.auth,
          creds: globalOpts.creds,
        },
        makeLogger(),
      );
    });

  program
    .command('profiles')
    .description('List all configured authentication profiles')
    .action(async () => {
      await runProfilesCommand(makeLogger());
    });

  program
    .command('init')
    .description('Initialize .sapf.json and .sapfignore in the current directory')
    .option('-t, --target <name>', 'Target name in .sapf.json')
    .option('-p, --profile <name>', 'Authentication profile to bind to this target')
    .option('-f, --folder <idOrUrl>', 'Existing Google Drive folder ID or URL')
    .option('-c, --create <folderName>', 'Create a new Google Drive folder with this name')
    .option('--parent <idOrUrl>', 'Parent Google Drive folder ID or URL when using --create')
    .option('--root-dir <path>', 'Local directory to sync (default: ".")')
    .option('--ignore-file <path>', 'Ignore rules file (default: ".sapfignore")')
    .option('--default', 'Set this target as the defaultTarget')
    .option('--no-verify', 'Skip remote Drive folder verification')
    .action(
      async (cmdOpts: {
        target?: string;
        profile?: string;
        folder?: string;
        create?: string;
        parent?: string;
        rootDir?: string;
        ignoreFile?: string;
        default?: boolean;
        verify?: boolean;
      }) => {
        const globalOpts = getGlobal();
        await runInitCommand(
          {
            target: cmdOpts.target,
            profile: cmdOpts.profile,
            folder: cmdOpts.folder,
            create: cmdOpts.create,
            parent: cmdOpts.parent,
            rootDir: cmdOpts.rootDir,
            ignoreFile: cmdOpts.ignoreFile,
            makeDefault: cmdOpts.default,
            verify: cmdOpts.verify,
            authPath: globalOpts.auth,
            creds: globalOpts.creds,
          },
          makeLogger(),
        );
      },
    );

  const targetCmd = program
    .command('target')
    .description('Manage synchronization targets in .sapf.json');

  targetCmd
    .command('list')
    .description('List all configured targets in .sapf.json')
    .action(async () => {
      await runTargetListCommand({}, makeLogger());
    });

  targetCmd
    .command('add <name>')
    .description('Add or update a target in .sapf.json')
    .option('-p, --profile <name>', 'Authentication profile for this target')
    .option('-f, --folder <idOrUrl>', 'Existing Google Drive folder ID or URL')
    .option('-c, --create <folderName>', 'Create a new Google Drive folder with this name')
    .option('--parent <idOrUrl>', 'Parent Google Drive folder ID or URL when using --create')
    .option('--root-dir <path>', 'Local directory to sync (default: ".")')
    .option('--ignore-file <path>', 'Ignore rules file (default: ".sapfignore")')
    .option('--default', 'Set this target as the defaultTarget')
    .option('--no-verify', 'Skip remote Drive folder verification')
    .action(
      async (
        name: string,
        cmdOpts: {
          profile?: string;
          folder?: string;
          create?: string;
          parent?: string;
          rootDir?: string;
          ignoreFile?: string;
          default?: boolean;
          verify?: boolean;
        },
      ) => {
        const globalOpts = getGlobal();
        await runTargetAddCommand(
          name,
          {
            profile: cmdOpts.profile,
            folder: cmdOpts.folder,
            create: cmdOpts.create,
            parent: cmdOpts.parent,
            rootDir: cmdOpts.rootDir,
            ignoreFile: cmdOpts.ignoreFile,
            makeDefault: cmdOpts.default,
            verify: cmdOpts.verify,
            authPath: globalOpts.auth,
            creds: globalOpts.creds,
          },
          makeLogger(),
        );
      },
    );

  targetCmd
    .command('remove <name>')
    .description('Remove a target from .sapf.json')
    .action(async (name: string) => {
      await runTargetRemoveCommand(name, {}, makeLogger());
    });

  targetCmd
    .command('default <name>')
    .description('Set the default target in .sapf.json')
    .action(async (name: string) => {
      await runTargetDefaultCommand(name, {}, makeLogger());
    });

  program
    .command('status')
    .description('Show diff between local directory and Google Drive target(s)')
    .option('-t, --target <name>', 'Target to inspect (defaults to defaultTarget)')
    .option('--all', 'Inspect all targets defined in .sapf.json')
    .option('--concurrency <n>', 'Max parallel Drive API requests', parsePositiveInt, 5)
    .action(async (cmdOpts: { target?: string; all?: boolean; concurrency?: number }) => {
      const globalOpts = getGlobal();
      await runStatusCommand(
        {
          target: cmdOpts.target,
          all: cmdOpts.all,
          concurrency: cmdOpts.concurrency,
          authPath: globalOpts.auth,
          creds: globalOpts.creds,
        },
        makeLogger(),
      );
    });

  program
    .command('push')
    .description('Synchronize local files to Google Drive (local -> Drive)')
    .option('-t, --target <name>', 'Target to push (defaults to defaultTarget)')
    .option('--all', 'Push to all targets defined in .sapf.json')
    .option('--dry-run', 'Preview planned changes without modifying Google Drive')
    .option('--delete', 'Move remote files/folders absent locally to Google Drive Trash')
    .option('--force', 'Re-upload files even when MD5 checksums match')
    .option('--concurrency <n>', 'Max parallel uploads/API calls', parsePositiveInt, 4)
    .action(
      async (cmdOpts: {
        target?: string;
        all?: boolean;
        dryRun?: boolean;
        delete?: boolean;
        force?: boolean;
        concurrency?: number;
      }) => {
        const globalOpts = getGlobal();
        await runPushCommand(
          {
            target: cmdOpts.target,
            all: cmdOpts.all,
            dryRun: cmdOpts.dryRun,
            delete: cmdOpts.delete,
            force: cmdOpts.force,
            concurrency: cmdOpts.concurrency,
            authPath: globalOpts.auth,
            creds: globalOpts.creds,
          },
          makeLogger(),
        );
      },
    );

  program
    .command('pull')
    .description('Synchronize Google Drive files to local directory (Drive -> local)')
    .option('-t, --target <name>', 'Target to pull (defaults to defaultTarget)')
    .option('--all', 'Pull from all targets defined in .sapf.json')
    .option('--dry-run', 'Preview planned local changes without downloading or deleting files')
    .option(
      '--delete',
      'Delete local files and empty folders absent from Drive (ignored files are preserved)',
    )
    .option('--force', 'Re-download files even when MD5 checksums match')
    .option('--concurrency <n>', 'Max parallel downloads/API calls', parsePositiveInt, 4)
    .action(
      async (cmdOpts: {
        target?: string;
        all?: boolean;
        dryRun?: boolean;
        delete?: boolean;
        force?: boolean;
        concurrency?: number;
      }) => {
        const globalOpts = getGlobal();
        await runPullCommand(
          {
            target: cmdOpts.target,
            all: cmdOpts.all,
            dryRun: cmdOpts.dryRun,
            delete: cmdOpts.delete,
            force: cmdOpts.force,
            concurrency: cmdOpts.concurrency,
            authPath: globalOpts.auth,
            creds: globalOpts.creds,
          },
          makeLogger(),
        );
      },
    );

  program
    .command('open')
    .description('Open the target Google Drive folder in your browser')
    .option('-t, --target <name>', 'Target to open (defaults to defaultTarget)')
    .option('--no-open', 'Print the Drive URL without launching a browser')
    .action(async (cmdOpts: { target?: string; open?: boolean }) => {
      await runOpenCommand(
        {
          target: cmdOpts.target,
          open: cmdOpts.open,
        },
        makeLogger(),
      );
    });

  return program;
}

export async function runCli(argv: string[] = process.argv): Promise<void> {
  const program = createCli();
  try {
    await program.parseAsync(argv);
  } catch (error) {
    if (error instanceof Error && error.name === 'ExitPromptError') {
      process.exitCode = 130;
      return;
    }
    const opts = program.opts<GlobalOptions>();
    const logger = new Logger({ verbose: opts.verbose, json: opts.json });
    const formatted = formatError(error);
    logger.error(formatted.message, formatted.hint);
    if (opts.verbose && error instanceof Error && error.stack) {
      console.error(error.stack);
    }
    process.exitCode = 1;
  }
}
