# ContactSheet

Keep the full build log on your machine. Give your coding agent a short failure report and let it look up the exact lines it needs.

![Three frames from the benchmark: a 178,862-byte build log, a 652-byte agent reply, and the diagnostic retrieved at line 501.](docs/contactsheet.svg)

[Install](#install-an-agent-plugin) · [Try it](#run-it) · [Model gateway](#self-hosted-model-gateway) · [Benchmarks](#measured-improvement) · [Coding guidance](#built-in-coding-guidance) · [Architecture](ARCHITECTURE.md)

## Install an agent plugin

Download [`contactsheet-plugins.zip`](https://github.com/nsicilia/contactsheet/releases/latest/download/contactsheet-plugins.zip) from the [latest GitHub release](https://github.com/nsicilia/contactsheet/releases/latest) and extract it to a folder you plan to keep. You'll need Node.js **24.12+ (24.x with FTS5)** and your host's CLI on PATH. Open a terminal in the extracted folder and run the installer for your host. For example, to use Gemini CLI, run:

```sh
node install.mjs gemini
```

Restart the host, approve the plugin or hooks if prompted, and look for `context_search` in its tools.

On Windows, open PowerShell in the extracted folder and run the same installer command. For IntelliJ IDEA, use `node install.mjs intellij "C:\Projects\My Project"`. If you use Pi on Windows, install [Git for Windows](https://gitforwindows.org/) or configure Pi to use your existing Bash. If you use ZCode Desktop without the CLI, choose **Add plugin marketplace**, select the extracted `marketplace` folder, and install ContactSheet from **Personal**. [ZCode marketplace setup](https://zcode.z.ai/en/docs/plugin)

<details>
<summary><strong>Install commands for all 11 hosts</strong></summary>

| Host | Install |
| --- | --- |
| Codex | `node install.mjs codex` |
| Gemini CLI | `node install.mjs gemini` |
| Qwen Code | `node install.mjs qwen` |
| Pi | `node install.mjs pi` |
| OMP | `node install.mjs omp` |
| OpenCode 2 | `node install.mjs opencode` |
| GitHub Copilot CLI | `node install.mjs copilot` |
| Kiro CLI | `node install.mjs kiro` |
| VS Code with Copilot | `node install.mjs vscode` |
| IntelliJ IDEA (Junie or AI Assistant) | `node install.mjs intellij /path/to/project` |
| ZCode | `node install.mjs zcode` |

**IntelliJ IDEA.** Pass the directory you open in the IDE. The installer registers Junie in that project or prints merge instructions for an existing configuration. For AI Assistant, paste the printed JSON into **Settings → Tools → AI Assistant → Model Context Protocol (MCP) → Add → STDIO**. Keep the extracted folder in place. [Junie setup](https://junie.jetbrains.com/docs/junie-ide-plugin.html) · [AI Assistant setup](https://www.jetbrains.com/help/ai-assistant/mcp.html)

**Kiro IDE.** Import the extracted `portable` folder under **Powers → Add Custom Power**.

**VS Code with Copilot.** Start a Copilot session. The capture hook and search server share `archive.sqlite` in Copilot's persistent ContactSheet plugin-data directory. The archive is shared across workspaces for that installation. To check capture, run a supported build or test through Copilot that produces more than 8 KiB of output. Use the returned archive ID with `context_search` and `context_read` to recover an original line.

**Updates.** Extract the new ZIP over the same folder to refresh linked packages. Rerun the installer for hosts that copy packages, including Gemini CLI and Qwen Code on Windows. If you move the folder, update any registrations that reference its old path.

</details>

**Build from source.** From a checkout with pnpm 10.13.1, run `pnpm install --frozen-lockfile` and `pnpm plugin <host>`. To build the packages without installing them, run `pnpm plugins:pack`. Pushing a tag that matches the CLI version, such as `v0.1.0`, builds and publishes the ZIP through GitHub Actions.

## Run it

Try a two-line log from the extracted folder:

```sh
printf 'PASS cache\nERROR checkout timed out\n' | node pi/contactsheet.mjs index --source checkout
node pi/contactsheet.mjs search 'checkout timed out'
```

In PowerShell, use `"PASS cache", "ERROR checkout timed out" | node pi/contactsheet.mjs index --source checkout` followed by the same search command.

The search returns the archive ID and line number. In a connected agent using the same archive, ask:

> Read the line containing “checkout timed out” from the checkout log.

Or run `node pi/contactsheet.mjs read <archive-id> --line 2 --count 1`. For an existing file, run `node pi/contactsheet.mjs index build.log`. From a source checkout, run `pnpm build` and use `pnpm --silent ctx` for the same commands.

## Share project decisions between agents

From the ContactSheet checkout, configure Codex and Claude Code for your project:

```sh
pnpm build
pnpm --silent ctx setup /path/to/project
```

Setup registers ContactSheet in the project's `.codex/config.toml` and `.mcp.json` and reports both files and their shared archive, `.context/archive.sqlite` by default. Omit the directory to configure the current project. Use `--db` to select another archive. Relative database paths are resolved from the project directory. Setup preserves other server registrations and reports any conflicting ContactSheet entry for review. If Codex defines the entire `mcp_servers` map as an inline table, expand it to standard TOML tables before adding a new server.

Open both agents in the project and follow each client's normal trust and MCP approval prompts. If a separately installed ContactSheet plugin also appears, use the project registration for shared decisions. The generated paths are specific to this machine, so keep those entries local. For another client, `pnpm --silent ctx init --db /path/to/project/.context/archive.sqlite` prints the corresponding MCP configuration.

1. Archive the supporting output and find its evidence line with `context_search`.
2. In the first agent, call `context_decision_save` with a stable key such as `build-timeout`, the decision and rationale in `text`, the evidence's `archiveId` and `line`, and `expectedRevision: 0`.
3. In the second agent, use `context_decision_search` with a few keywords such as `build timeout`. It matches all words across the key and text of each current decision and returns the revision, an excerpt, and the evidence archive ID and line. Use `context_read` to cite the exact evidence or `context_decision_read` to see the full decision. Use `context_decision_list` to browse keys.
4. To revise a decision, read the current revision, then save the same key with that number as `expectedRevision` and the evidence for the new decision. If another agent saved a revision first, read it before retrying.
5. Read an older decision by passing its `revision` to `context_decision_read`. Use `context_read` with that revision's evidence archive ID and line to see the exact source.

Once a decision is saved, ask a fresh agent a question such as “Why did we change the CI build timeout?” The server guides the agent to look up the current decision and cite its archived evidence.

<a id="self-hosted-gemini-gateway"></a>

## Self-hosted model gateway

Start one local gateway per provider from the ContactSheet checkout. Use the same absolute database path for the gateway and the agent’s ContactSheet MCP tools so the agent can recover archived turns with `context_read`.

| Client | Provider | Example launch command |
| --- | --- | --- |
| Codex CLI | OpenAI Responses | `pnpm ctx gateway --provider openai --port 8788 --budget 32000 --db /path/to/archive.sqlite` |
| Claude Code | Anthropic Messages | `pnpm ctx gateway --provider anthropic --port 8789 --budget 32000 --db /path/to/archive.sqlite` |
| Gemini CLI | Gemini Developer API (default) | `pnpm ctx gateway --port 8787 --budget 32000 --db /path/to/archive.sqlite` |

Run `pnpm build` first. In a second terminal, start the client from the target project. These examples use provider API credentials. Choose a model your API account can access and a budget large enough for the client's instructions and tools.

**Codex CLI.** Add this provider table to `~/.codex/config.toml`, then launch `codex -c 'model_provider="contactsheet"' -m YOUR_API_MODEL` with `OPENAI_API_KEY` set. This selects the gateway for that invocation.

```toml
[model_providers.contactsheet]
name = "ContactSheet"
base_url = "http://127.0.0.1:8788/v1"
env_key = "OPENAI_API_KEY"
wire_api = "responses"
```

**Claude Code.** With `ANTHROPIC_API_KEY` set, launch `ANTHROPIC_BASE_URL=http://127.0.0.1:8789 claude`.

**Gemini CLI.** In Gemini API-key mode, launch `GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8787 gemini`.

**What to expect.** The gateway counts input with the selected provider before generation. Over budget, it archives eligible older plain-text assistant replies, substitutes retrieval IDs and counts again. Instructions, user messages, the active exchange, calls, results and signed thinking blocks stay intact. HTTP 413 means the protected context exceeds the budget. Codex uses HTTP Responses streaming and explicit client-managed history. Server-managed conversations, stored prompts and previous-response references are outside this adapter.

The listener binds to IPv4 loopback. The default upstream is the selected provider’s API. **The provider receives the original input for counting**, including history later compacted for generation. To run a fixture or compatible server, pass its HTTPS origin or loopback HTTP origin via `--upstream`; it must implement both generation and token counting.

Generation responses include `x-contactsheet-input-tokens` and `x-contactsheet-archived`. Gateway stderr reports counts and elapsed time. Provider output streams through unchanged, including any usage and cache metrics. [OpenAI input token counting](https://developers.openai.com/api/reference/cli/resources/responses/subresources/input_tokens/methods/count) · [Anthropic token counting](https://platform.claude.com/docs/en/api/typescript/beta/messages/count_tokens) · [Gemini token counting](https://ai.google.dev/api/tokens)

## Automatic build and test capture

```mermaid
flowchart TD
    A["Run a supported build or test"] --> B{"Output size"}
    B -->|"Up to 8,192 bytes by default"| C["Return original output"]
    B -->|"Larger log"| D["Archive locally in SQLite"]
    D --> E["Return preview and archive ID"]
    E --> F["Search for a diagnostic"]
    F --> G["Read original lines"]
    D -. "Indexing limit or failure" .-> H["Return private raw file path"]
```

Automatic capture returns up to 8,192 bytes verbatim. To keep more output inline, set `CONTACTSHEET_PASSTHROUGH_BYTES` in the process that launches the agent (maximum 8 MiB). Explicit `index` commands still archive small logs. Simple foreground commands such as `pnpm run build`, `npm test`, `pytest` and `cargo build` are eligible on Windows, macOS and Linux. On Windows, ContactSheet runs the build through CMD to combine stdout and stderr before PowerShell or Git Bash can reformat it. The capture command returns the build’s exit code. For manual capture from a Windows project folder, use:

```powershell
node "C:\path\to\contactsheet\pi\contactsheet.mjs" capture --run "npm test"
$LASTEXITCODE
```

For pipelines and compound commands on macOS or Linux, pipe the output into ContactSheet:

```sh
set -o pipefail
pnpm test 2>&1 | node /path/to/extracted-folder/pi/contactsheet.mjs index --source 'pnpm test' --session local
```

<details>
<summary><strong>Archive contents, limits and privacy</strong></summary>

The default archive is `.context/archive.sqlite`. Set `CONTEXT_DB` or pass `--db PATH` to choose another. The hook and MCP server must use the same archive. Its contents are plaintext and readable by every client connected to it. Use separate files to isolate projects.

CLI indexing returns a SHA-256 hash, source, session, timestamp, byte and line counts, and preview. Identical content and labels return the original receipt. Automatic capture combines stdout and stderr in write order. For output over 8 MiB or 100,000 lines, undecodable large output, or indexing failure, it returns a private raw file path beside the database. Keep the file for exact recovery.

</details>

## Measured improvement

In the 3,600-line failing-build fixture, the first reply identified the failure and preserved exit code 23. When the diagnostic on line 501 was missing from the preview, the agent could still search for its tag and read it.

![The first build reply used 652 of the original 178,862 bytes.](docs/benchmark-capture.svg)

| Task | Raw output | ContactSheet response | Fewer bytes |
| --- | ---: | ---: | ---: |
| Identify the build failure | 178,862 B | 652 B | **99.64%** |
| Also search for and read the omitted line | 178,862 B | 1,218 B total | **99.32%** |
| Read a short passing test run | 2,326 B | 2,326 B | 0% |

**When a lookup costs more.** In a separate live subscription test, each client identified a build failure and an earlier shipment reference in a 5,943-byte log. The benchmark pins the former 4,096-byte threshold to force retrieval. With the current default, ContactSheet returns this log in full. The raw run received the whole log. The capture run received a preview and had to search and read the archive. Both paths returned exact answers in all three matched pairs per client.

![Median input-token overhead on the 5,943-byte log fell from +146.35% to −0.02% for Codex and from +72.73% to 0.00% for Claude Code when the capture threshold rose from 4 to 8 KiB.](docs/benchmark-retrieval.svg)

| Client | Forced lookup (4 KiB): input / time vs. raw | Current default (8 KiB): input / time vs. raw |
| --- | ---: | ---: |
| Codex | +146.35% / +8.07 s | −0.02% / −0.41 s |
| Claude Code | +72.73% / +6.40 s | 0.00% / +0.45 s |

On the 8 KiB default rerun, all 12 chats gave the exact failure and shipment reference. Each ran one shell command and made zero archive lookups. The 5,943-byte log was returned byte-for-byte. Input cost matched raw output to within 0.02% on the paired medians; three pairs per client are too few to establish a speed difference.

Each column compares a separate live run with its own raw baseline. Percentages include cached input. After `pnpm build`, run `python3 scripts/benchmark-retrieval.py --current-default` for the shipping policy, or omit the flag to reproduce forced retrieval. The break-even size for larger logs remains unmeasured.

<details>
<summary><strong>Measurement conditions and coding-guidance comparison</strong></summary>

The Claude Code, Codex and Gemini hook tests each executed the same failing build once. Byte counts cover the receipt and, in the second row, both serialized MCP responses. They exclude prompts, requests and protocol framing. The searchable SQLite file occupied 987,136 bytes. Reading the whole log back into chat gives up the context saving. The passing-suite size varies with timing and runner formatting.

In a separate paired review on Apple silicon, both runs detected the two seeded queue-worker bugs and proposed fixes. The guided review also addressed a failed deletion after successful delivery.

![Both reviews found two defects. Total tokens fell from 2,620 to 1,801 with guidance.](docs/benchmark-guidance.svg)

| Same review task, fresh conversation | Defects found | Prompt tokens | Generated tokens | Total tokens |
| --- | ---: | ---: | ---: | ---: |
| Baseline review prompt | 2/2 | 188 | 2,432 | 2,620 |
| ContactSheet full policy + review workflow | 2/2 | 318 | 1,483 | 1,801 |

The guided run used **31.3% fewer total tokens** in this one pair. Broader effects on token use and defect detection remain unmeasured. To reproduce with LM Studio and the same installed model, run `pnpm build`, then `node scripts/benchmark-review.mjs lmstudio-community/Qwen3.8-27B-MLX-4bit`.

</details>

## Built-in coding guidance

Ask your agent to **review staged changes**, **audit the repository**, **list deferred shortcuts**, or **compare two benchmark runs**. The agent gets its workflow from `context_coding` and uses its own repository access. Skill-capable hosts also receive named skills for these workflows and help.

| Mode | What the agent focuses on |
| --- | --- |
| `lite` | Reuse existing code and verify the change concisely. |
| `full` (default) | Trace callers, stored data and failure paths. |
| `ultra` | First check whether configuration, deletion or an existing feature solves the task. |
| `off` | Disable coding guidance. |

Run `pnpm ctx coding` to see the current mode or `pnpm ctx coding lite` to change it. Agents sharing an archive share its setting. Set `CONTACTSHEET_CODING_LEVEL` to change the initial default. To print a workflow, run a command such as `pnpm ctx coding audit`.

<details>
<summary><strong>Compare runs or display a Claude Code session board</strong></summary>

**Measure a change.** Run the same acceptance checks against a baseline and a guided implementation. Save one JSON object per run, for example `{"task":"parser fix","passed":true,"lines":34,"seconds":120,"tokens":4100,"costUSD":0.04}`. Run `pnpm ctx compare baseline.json guided.json` for absolute and percentage differences. Only shared metrics are compared. A negative saving means the guided run used more.

**Claude Code session board.** Run `pnpm --silent ctx board config` from the checkout, optionally passing `--db /path/to/project/.context/archive.sqlite`. Merge the resulting statusLine entry into the Claude Code settings for that project. The display shows the coding level and usage supplied by Claude Code. Use `board off` or `board on` against the same archive to hide or restore it. To summarize historical JSONL transcripts, run `pnpm ctx board import --from /path/to/transcripts`. The archive stores per-session totals and identifiers. Reimporting refreshes those totals. `pnpm ctx board` displays the totals, with cost and API duration summed only from transcripts that report those values.

</details>

## Connect an agent

For manual MCP setup, run `pnpm --silent ctx init` and copy the printed `mcpServers` entry into the client. The command creates the project archive and prints absolute paths. Index large files through the CLI before their contents enter the conversation.

| Tool | Inputs | Result |
| --- | --- | --- |
| `context_index` | Text, optional source and session | Archive ID and preview |
| `context_search` | Query, optional ID and limit (1–50) | Ranked hits with source, line and excerpt |
| `context_read` | ID, optional line, count (1–200) and offset | Exact text and a cursor for the next page |
| `context_coding` | Optional level or action | Current policy or requested workflow |

<details>
<summary><strong>Manual hook setup for Claude Code, Codex and Gemini</strong></summary>

From the project you want to use with the agent, set `cli` to the absolute path of the built ContactSheet CLI. If you are working in the ContactSheet checkout itself, run:

```sh
cli="$PWD/apps/cli/dist/index.js"
```

In PowerShell, set `$cli = "C:\path\to\contactsheet\pi\contactsheet.mjs"` to the bundled CLI. Run `node $cli hook-config <host>` and `node $cli init` from the target project, then merge the printed settings as described below.

**Claude Code.** Launch one session with the hook and the archive tools:

```sh
claude --settings "$(node "$cli" hook-config claude)" --mcp-config "$(node "$cli" init)"
```

For persistent project setup, merge the generated hook group into `.claude/settings.local.json` and the MCP entry into `.mcp.json`. Choose one registration method per project.

**Codex CLI.** To register the MCP server from the ContactSheet checkout, run:

```sh
codex mcp add contactsheet -- "$(command -v node)" "$PWD/apps/cli/dist/index.js" serve --db "$PWD/.context/archive.sqlite"
```

For a project with no existing hooks file, create it with the following commands. The subshell protects an existing file from being overwritten.

```sh
mkdir -p .codex
(set -C; node "$cli" hook-config codex > .codex/hooks.json)
```

If the file already exists, run `node "$cli" hook-config codex` and append the generated group to its `hooks.PreToolUse` array. Register the archive in the same project's `.codex/config.toml` under `[mcp_servers.contactsheet]`, using the `command` and `args` from `node "$cli" init`. An existing registration for the same archive also works. Open Codex in the trusted project and review the hook in `/hooks`. A new session picks up the configuration.

**Gemini CLI.** From the target project, generate its workspace settings using the built CLI path set above. This includes both the `BeforeTool` hook for `run_shell_command` and the ContactSheet MCP server. Both use the same absolute archive path.

```sh
mkdir -p .gemini
(set -C; node "$cli" hook-config gemini > .gemini/settings.json)
```

If settings already exist, print the configuration with `node "$cli" hook-config gemini`, append the generated group to `hooks.BeforeTool`, and merge `mcpServers.contactsheet`. Start Gemini CLI in the trusted workspace and check the hook with `/hooks panel` and the archive tools with `/mcp`. Ask Gemini to run a test and search the captured log for a diagnostic. Gemini applies its command permissions to the resulting capture pipeline. In headless sessions the applicable policy must permit that pipeline, including output redirection. Background shell calls follow Gemini’s ordinary execution path.

[Claude Code hooks](https://code.claude.com/docs/en/hooks#pretooluse-decision-control) · [Codex hooks](https://learn.chatgpt.com/docs/hooks) · [Gemini CLI hooks](https://geminicli.com/docs/hooks/reference/)

</details>

## Verification

Run `pnpm test` to build the packages and exercise capture, search, exact reads, coding guidance and plugin integration. A separate 3,001-line fixture checks that all five seeded failures appear in the preview and that paged reads reconstruct every line.

[Architecture and limits](ARCHITECTURE.md) · [MIT license](LICENSE)
