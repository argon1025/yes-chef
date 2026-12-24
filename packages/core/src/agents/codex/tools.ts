import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isObject, type Fields } from '../../json.js';
import type { Handlers, StartOptions } from '../adapter.js';
import type { Env } from '../env.js';
import { nodeCommandAccess } from '../command-access.js';

// Codex uses an empty form for tool approvals. Other elicitations can require
// credentials, a browser flow, or structured input that a yes/no answer cannot supply.
const mcpApproval = z.object({
  mode: z.literal('form'),
  serverName: z.string().trim().min(1),
  message: z.string(),
  requestedSchema: z.object({
    type: z.literal('object'),
    properties: z.strictObject({}),
    required: z.array(z.string()).length(0).optional(),
  }),
  _meta: z.object({
    codex_approval_kind: z.literal('mcp_tool_call'),
    codex_requires_user_input: z.literal(false).optional(),
    tool_name: z.string().trim().min(1),
    tool_params: z.unknown().optional(),
  }),
});

const questionsSchema = z
  .array(
    z.object({
      id: z.string().min(1),
      header: z.string(),
      question: z.string().min(1),
      isOther: z.boolean().optional(),
      isSecret: z.boolean().optional(),
      options: z.array(z.object({ label: z.string().min(1), description: z.string() })).nullish(),
    }),
  )
  .min(1);

export interface Cli {
  cliEntry: string;
  nodePath?: string;
  runAsNode?: boolean;
}

// Does not open the sandbox's network and instead runs only the host's fixed CLI.
export const cliTool = {
  type: 'function',
  name: 'yes_chef',
  description: 'Run the yes-chef CLI. Omit the executable from args. Pass input as stdin, or an empty string.',
  inputSchema: {
    type: 'object',
    properties: { args: { type: 'array', items: { type: 'string' } }, stdin: { type: 'string' } },
    required: ['args', 'stdin'],
    additionalProperties: false,
  },
};

function cliResult(success: boolean, text: string) {
  return { success, contentItems: [{ type: 'inputText', text }] };
}

function runCli(cli: Cli, env: Env, cwd: string, args: string[], stdin: string, signal: AbortSignal) {
  return new Promise<ReturnType<typeof cliResult>>((resolve) => {
    const child = execFile(
      cli.nodePath ?? process.execPath,
      [cli.cliEntry, ...args],
      {
        env: cli.runAsNode ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env,
        cwd,
        signal,
        windowsHide: true,
        timeout: 30_000,
        maxBuffer: 8 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        resolve(error ? cliResult(false, stderr || stdout || error.message) : cliResult(true, stdout || 'OK'));
      },
    );
    // Can exit before reading input due to argument errors. Passes the reason for exit in the callback.
    child.stdin?.on('error', () => {}).end(stdin);
  });
}

export async function handleRequest(
  cli: Cli,
  env: Env,
  options: StartOptions,
  handlers: Handlers,
  method: string,
  params: Fields,
  signal: AbortSignal,
) {
  const approve = (tool: string, input: unknown) => handlers.onApproval({ id: randomUUID(), tool, input, signal });

  switch (method) {
    case 'item/tool/call': {
      const input = params.arguments;
      if (params.tool !== cliTool.name || params.namespace != null || !isObject(input))
        return cliResult(false, 'Unsupported tool');
      const { args, stdin } = input;
      if (
        !Array.isArray(args) ||
        !args.length ||
        !args.every((arg) => typeof arg === 'string' && !arg.includes('\0')) ||
        typeof stdin !== 'string'
      )
        return cliResult(false, 'Invalid yes-chef arguments');
      if (!options.allowCli) {
        const access = nodeCommandAccess(args, options.env);
        if (!access) return cliResult(false, 'Unsupported yes-chef command');
        if (access === 'approval' && !(await approve('yes-chef ' + args[0], args.length > 1 ? { args } : {})))
          return cliResult(false, options.denyMessage ?? 'Denied');
      }
      if (signal.aborted) return cliResult(false, 'Cancelled');
      return runCli(cli, env, options.cwd, args, stdin, signal);
    }
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval': {
      const tool = method === 'item/fileChange/requestApproval' ? 'fileChange' : 'commandExecution';
      return { decision: (await approve(tool, params)) ? 'accept' : 'decline' };
    }
    case 'item/permissions/requestApproval':
      return {
        permissions: isObject(params.permissions) && (await approve('permissions', params)) ? params.permissions : {},
        scope: 'turn',
      };
    case 'mcpServer/elicitation/request': {
      const request = mcpApproval.safeParse(params);
      if (request.success) {
        const { serverName, message, _meta } = request.data;
        const allowed = await approve(`${serverName}.${_meta.tool_name}`, { message, arguments: _meta.tool_params });
        // Never echo the offered persistence options back as a session or permanent grant.
        if (allowed && !signal.aborted) return { action: 'accept', content: {}, _meta: null };
      }
      return { action: 'decline', content: null, _meta: null };
    }
    case 'item/tool/requestUserInput': {
      const parsed = questionsSchema.safeParse(params.questions);
      if (!parsed.success || new Set(parsed.data.map((q) => q.id)).size !== parsed.data.length)
        throw new Error('Invalid or duplicate question IDs');
      const questions = parsed.data.map(({ header, question, options, isSecret, isOther }) => ({
        header,
        question,
        options: options ?? [],
        isSecret,
        allowCustom: !options?.length || !!isOther,
      }));
      const reply = await handlers.onQuestion({ id: randomUUID(), tool: 'requestUserInput', questions, signal });
      if (!reply) return { answers: {} };
      return { answers: Object.fromEntries(parsed.data.map(({ id }, i) => [id, { answers: reply[i] }])) };
    }
  }
}
