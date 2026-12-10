import { AppError } from '@shared/errors';
import { liveAgentLocks } from '../agent-lock';

/**
 * Throw `AppError('CONFLICT', 'errors.workCopyBlockedByAgent')` when an AI
 * client (headless MCP/CLI process) holds `workDbPath` open. Call before any
 * operation that replaces the working copy, so the agent never keeps writing
 * into a file that was swapped out from under it.
 */
export function assertNoLiveAgents(workDbPath: string): void {
  if (liveAgentLocks(workDbPath).length > 0) {
    throw new AppError('CONFLICT', 'errors.workCopyBlockedByAgent');
  }
}
