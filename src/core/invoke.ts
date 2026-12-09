import { api, type OpInput, type OpName, type OpOutput } from '@shared/api';
import {
  AppError,
  type ErrorCode,
  type ErrorParams,
  type Result,
} from '@shared/errors';
import { createI18n } from '@shared/i18n';
import type { HandlerContext } from './context';
import type { Db } from './db/client';
import { handlers } from './handlers';

const en = createI18n('en');

function failure(
  code: ErrorCode,
  key: string,
  params: ErrorParams = {},
): Result<never> {
  return {
    ok: false,
    error: { code, key, params, message: en.t(key as never, params) as string },
  };
}

export function invoke(
  db: Db,
  name: string,
  rawInput: unknown,
  ctx?: HandlerContext,
): Result<unknown> {
  if (!Object.hasOwn(api, name)) {
    return failure('VALIDATION', 'errors.unknownOperation', { name });
  }
  const op = name as OpName;
  const parsed = api[op].input.safeParse(rawInput);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join('.') ?? '';
    if (!issue || !field)
      return failure('VALIDATION', 'validation.invalidInput');
    const params: ErrorParams = { field };
    if (issue.code === 'too_big') params.max = Number(issue.maximum);
    const key = en.exists(issue.message)
      ? issue.message
      : 'validation.invalidField';
    return failure('VALIDATION', key, params);
  }
  try {
    // Único cast: o nome é escolhido em tempo de execução, então o TS não
    // consegue correlacionar handler e entrada; a entrada já foi validada acima.
    const handler = handlers[op] as (
      db: Db,
      input: unknown,
      ctx: HandlerContext | undefined,
    ) => unknown;
    return { ok: true, data: handler(db, parsed.data, ctx) };
  } catch (err) {
    if (err instanceof AppError) {
      return failure(err.code, err.key, err.params);
    }
    console.error(err);
    return failure('INTERNAL', 'errors.unexpected');
  }
}

export function invokeTyped<K extends OpName>(
  db: Db,
  name: K,
  input: OpInput<K>,
  ctx?: HandlerContext,
): Result<OpOutput<K>> {
  return invoke(db, name, input, ctx) as Result<OpOutput<K>>;
}
