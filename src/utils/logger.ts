import pc from 'picocolors';

export interface LoggerOptions {
  verbose?: boolean;
  json?: boolean;
}

export class Logger {
  public readonly verboseEnabled: boolean;
  public readonly jsonMode: boolean;

  constructor(options: LoggerOptions = {}) {
    this.verboseEnabled = Boolean(options.verbose);
    this.jsonMode = Boolean(options.json);
  }

  info(message: string): void {
    if (this.jsonMode) return;
    console.log(message);
  }

  success(message: string): void {
    if (this.jsonMode) return;
    console.log(`${pc.green('✔')} ${message}`);
  }

  warn(message: string): void {
    if (this.jsonMode) return;
    console.warn(`${pc.yellow('⚠')} ${pc.yellow(message)}`);
  }

  error(message: string, hint?: string): void {
    if (this.jsonMode) {
      console.error(JSON.stringify({ error: message, ...(hint ? { hint } : {}) }, null, 2));
      return;
    }
    console.error(`${pc.red('✖')} ${pc.red(message)}`);
    if (hint) {
      console.error(`  ${pc.dim(hint)}`);
    }
  }

  debug(message: string): void {
    if (this.jsonMode || !this.verboseEnabled) return;
    console.log(pc.dim(`[debug] ${message}`));
  }

  json(payload: unknown): void {
    console.log(JSON.stringify(payload, null, 2));
  }
}
