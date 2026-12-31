import { confirm, input } from '@inquirer/prompts';
import open from 'open';
import pc from 'picocolors';
import { saveCredentialsFromFile } from '../auth/credentials.js';
import { validateProfileName } from '../auth/paths.js';
import type { Logger } from '../utils/logger.js';

export const GCP_DRIVE_API_URL =
  'https://console.cloud.google.com/apis/library/drive.googleapis.com';
export const GCP_OAUTH_CLIENTS_URL = 'https://console.cloud.google.com/auth/clients';
export const GCP_OAUTH_AUDIENCE_URL = 'https://console.cloud.google.com/auth/audience';

export interface SetupCommandOptions {
  profile?: string;
  creds?: string;
  open?: boolean;
}

function stripSurroundingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export async function runSetupCommand(
  options: SetupCommandOptions,
  logger: Logger,
): Promise<void> {
  const profile = options.profile ? validateProfileName(options.profile) : undefined;

  let credsPath = options.creds ? stripSurroundingQuotes(options.creds) : undefined;

  if (!credsPath) {
    logger.info(pc.bold('\nsapf — Google Cloud OAuth 2.0 (BYOC) Setup\n'));
    logger.info('Follow these steps in Google Cloud Console:');
    logger.info(`  1. Select or create a GCP project: ${pc.cyan('https://console.cloud.google.com/')}`);
    logger.info(`  2. Enable the Google Drive API: ${pc.cyan(GCP_DRIVE_API_URL)}`);
    logger.info(
      `  3. Set Google Auth Platform Audience to ${pc.bold('Production')} (avoids 7-day refresh token expiry): ${pc.cyan(GCP_OAUTH_AUDIENCE_URL)}`,
    );
    logger.info(
      `  4. Create an OAuth Client ID of type ${pc.bold('Desktop app')} and download its JSON: ${pc.cyan(GCP_OAUTH_CLIENTS_URL)}`,
    );
    logger.info(
      `  5. Add your Google account as a ${pc.bold('developer / test user')} under Audience: ${pc.cyan(GCP_OAUTH_AUDIENCE_URL)}\n`,
    );

    if (options.open !== false && process.stdin.isTTY) {
      const shouldOpen = await confirm({
        message: 'Open these Google Cloud Console pages in your browser now?',
        default: true,
      });
      if (shouldOpen) {
        await Promise.allSettled([open(GCP_DRIVE_API_URL), open(GCP_OAUTH_CLIENTS_URL)]);
      }
    }

    const enteredPath = await input({
      message: 'Path to downloaded credentials.json:',
      validate: (val) => (stripSurroundingQuotes(val).length > 0 ? true : 'Please enter a file path.'),
    });
    credsPath = stripSurroundingQuotes(enteredPath);
  }

  const { destinationPath, credentials } = await saveCredentialsFromFile(credsPath, { profile });

  if (logger.jsonMode) {
    logger.json({
      saved: true,
      scopeLevel: profile ? 'profile' : 'global',
      profile: profile ?? null,
      destinationPath,
      clientId: credentials.client_id,
      projectId: credentials.project_id ?? null,
    });
    return;
  }

  logger.success(
    `Saved ${profile ? `profile "${profile}"` : 'global'} OAuth credentials to ${pc.cyan(destinationPath)}`,
  );
  logger.info(`  Client ID: ${pc.dim(credentials.client_id)}`);
  if (credentials.project_id) {
    logger.info(`  GCP Project: ${pc.dim(credentials.project_id)}`);
  }

  const loginCmd = profile ? `sapf login --profile ${profile}` : 'sapf login';
  logger.info(`\nNext step: run ${pc.bold(loginCmd)}`);
}
