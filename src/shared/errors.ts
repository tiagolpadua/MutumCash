import { createI18n } from './i18n';

export type ErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'NO_FOLDER'
  | 'INTERNAL';
export type ErrorParams = Record<string, string | number>;

// English rendering for logs and consumers without i18n; UIs translate `key`.
const en = createI18n('en');

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly key: string;
  readonly params: ErrorParams;

  constructor(code: ErrorCode, key: string, params: ErrorParams = {}) {
    super(en.t(key as never, params) as string);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'AppError';
    this.code = code;
    this.key = key;
    this.params = params;
  }
}

export type Result<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: {
        code: ErrorCode;
        key: string;
        params: ErrorParams;
        message: string;
      };
    };
