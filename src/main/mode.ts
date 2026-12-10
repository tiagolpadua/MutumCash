export type Mode =
  | { kind: 'app' }
  | { kind: 'mcp'; db?: string }
  | { kind: 'cli'; db?: string; args: string[] };

/**
 * Parses process argv to determine whether MutumCash should launch in GUI app
 * mode, headless MCP stdio server mode (`--mcp`), or headless CLI mode (`--cli`).
 */
export function parseMode(argv: readonly string[]): Mode {
  let kind: 'app' | 'mcp' | 'cli' = 'app';
  let cliIndex = -1;
  let db: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--db' && i + 1 < argv.length) {
      db = argv[i + 1];
      i++;
      continue;
    }
    if (kind === 'app' && arg === '--mcp') {
      kind = 'mcp';
    } else if (kind === 'app' && arg === '--cli') {
      kind = 'cli';
      cliIndex = i;
    }
  }

  if (kind === 'app') {
    return { kind: 'app' };
  }

  if (kind === 'mcp') {
    return db !== undefined ? { kind: 'mcp', db } : { kind: 'mcp' };
  }

  const args: string[] = [];
  for (let i = cliIndex + 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--db' && i + 1 < argv.length) {
      i++;
      continue;
    }
    args.push(arg);
  }

  return db !== undefined ? { kind: 'cli', db, args } : { kind: 'cli', args };
}
