import { api, type OpInput, type OpName, type OpOutput } from '@shared/api';
import { AppError, type Result } from '@shared/errors';
import type { Db } from './db/client';
import { handlers } from './handlers';

export function invoke(
  db: Db,
  name: string,
  rawInput: unknown,
): Result<unknown> {
  if (!Object.hasOwn(api, name)) {
    return {
      ok: false,
      error: { code: 'VALIDATION', message: `Operação desconhecida: ${name}` },
    };
  }
  const op = name as OpName;
  const parsed = api[op].input.safeParse(rawInput);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.join('.') ?? '';
    const message = issue?.message ?? 'Entrada inválida';
    return {
      ok: false,
      error: {
        code: 'VALIDATION',
        message: path ? `${path}: ${message}` : message,
      },
    };
  }
  try {
    // Único cast: o nome é escolhido em tempo de execução, então o TS não
    // consegue correlacionar handler e entrada; a entrada já foi validada acima.
    const handler = handlers[op] as (db: Db, input: unknown) => unknown;
    return { ok: true, data: handler(db, parsed.data) };
  } catch (err) {
    if (err instanceof AppError) {
      return { ok: false, error: { code: err.code, message: err.message } };
    }
    console.error(err);
    return {
      ok: false,
      error: { code: 'INTERNAL', message: 'Erro inesperado' },
    };
  }
}

export function invokeTyped<K extends OpName>(
  db: Db,
  name: K,
  input: OpInput<K>,
): Result<OpOutput<K>> {
  return invoke(db, name, input) as Result<OpOutput<K>>;
}
