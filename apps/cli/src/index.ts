#!/usr/bin/env node
import { closeSync, mkdirSync, openSync, createReadStream } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, TextDecoder } from 'node:util';
import { ContextEngine, maxBytes } from '@ctx/core';
import { SqliteArchive } from '@ctx/storage';
import { capture } from './capture.js';
import { agentName, buildCommand, commandLine, hookConfig, mcpConfig, route } from './hooks.js';

const usage = `contactsheet init
contactsheet setup [project-directory]    (configure Codex and Claude Code for one archive)
contactsheet index [file] [--source label] [--session label]    (defaults to stdin)
contactsheet capture [--run "build command"] [--source label] [--session label]
contactsheet search <query> [--id archive-id] [--limit n]
contactsheet read <archive-id> [--line n] [--count n] [--offset n]
contactsheet coding [lite|full|ultra|off|review|audit|debt|gain|help]
contactsheet compare <baseline.json> <guided.json>
contactsheet board [on|off|import|config] [--from transcript-directory]
contactsheet statusline
contactsheet serve
contactsheet gateway [--provider gemini|openai|anthropic] --budget <tokens> [--port 8787] [--upstream <origin>]
contactsheet hook-config <claude|codex|gemini|qwen|copilot|zcode>
Use --db <path> with any command, or set CONTEXT_DB. Default: .context/archive.sqlite`;

async function readInput(file?: string) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of file ? createReadStream(file) : process.stdin) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error('Input exceeds 8 MiB');
    chunks.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
}

function openArchive(path: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try {
    closeSync(openSync(path, 'wx', 0o600));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  return new SqliteArchive(path);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help' || command === 'help') {
    console.log(usage);
    return;
  }
  const flags: Record<string, string[]> = {
    gateway: ['provider', 'budget', 'port', 'upstream'], board: ['from'], statusline: [], coding: [], compare: [], init: [], setup: [], serve: [], 'hook-config': [], hook: [],
    capture: ['source', 'session', 'run'], index: ['source', 'session'],
    search: ['id', 'limit'], read: ['line', 'count', 'offset'],
  };
  if (!Object.hasOwn(flags, command)) throw new Error(usage);
  const options = Object.fromEntries(['db', ...flags[command]!].map(key => [key, { type: 'string' as const }]));
  const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
  const arity = command === 'compare' ? 2 : ['search', 'read', 'hook-config', 'hook'].includes(command) ? 1 : 0;
  if (positionals.length < arity || positionals.length > (['index', 'coding', 'board', 'setup'].includes(command) ? 1 : arity)) throw new Error(usage);

  const database = values.db ?? process.env.CONTEXT_DB ?? '.context/archive.sqlite';
  const cli = fileURLToPath(import.meta.url);
  if (command === 'setup') {
    const { setup } = await import('./setup.js');
    console.log(JSON.stringify(setup(positionals[0] ?? '.', cli, database), null, 2));
    return;
  }
  const path = resolve(database);
  if (command === 'hook-config' || command === 'hook') {
    const agent = agentName(positionals[0]);
    const result = command === 'hook-config' ? hookConfig(agent, cli, path)
      : route(agent, JSON.parse(await readInput()), cli, path);
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command === 'capture') {
    const run = values.run;
    const save = (input?: NodeJS.ReadableStream) =>
      capture(path, values.source ?? run ?? 'shell', values.session ?? '', () => openArchive(path), input);
    if (run === undefined) {
      await save();
      return;
    }
    if (!buildCommand(run)) throw new Error('Expected a simple foreground build or test command for capture --run');
    // Merge both descriptors in the child shell so the archive receives the original bytes in order.
    const child = process.platform === 'win32'
      ? spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), ['/d', '/v:off', '/s', '/c', run + ' 2>&1'],
        { windowsVerbatimArguments: true, stdio: ['inherit', 'pipe', 'inherit'] })
      : spawn('/bin/sh', ['-c', 'exec ' + run + ' 2>&1'], { stdio: ['inherit', 'pipe', 'inherit'] });
    try {
      const [[status]] = await Promise.all([once(child, 'close'), save(child.stdout)]);
      process.exitCode = status ?? 1;
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
    return;
  }
  if (command === 'compare') {
    const { compare } = await import('./measure.js');
    console.log(JSON.stringify(compare(positionals), null, 2));
    return;
  }
  const archive = openArchive(path);
  const engine = new ContextEngine(archive);
  try {
    let output: unknown;
    switch (command) {
      case 'statusline': {
        if (!archive.boardVisible()) return;
        const event = JSON.parse(await readInput());
        const cost = event?.cost?.total_cost_usd;
        const ms = event?.cost?.total_api_duration_ms;
        const win = event?.context_window;
        const tokens = (win?.total_input_tokens ?? 0) + (win?.total_output_tokens ?? 0);
        const fields = ['ContactSheet ' + engine.coding().level];
        if (win && Number.isFinite(tokens)) fields.push(tokens + ' tokens');
        if (Number.isFinite(cost)) fields.push('$' + cost.toFixed(2));
        if (Number.isFinite(ms)) fields.push(Math.round(ms / 1000) + 's API');
        console.log(fields.join(' | '));
        return;
      }
      case 'board': {
        const arg = positionals[0];
        if (arg === 'config') {
          output = { statusLine: { type: 'command', command: commandLine([cli, 'statusline', '--db', path]) } };
        } else if (arg === 'import' && values.from) {
          const { importSessions } = await import('./board.js');
          output = await importSessions(resolve(values.from), archive);
        } else if (arg === undefined || arg === 'on' || arg === 'off') {
          output = { visible: archive.boardVisible(arg), totals: archive.boardTotals() };
        } else throw new Error('Expected board on, off, config or import --from PATH');
        break;
      }
      case 'coding': {
        const arg = positionals[0];
        output = arg && ['review', 'audit', 'debt', 'gain', 'help'].includes(arg) ? engine.coding(undefined, arg) : engine.coding(arg);
        break;
      }
      case 'init':
        output = mcpConfig(cli, path);
        break;
      case 'index': {
        const file = positionals[0];
        output = engine.index(await readInput(file), values.source ?? (file ? basename(file) : 'stdin'), values.session);
        break;
      }
      case 'search':
        output = engine.search(positionals[0]!, Number(values.limit ?? 10), values.id);
        break;
      case 'read':
        output = engine.read(positionals[0]!, Number(values.line ?? 1), Number(values.count ?? 20), Number(values.offset ?? 0));
        break;
      case 'gateway': {
        const { gateway } = await import('./gateway.js');
        const server = await gateway(engine, Number(values.budget), Number(values.port ?? 8787),
          values.upstream, values.provider);
        const address = server.address();
        console.error('ContactSheet ' + (values.provider ?? 'gemini') + ' gateway listening on http://127.0.0.1:' + (typeof address === 'object' && address?.port));
        await new Promise<void>(done => server.once('close', done));
        return;
      }
      case 'serve': {
        const { serve } = await import('@ctx/mcp');
        const server = await serve(engine);
        await new Promise<void>(done => process.stdin.once('end', done));
        await server.close();
        return;
      }
    }
    console.log(JSON.stringify(output, null, 2));
  } finally {
    archive.close();
  }
}
main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
