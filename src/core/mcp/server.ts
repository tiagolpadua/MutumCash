import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { HandlerContext } from '@core/context';
import type { Db } from '@core/db/client';
import pkg from '../../../package.json';
import { MCP_INSTRUCTIONS } from './instructions';
import { callTool, listTools } from './tools';

export function createMcpServer(
  db: Db,
  getContext?: () => HandlerContext,
): Server {
  const server = new Server(
    { name: 'mutumcash', version: pkg.version },
    {
      capabilities: { tools: {} },
      instructions: MCP_INSTRUCTIONS,
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: listTools(),
  }));

  server.setRequestHandler(CallToolRequestSchema, (request) =>
    callTool(db, request.params.name, request.params.arguments, getContext?.()),
  );

  return server;
}
