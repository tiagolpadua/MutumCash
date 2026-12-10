import { api } from '@shared/api';
import type { Result } from '@shared/errors';
import type { HandlerContext } from './context';
import type { Db } from './db/client';
import { getI18n } from './i18n';
import { invoke } from './invoke';

function invalidInput(): Result<never> {
  const en = getI18n('en');
  return {
    ok: false,
    error: {
      code: 'VALIDATION',
      key: 'validation.invalidInput',
      params: {},
      message: en.t('validation.invalidInput'),
    },
  };
}

/**
 * Executes one CLI command over the operation contract.
 * `args` are the arguments after `--cli` (without `--db`), returning the exit code.
 */
export function runCli(
  db: Db,
  args: string[],
  out: (line: string) => void,
  ctx?: HandlerContext,
): number {
  if (args.length === 1 && args[0] === '--list') {
    const operations = Object.entries(api).map(([name, def]) => ({
      name,
      description: def.description,
      destructive: def.destructive,
      readOnly: def.readOnly,
    }));
    out(JSON.stringify(operations));
    return 0;
  }

  if (args.length === 0 || args.length > 2) {
    out(JSON.stringify(invalidInput()));
    return 1;
  }

  const [op, rawJson] = args;
  let rawInput: unknown = {};
  if (rawJson) {
    try {
      rawInput = JSON.parse(rawJson);
    } catch {
      out(JSON.stringify(invalidInput()));
      return 1;
    }
  }

  const result = invoke(db, op!, rawInput, ctx);
  out(JSON.stringify(result));
  return result.ok ? 0 : 1;
}
