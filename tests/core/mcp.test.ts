import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, test } from 'vitest';
import type { HandlerContext } from '@core/context';
import type { Db } from '@core/db/client';
import { createMcpServer } from '@core/mcp/server';
import { callTool, opFromTool, toolName } from '@core/mcp/tools';
import { api, type OpName } from '@shared/api';
import { createEmptyDb, createTestDb } from '../helpers/db';

interface ConnectedMcp {
  client: Client;
  close: () => Promise<void>;
}

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  const fns = cleanups.splice(0).toReversed();
  await Promise.all(fns.map((fn) => fn()));
});

async function connectMcp(
  db: Db,
  getContext?: () => HandlerContext,
): Promise<ConnectedMcp> {
  const server = createMcpServer(db, getContext);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  const close = async (): Promise<void> => {
    await client.close();
    await server.close();
  };
  cleanups.push(close);
  return { client, close };
}

describe('MCP server', () => {
  test('lists one tool per contract operation with valid names and reversible mapping', async () => {
    const { client } = await connectMcp(createTestDb());
    const { tools } = await client.listTools();

    const opNames = Object.keys(api) as OpName[];
    expect(tools).toHaveLength(opNames.length);

    const expectedNames = opNames.map(toolName);
    expect(new Set(tools.map((t) => t.name))).toEqual(new Set(expectedNames));

    for (const tool of tools) {
      expect(tool.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.annotations?.openWorldHint).toBe(false);
    }

    for (const op of opNames) {
      expect(opFromTool(toolName(op))).toBe(op);
    }
    expect(opFromTool('foo_bar')).toBeUndefined();
    expect(opFromTool('toString')).toBeUndefined();
  });

  test('sets readOnlyHint and destructiveHint annotations from the contract', async () => {
    const { client } = await connectMcp(createTestDb());
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));

    expect(byName.get('transactions_delete')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false,
    });
    expect(byName.get('settings_update')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false,
    });
    expect(byName.get('settings_get')?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    });
    expect(byName.get('transactions_search')?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    });
    expect(byName.get('transactions_create')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    });
  });

  test('provides server instructions covering settings_get and dryRun', async () => {
    const { client } = await connectMcp(createTestDb());
    const instructions = client.getInstructions();
    expect(instructions).toBeDefined();
    expect(instructions).toContain('settings_get');
    expect(instructions).toContain('dryRun');
  });

  test('creates and lists accounts with structuredContent', async () => {
    const { client } = await connectMcp(createTestDb());

    const created = await client.callTool({
      name: 'accounts_create',
      arguments: { name: 'Nubank', type: 'checking', initialBalanceMinor: 0 },
    });
    expect(created.isError).toBeFalsy();
    const createdContent = created.structuredContent as {
      id: number;
      name: string;
    };
    expect(typeof createdContent.id).toBe('number');
    expect(createdContent.name).toBe('Nubank');
    expect(created.content).toEqual([
      { type: 'text', text: JSON.stringify(createdContent) },
    ]);

    const listed = await client.callTool({
      name: 'accounts_list',
      arguments: {},
    });
    expect(listed.isError).toBeFalsy();
    const listedContent = listed.structuredContent as {
      result: Array<{ id: number; name: string }>;
    };
    expect(listedContent.result).toHaveLength(1);
    expect(listedContent.result[0]?.name).toBe('Nubank');
  });

  test('wraps null results in structuredContent.result', async () => {
    const { client } = await connectMcp(createEmptyDb());
    const res = await client.callTool({ name: 'settings_get' });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toEqual({ result: null });
  });

  test.each([45.9, '4590'])(
    'rejects invalid amountMinor (%s) in transactions_create',
    async (badAmount) => {
      const { client } = await connectMcp(createTestDb());
      const acc = await client.callTool({
        name: 'accounts_create',
        arguments: { name: 'Nubank', type: 'checking', initialBalanceMinor: 0 },
      });
      const accountId = (acc.structuredContent as { id: number }).id;

      const res = await client.callTool({
        name: 'transactions_create',
        arguments: {
          kind: 'expense',
          description: 'Groceries',
          amountMinor: badAmount,
          date: '2026-12-09',
          paid: true,
          accountId,
        },
      });
      expect(res.isError).toBe(true);
      expect(res.structuredContent).toMatchObject({
        error: {
          code: 'VALIDATION',
          params: { field: 'amountMinor' },
        },
      });
    },
  );

  test('returns isError with NOT_FOUND for accounts_delete with nonexistent id', async () => {
    const { client } = await connectMcp(createTestDb());
    const res = await client.callTool({
      name: 'accounts_delete',
      arguments: { id: 99999 },
    });
    expect(res.isError).toBe(true);
    expect(res.structuredContent).toMatchObject({
      error: { code: 'NOT_FOUND' },
    });
    expect(res.content).toEqual([
      {
        type: 'text',
        text: expect.stringMatching(/^NOT_FOUND \(errors\.accountNotFound\): /),
      },
    ]);
  });

  test('returns unknownOperation for foo_bar and keeps serving subsequent calls', async () => {
    const { client } = await connectMcp(createTestDb());
    const unknown = await client.callTool({
      name: 'foo_bar',
      arguments: {},
    });
    expect(unknown.isError).toBe(true);
    expect(unknown.structuredContent).toMatchObject({
      error: { key: 'errors.unknownOperation' },
    });

    const listed = await client.callTool({
      name: 'accounts_list',
      arguments: {},
    });
    expect(listed.isError).toBeFalsy();
    expect(listed.structuredContent).toEqual({ result: [] });
  });

  test('unknown tool errors name the tool that was called', () => {
    const res = callTool(createTestDb(), 'foo_bar', {});
    expect(res.isError).toBe(true);
    expect(res.structuredContent).toMatchObject({
      error: {
        code: 'VALIDATION',
        key: 'errors.unknownOperation',
        params: { name: 'foo_bar' },
        message: 'Unknown operation: foo_bar',
      },
    });
    expect(res.content).toEqual([
      {
        type: 'text',
        text: 'VALIDATION (errors.unknownOperation): Unknown operation: foo_bar',
      },
    ]);

    const dotted = callTool(createTestDb(), 'accounts.list', {});
    expect(dotted.structuredContent).toMatchObject({
      error: { params: { name: 'accounts.list' } },
    });
  });

  test('rejects dotted internal operation names in callTool', () => {
    const res = callTool(createTestDb(), 'accounts.list', {});
    expect(res.isError).toBe(true);
    expect(res.structuredContent).toMatchObject({
      error: { key: 'errors.unknownOperation' },
    });
  });

  test('passes HandlerContext from getContext to backup_list', async () => {
    const backupDir = mkdtempSync(join(tmpdir(), 'mutum-mcp-backup-'));
    cleanups.push(() => rmSync(backupDir, { recursive: true, force: true }));

    const { client } = await connectMcp(createTestDb(), () => ({
      backupDir,
      isDefaultBackupDir: true,
      folder: { id: 'folder-mcp', name: 'Personal' },
      appVersion: '1.0.0',
      now: () => new Date(2026, 11, 9, 12, 0, 0),
    }));

    const res = await client.callTool({
      name: 'backup_list',
      arguments: {},
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toEqual({
      dir: join(backupDir, 'folder-mcp'),
      isDefaultDir: true,
      backups: [],
    });
  });
});
