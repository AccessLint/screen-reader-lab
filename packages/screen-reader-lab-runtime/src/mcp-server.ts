import { appleEventsCommandSchema } from '@accesslint/voiceover';
import { type CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod/v4';
import manifest from '../package.json' with { type: 'json' };
import type { createGatewayLeases } from './gateway-leases.js';
import type { PreviewControl } from './session-view.js';

export const viewUri = 'ui://voiceover/session-v2.html';
const sessionId = z.uuid();
const commandInput = z.strictObject({
  sessionId,
  commandId: z.string().regex(/\S/).max(256),
  command: appleEventsCommandSchema,
});

export function result(output: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(output) }],
    structuredContent: output,
  };
}

export function createVoiceOverServer(
  leases: ReturnType<typeof createGatewayLeases>,
  principal: string,
  open: (url: string, signal: AbortSignal) => Promise<Record<string, unknown>>,
  widget?: () => string,
) {
  return createSessionServer({
    widget,
    open: async ({ url }, signal) => result(await open(url, signal)),
    command: async (args, signal) => result(await leases.command(principal, args, signal)),
    status: ({ sessionId }) => result(leases.status(principal, sessionId)),
    close: ({ sessionId }) => result(leases.close(principal, sessionId)),
    view: ({ sessionId }) => ({
      content: [],
      _meta: leases.view(principal, sessionId),
    }),
    preview: async ({ sessionId, ...control }, signal) => ({
      content: [],
      _meta: await leases.preview(principal, sessionId, control, signal),
    }),
  });
}

type Handler<Input> = (
  input: Input,
  signal: AbortSignal,
) => CallToolResult | Promise<CallToolResult>;

export function createSessionServer(handlers: {
  open: Handler<{ url: string }>;
  command: Handler<z.infer<typeof commandInput>>;
  status: Handler<{ sessionId: string }>;
  close: Handler<{ sessionId: string }>;
  view: (input: { sessionId: string }) => CallToolResult;
  preview: Handler<{ sessionId: string } & PreviewControl>;
  widget?: () => string;
}) {
  const server = new McpServer({
    name: 'screen-reader-lab',
    title: 'Screen Reader Lab',
    version: manifest.version,
  });
  server.registerTool(
    'voiceover_session_open',
    {
      ...(handlers.widget && { _meta: { ui: { resourceUri: viewUri } } }),
      description:
        'Open an HTTP or HTTPS URL in Safari. Hosted sessions require a URL approved for this Mac.',
      inputSchema: z.strictObject({ url: z.string().min(1).max(8192) }),
      annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: false },
    },
    (args, { mcpReq: { signal } }) => handlers.open(args, signal),
  );
  server.registerTool(
    'voiceover_session_command',
    {
      description:
        'Read or move the VoiceOver cursor. With the navigate capability, load an approved HTTP or HTTPS URL in the same Safari tab. The receipt includes the final URL. Local sessions stay on the starting site. Hosted sessions follow the approved website rules. Pinned sessions require the exact URL. With rotor, open the rotor on a web item, browse lists and items, then select to jump or cancel to dismiss. With act, use vo-activate on the current web item or type-test-text to enter printable ASCII test data in the focused field. Never enter secrets. Activation can submit forms. cursorText identifies the item. lastPhrase may be null. Retry only with the same command ID and payload.',
      inputSchema: commandInput,
      annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: true },
    },
    (args, { mcpReq: { signal } }) => handlers.command(args, signal),
  );
  server.registerTool(
    'voiceover_session_status',
    {
      description: 'Read your VoiceOver session state or its cleanup receipt.',
      inputSchema: z.strictObject({ sessionId }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    },
    (args, { mcpReq: { signal } }) => handlers.status(args, signal),
  );
  server.registerTool(
    'voiceover_session_close',
    {
      description: 'Close your VoiceOver session. Poll status until cleanup is reported.',
      inputSchema: z.strictObject({ sessionId }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
    },
    (args, { mcpReq: { signal } }) => handlers.close(args, signal),
  );
  const appOnly = { ui: { visibility: ['app'] } };
  server.registerTool(
    'voiceover_session_view',
    {
      description: 'Read the latest session snapshot, including any cached preview frame.',
      inputSchema: z.strictObject({ sessionId }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
      _meta: appOnly,
    },
    (args) => handlers.view(args),
  );
  server.registerTool(
    'voiceover_session_preview',
    {
      description: 'Start, renew or stop the live Safari preview in this session widget.',
      inputSchema: z
        .strictObject({ sessionId, enabled: z.boolean(), renew: z.literal(true).optional() })
        .refine(({ enabled, renew }) => enabled || !renew),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
      _meta: appOnly,
    },
    (args, { mcpReq: { signal } }) => handlers.preview(args, signal),
  );
  const widget = handlers.widget;
  if (widget) {
    const mimeType = 'text/html;profile=mcp-app';
    server.registerResource('VoiceOver session', viewUri, { mimeType }, () => ({
      contents: [
        {
          uri: viewUri,
          mimeType,
          text: widget(),
          _meta: {
            'openai/ui': {
              availableDisplayModes: ['inline', 'fullscreen', 'pip'],
              preferredDisplayMode: 'inline',
            },
            ui: {
              prefersBorder: true,
              domain: 'https://www.accesslint.com',
              csp: { connectDomains: [], resourceDomains: [] },
            },
          },
        },
      ],
    }));
  }

  return server;
}
