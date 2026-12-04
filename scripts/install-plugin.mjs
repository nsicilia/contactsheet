import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { mcpConfig } from '../apps/cli/dist/hooks.js';
import { delimiter, dirname, join, resolve } from 'node:path';

const out = dirname(fileURLToPath(import.meta.url));
const market = join(out, 'marketplace');
// A local install copies the files on Windows without requiring symlink privileges.
const extensionAction = process.platform === 'win32' ? 'install' : 'link';
const commands = {
  codex: [['codex', 'plugin', 'marketplace', 'add', market], ['codex', 'plugin', 'add', 'contactsheet@contactsheet']],
  gemini: [['gemini', 'extensions', extensionAction, join(out, 'gemini')]],
  qwen: [['qwen', 'extensions', extensionAction, join(out, 'qwen')]],
  pi: [['pi', 'install', join(out, 'pi')]],
  omp: [['omp', 'plugin', 'link', join(out, 'pi')]],
  opencode: [['opencode', 'plugin', 'add', join(out, 'opencode')]],
  copilot: [['copilot', 'plugin', 'install', join(out, 'portable')]],
  kiro: [['kiro-cli', 'powers', 'install', join(out, 'portable')]],
  vscode: [['code', '--install-extension', join(out, 'contactsheet.vsix')]],
  zcode: [['zcode', 'plugins', 'marketplace', 'add', market], ['zcode', 'plugins', 'install', 'contactsheet@contactsheet']],
};

function launch(program, args) {
  const result = spawnSync(program, args, { stdio: 'inherit' });
  if (process.platform !== 'win32' || result.error?.code !== 'ENOENT') return result;
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const extension of ['.cmd', '.bat']) {
      const shim = resolve(dir.replace(/^"|"$/g, ''), program + extension);
      if (!existsSync(shim)) continue;
      // Expand each argument once inside quotes, with delayed expansion disabled.
      const env = { ...process.env, CONTACTSHEET_INSTALL_SHIM: shim };
      const params = args.map((arg, index) => {
        const key = 'CONTACTSHEET_INSTALL_ARG_' + index;
        env[key] = arg;
        return '"%' + key + '%"';
      });
      return spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'),
        ['/d', '/v:off', '/s', '/c', '""%CONTACTSHEET_INSTALL_SHIM%" ' + params.join(' ') + '"'],
        { env, stdio: 'inherit', windowsVerbatimArguments: true });
    }
  }
  return result;
}

const host = process.argv[2];
if (host === 'intellij') {
  const project = resolve(process.argv[3] ?? '.');
  if (process.argv.length > 4 || !(await stat(project)).isDirectory()) {
    throw new Error('Usage: node install.mjs intellij [project-directory]');
  }
  const cli = join(out, 'pi/contactsheet.mjs');
  const config = mcpConfig(cli, resolve(project, process.env.CONTEXT_DB ?? '.context/archive.sqlite'));
  const json = JSON.stringify(config, null, 2);
  const dir = join(project, '.junie', 'mcp');
  const file = join(dir, 'mcp.json');
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(file, json + '\n', { flag: 'wx', mode: 0o600 });
    console.error('Registered ContactSheet for Junie in ' + file);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const existing = JSON.parse(await readFile(file, 'utf8')).mcpServers?.contactsheet;
    if (existing?.command !== config.mcpServers.contactsheet.command ||
        JSON.stringify(existing?.args) !== JSON.stringify(config.mcpServers.contactsheet.args)) {
      console.error('Merge the contactsheet entry below into the existing ' + file);
      process.exitCode = 1;
    }
  }
  console.error('For AI Assistant, paste this JSON in Settings → Tools → AI Assistant → Model Context Protocol (MCP) → Add → STDIO.');
  console.log(json);
} else if (!Object.hasOwn(commands, host)) {
  console.error('Usage: node install.mjs <' + [...Object.keys(commands), 'intellij'].join('|') + '>');
  process.exit(2);
} else {
  for (const [program, ...args] of commands[host]) {
    let result = launch(program, args);
    if (program === 'codex' && result.error?.code === 'ENOENT' && process.platform === 'darwin') {
      for (const bundled of [
        '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
        '/Applications/Codex.app/Contents/Resources/codex',
      ]) {
        result = spawnSync(bundled, args, { stdio: 'inherit' });
        if (result.error?.code !== 'ENOENT') break;
      }
    }
    if (result.error?.code === 'ENOENT') {
      console.error(`Could not locate ${program}. Add its CLI executable to PATH and rerun the installer.`);
      process.exit(1);
    }
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
