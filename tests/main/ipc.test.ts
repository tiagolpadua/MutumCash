import { expect, test } from 'vitest';
import { api } from '@shared/api';
import { registerIpc } from '../../src/main/ipc';
import { createTestDb } from '../helpers/db';

test('registra um handler por operação e delega ao invoke', async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  registerIpc(
    { handle: (ch, fn) => void handlers.set(ch, fn as never) },
    createTestDb(),
  );
  expect([...handlers.keys()].sort()).toEqual(
    Object.keys(api)
      .map((k) => `api:${k}`)
      .sort(),
  );
  expect(await handlers.get('api:categories.list')!({}, {})).toMatchObject({
    ok: true,
  });
});
