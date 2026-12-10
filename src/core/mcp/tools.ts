import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { HandlerContext } from '@core/context';
import type { Db } from '@core/db/client';
import { invoke } from '@core/invoke';
import { api, type OpName } from '@shared/api';

export function toolName(op: OpName): string {
  return op.replaceAll('.', '_');
}

const OP_NAMES = Object.keys(api) as OpName[];

const TOOL_TO_OP = new Map<string, OpName>(
  OP_NAMES.map((op) => [toolName(op), op]),
);

export function opFromTool(tool: string): OpName | undefined {
  return TOOL_TO_OP.get(tool);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function listTools(): Tool[] {
  return OP_NAMES.map((op) => {
    const def = api[op];
    return {
      name: toolName(op),
      description: def.description,
      inputSchema: z.toJSONSchema(def.input, {
        io: 'input',
        unrepresentable: 'any',
      }) as Tool['inputSchema'],
      annotations: {
        readOnlyHint: def.readOnly,
        destructiveHint: def.destructive,
        openWorldHint: false,
      },
    };
  });
}

export function callTool(
  db: Db,
  tool: string,
  args: unknown,
  ctx?: HandlerContext,
): CallToolResult {
  const op = opFromTool(tool);
  const result = invoke(db, op ?? tool, args ?? {}, ctx);
  if (result.ok) {
    const { data } = result;
    return {
      content: [{ type: 'text', text: JSON.stringify(data) }],
      structuredContent: isPlainObject(data) ? data : { result: data },
    };
  }
  const { error } = result;
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: `${error.code} (${error.key}): ${error.message}`,
      },
    ],
    structuredContent: { error },
  };
}
