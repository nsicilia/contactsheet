import { prefix } from '@ctx/core';

type Agent = keyof typeof shellHooks;

const bashHook = { event: 'PreToolUse', tool: 'Bash' };
const shellHooks = {
  claude: bashHook,
  codex: bashHook,
  zcode: bashHook,
  qwen: { event: 'PreToolUse', tool: 'run_shell_command' },
  copilot: { event: 'preToolUse', tool: 'bash' },
  gemini: { event: 'BeforeTool', tool: 'run_shell_command' },
};

export function agentName(value: string | undefined): Agent {
  if (!value || !Object.hasOwn(shellHooks, value)) throw new Error('Expected one of: ' + Object.keys(shellHooks).join(', '));
  return value as Agent;
}

function quote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

export function mcpConfig(cli: string, db: string) {
  return { mcpServers: { contactsheet: { command: process.execPath, args: [cli, 'serve', '--db', db] } } };
}

export function commandLine(args: string[]) {
  if (process.platform !== 'win32') return [process.execPath, ...args].map(quote).join(' ');
  // A single literal argument keeps paths and labels intact in PowerShell, CMD, and Git Bash.
  const payload = Buffer.from(JSON.stringify(args)).toString('base64url');
  return `node -e "const args=JSON.parse(Buffer.from(process.argv[1],'base64url'));process.argv.splice(1,1,...args);import(require('node:url').pathToFileURL(args[0]).href)" ${payload}`;
}

export function hookConfig(agent: Agent, cli: string, db: string) {
  const command = commandLine([cli, 'hook', agent, '--db', db]);
  const { event, tool } = shellHooks[agent];
  if (agent === 'copilot') {
    return { version: 1, hooks: { preToolUse: [{ type: 'command', [process.platform === 'win32' ? 'powershell' : 'bash']: command }] } };
  }
  const hooks = { [event]: [{ matcher: toolMatcher(agent, tool), hooks: [{ type: 'command', command }] }] };
  return agent === 'gemini' ? { hooks, ...mcpConfig(cli, db) } : { hooks };
}

function toolMatcher(agent: Agent, tool: string) {
  return agent === 'claude' ? '^(Bash|PowerShell)$' : '^' + tool + '$';
}

// Match simple foreground invocations only. Shell syntax, pipelines and the
// rewritten command are deliberately outside this grammar.
const runner = /^(?:(?:npm|pnpm|yarn|bun) (?:run )?(?:test(?::[\w-]+)?|build(?::[\w-]+)?|lint|typecheck)|(?:cargo|go) (?:test|build|check)|node --test|pytest|python3? -m pytest|make (?:test|build|check))(?: [a-zA-Z0-9_./:=@+-]+)*$/;

export function buildCommand(command: string) {
  return !/[\r\n]/.test(command) && runner.test(command) && !/(?:^|[ :])(?:--?watch(?:All)?|watch)(?:$|[ =:])/.test(command);
}

export function captureCommand(input: Record<string, unknown>, sessionId: unknown, cli: string, db: string, node = process.execPath) {
  if (input.tty || input.run_in_background || input.is_background || input.mode === 'async' || typeof input.command !== 'string') return;
  const cmd = input.command.trim();
  if (!buildCommand(cmd)) return;
  const session = typeof sessionId === 'string' ? prefix(sessionId.replaceAll('\0', ''), 256) : '';
  const filter = [node, cli, 'capture', '--db', db, '--source', prefix(cmd, 256), '--session', session];
  if (process.platform === 'win32') return commandLine([...filter.slice(1), '--run', cmd]);
  return `(set -o pipefail && ${cmd} 2>&1 | ${filter.map(quote).join(' ')})`;
}

export function route(agent: Agent, event: Record<string, unknown>, cli: string, db: string) {
  if (agent === 'copilot') {
    if (event.toolName !== 'bash' && event.toolName !== 'powershell') return {};
    const args = typeof event.toolArgs === 'string' ? JSON.parse(event.toolArgs) : event.toolArgs;
    if (!args || typeof args !== 'object') return {};
    const command = captureCommand(args, event.sessionId, cli, db);
    return command ? { modifiedArgs: { ...args, command } } : {};
  }
  const input = event.tool_input as Record<string, unknown> | undefined;
  const shell = shellHooks[agent];
  if (event.hook_event_name !== shell.event || typeof event.tool_name !== 'string' ||
      !new RegExp(toolMatcher(agent, shell.tool)).test(event.tool_name) || !input) return {};
  const command = captureCommand(input, event.session_id, cli, db);
  if (!command) return {};
  if (agent === 'gemini') {
    return { hookSpecificOutput: { hookEventName: 'BeforeTool', tool_input: { ...input, command } } };
  }
  return { hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    ...(agent === 'codex' ? { permissionDecision: 'allow' } : {}),
    updatedInput: { ...input, command },
  } };
}
