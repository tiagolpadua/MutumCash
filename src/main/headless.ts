import { existsSync } from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { acquireAgentLock } from '@core/agent-lock';
import { runCli } from '@core/cli';
import type { HandlerContext } from '@core/context';
import { openDb, type Db } from '@core/db/client';
import { createMcpServer } from '@core/mcp/server';
import type { Mode } from './mode';

export interface HeadlessDeps {
  dbPath: string;
  migrationsPath: string;
  pendingRestoreFile?: string;
  context?: () => HandlerContext;
  stdin: Readable;
  stdout: Writable;
  stderr: (msg: string) => void;
}

/**
 * Runs MutumCash in headless `--cli` or `--mcp` mode, managing the SQLite
 * connection and agent lock lifecycle, and resolves with the process exit code.
 */
export async function runHeadless(
  mode: Exclude<Mode, { kind: 'app' }>,
  deps: HeadlessDeps,
): Promise<number> {
  if (deps.pendingRestoreFile && existsSync(deps.pendingRestoreFile)) {
    deps.stderr(
      'A restore is waiting for MutumCash to be reopened; open the app first.',
    );
    return 1;
  }

  let db: Db;
  try {
    db = openDb(deps.dbPath, deps.migrationsPath);
  } catch (err) {
    deps.stderr(err instanceof Error ? err.message : String(err));
    return 1;
  }

  const release = acquireAgentLock(deps.dbPath);
  process.once('exit', release);

  const cleanup = (): void => {
    try {
      db.$client.close();
    } catch {
      // best-effort DB close during teardown
    }
    release();
    process.off('exit', release);
  };

  if (mode.kind === 'cli') {
    try {
      return runCli(
        db,
        mode.args,
        (line) => {
          deps.stdout.write(`${line}\n`);
        },
        deps.context?.(),
      );
    } finally {
      cleanup();
    }
  }

  const server = createMcpServer(db, deps.context);
  const transport = new StdioServerTransport(deps.stdin, deps.stdout);

  try {
    await server.connect(transport);
  } catch (err) {
    cleanup();
    deps.stderr(err instanceof Error ? err.message : String(err));
    return 1;
  }

  return new Promise<number>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      deps.stdin.off('end', onInputClosed);
      deps.stdin.off('close', onInputClosed);
      void server
        .close()
        .catch(() => {})
        .finally(() => {
          cleanup();
          resolve(0);
        });
    };

    const onInputClosed = (): void => {
      setImmediate(finish);
    };

    const prevOnClose = transport.onclose;
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- MCP Transport uses callback properties, not EventTarget
    transport.onclose = () => {
      prevOnClose?.();
      finish();
    };

    deps.stdin.once('end', onInputClosed);
    deps.stdin.once('close', onInputClosed);
    if (deps.stdin.readableEnded || deps.stdin.destroyed) {
      onInputClosed();
    }
  });
}
