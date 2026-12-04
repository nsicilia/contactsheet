import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { route } from '../apps/cli/dist/hooks.js';

const cli = fileURLToPath(new URL('../apps/cli/dist/index.js', import.meta.url));
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "contact sheet's "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const db = join(cwd, 'store.sqlite');
  const run = (args, input) => execFileSync(process.execPath, [cli, ...args, '--db', db], { cwd, input });
  return { cwd, db, run };
}
const event = { hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: "session's trial" };
const geminiEvent = { ...event, hook_event_name: 'BeforeTool', tool_name: 'run_shell_command' };
const qwenEvent = { ...event, tool_name: 'run_shell_command' };
for (const agent of ['claude', 'codex', 'gemini', 'qwen']) {
  test(agent + ' pre-execution capture, failing exit status and MCP recall', async t => {
    const client = new Client({ name: 'capture-test', version: '1' });
    t.after(() => client.close());
    const { cwd, run } = fixture(t);
    const lines = Array.from({ length: 3600 }, (_, i) => 'processing item ' + i + ' for the checkout test suite\r\n');
    lines[500] = 'warehouse diagnostic tag amber-914\r\n';
    lines[2511] = 'ERROR missing warehouse inventory\r\n';
    const log = lines.join('');
    writeFileSync(join(cwd, 'expected'), log);
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { build: 'node build.cjs' } }));
    writeFileSync(join(cwd, 'build.cjs'), [
      "const fs = require('node:fs'); fs.appendFileSync('calls','1');",
      "const b = fs.readFileSync('expected'); fs.writeSync(1,b.subarray(0,1234)); fs.writeSync(2,b.subarray(1234));",
      'process.exitCode = 23;',
    ].join('\n'));
    const config = JSON.parse(run(['hook-config', agent]));
    const host = agent === 'gemini' ? geminiEvent : agent === 'qwen' ? qwenEvent : event;
    const hook = config.hooks[host.hook_event_name][0];
    assert.ok(new RegExp(hook.matcher).test(host.tool_name));
    const input = { command: 'npm run build --silent', description: 'Build checkout', ...(agent === 'gemini' ? { dir_path: '.', is_background: false } : { timeout: 30000 }) };
    const windows = process.platform === 'win32';
    const powershell = windows && (agent === 'codex' || agent === 'gemini');
    const executable = powershell ? 'powershell.exe' : windows && agent === 'qwen' ? 'cmd.exe'
      : windows ? join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe') : '/bin/bash';
    const shellArgs = command => {
      if (powershell) return ['-NoProfile', '-NonInteractive', '-Command', command + '; exit $LASTEXITCODE'];
      if (windows && agent === 'qwen') return ['/d', '/s', '/c', '"' + command + '"'];
      return ['-c', command];
    };
    const windowsVerbatimArguments = windows && agent === 'qwen';
    const reply = JSON.parse(execFileSync(executable, shellArgs(hook.hooks[0].command), {
      windowsVerbatimArguments,
      cwd, input: JSON.stringify({ ...host, tool_input: input }),
    })).hookSpecificOutput;
    assert.equal(reply.permissionDecision, agent === 'codex' ? 'allow' : undefined);
    assert.equal(reply.hookEventName, host.hook_event_name);
    const rewritten = agent === 'gemini' ? reply.tool_input : reply.updatedInput;
    assert.deepEqual({ ...rewritten, command: input.command }, input);
    const shell = spawnSync(executable, shellArgs(rewritten.command), { windowsVerbatimArguments, cwd, encoding: 'utf8' });
    assert.equal(shell.status, 23, shell.stderr);
    assert.equal(readFileSync(join(cwd, 'calls'), 'utf8'), '1');
    assert.equal(shell.stderr, '');
    assert.ok(Buffer.byteLength(shell.stdout) < 2048);
    assert.ok(!shell.stdout.includes('amber-914'));
    const receipt = JSON.parse(shell.stdout);
    assert.match(receipt.preview, /ERROR missing warehouse inventory/);
    assert.equal(receipt.bytes, Buffer.byteLength(log));
    const configMcp = (agent === 'gemini' ? config : JSON.parse(run(['init']))).mcpServers.contactsheet;
    await client.connect(new StdioClientTransport(configMcp));
    let responseBytes = Buffer.byteLength(shell.stdout);
    const call = async (name, args) => {
      const result = await client.callTool({ name, arguments: { ...args, id: receipt.id } });
      assert.ok(!result.isError, result.content[0].text);
      responseBytes += Buffer.byteLength(JSON.stringify(result));
      const value = JSON.parse(result.content[0].text);
      if (name === 'context_search') assert.deepEqual(result.structuredContent, { hits: value });
      return value;
    };
    const hits = await call('context_search', { query: 'amber 914' });
    assert.equal(hits[0].line, 501);
    assert.equal((await call('context_read', { line: hits[0].line, count: 1 })).text, lines[500]);
    t.diagnostic(`Receipt + MCP search + one-line read: ${responseBytes} bytes`);
    let all = '';
    let next = { line: 1, offset: 0 };
    while (next) {
      const page = await call('context_read', { ...next, count: 200 });
      all += page.text;
      next = page.next;
    }
    assert.equal(all, log);
    t.diagnostic(`${receipt.bytes} bytes captured, ${Buffer.byteLength(shell.stdout)} bytes returned, exit 23`);
  });
}

test('short results pass through byte-for-byte without creating an archive', t => {
  const { run, cwd } = fixture(t);
  for (const bytes of [Buffer.alloc(0), Buffer.from([0, 255, 10]), Buffer.alloc(5943, 65), Buffer.alloc(8192, 65)]) {
    assert.deepEqual(run(['capture'], bytes), bytes);
  }
  assert.deepEqual(readdirSync(cwd), []);
});

test('capture --run rejects shell syntax before launching a build', t => {
  const { cwd, db } = fixture(t);
  const result = spawnSync(process.execPath, [cli, 'capture', '--db', db, '--run', 'npm test & echo unexpected'], { cwd });
  assert.equal(result.status, 1);
  assert.match(result.stderr.toString(), /simple foreground build or test command/);
  assert.deepEqual(readdirSync(cwd), []);
});

test('capture --run preserves the child exit code and both output streams', t => {
  const { cwd, db } = fixture(t);
  writeFileSync(join(cwd, 'build.cjs'), "process.stdout.write('build output'); process.stderr.write('diagnostic'); process.exitCode = 23;");
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { build: 'node build.cjs' } }));
  const result = spawnSync(process.execPath, [cli, 'capture', '--db', db, '--run', 'npm run build --silent'], { cwd });
  assert.equal(result.status, 23, result.stderr.toString());
  assert.equal(result.stdout.toString(), 'build outputdiagnostic');
  assert.equal(result.stderr.length, 0);
});

test('capture archives text immediately above the default threshold', t => {
  const { run } = fixture(t);
  const receipt = JSON.parse(run(['capture'], Buffer.alloc(8193, 65)));
  assert.equal(receipt.bytes, 8193);
  assert.match(receipt.id, /^ctx_/);
});

test('unindexable output is retained losslessly on disk with a bounded reply', t => {
  const { run } = fixture(t);
  for (const raw of [Buffer.alloc(8193, 255), Buffer.alloc(8 * 1024 * 1024 + 1), Buffer.alloc(100001, 10)]) {
    const result = JSON.parse(run(['capture'], raw));
    assert.equal(result.indexed, false);
    assert.deepEqual(readFileSync(result.rawFile), raw);
  }
});

test('unrelated tools, shell programs, background jobs and already routed commands pass through', () => {
  const apply = (tool_input, extra = {}) => route('claude', { ...event, tool_input, ...extra }, cli, '/tmp/a');
  for (const command of ['git status', 'pnpm test && pwd', 'pnpm test | head', 'pnpm test\necho hi',
    'pnpm test --watch', 'pnpm test:watch', 'pnpm test > results', 'npm test $(pwd)']) {
    assert.deepEqual(apply({ command }), {});
  }
  assert.deepEqual(apply({ command: 'npm test', run_in_background: true }), {});
  assert.deepEqual(apply({ command: 'npm test', tty: true }), {});
  assert.deepEqual(apply({ command: 'npm test' }, { tool_name: 'Read' }), {});
  assert.deepEqual(apply({ command: 'npm test' }, { hook_event_name: 'PostToolUse' }), {});
  const rewritten = apply({ command: 'pnpm test' }).hookSpecificOutput.updatedInput;
  assert.deepEqual(apply(rewritten), {});
});

test('Gemini leaves background calls, unrelated tools and other event types alone', () => {
  const apply = (tool_input, fields = {}) => route('gemini', { ...geminiEvent, tool_input, ...fields }, cli, '/tmp/a');
  assert.deepEqual(apply({ command: 'npm test', is_background: true }), {});
  assert.deepEqual(apply({ command: 'npm test' }, { tool_name: 'read_file' }), {});
  assert.deepEqual(apply({ command: 'npm test' }, { hook_event_name: 'AfterTool' }), {});
  const updated = apply({ command: 'npm test' }).hookSpecificOutput.tool_input;
  assert.deepEqual(apply(updated), {});
});
