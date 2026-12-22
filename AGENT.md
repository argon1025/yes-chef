# yes-chef code guide

yes-chef runs workflows locally. A **workflow** defines the graph. Each **task** executes that workflow with its own input and state. A **run** records one attempt at a node. The engine owns task state and decides what runs next. Agents use their own tools, plugins provide actions and data sources, and users can intervene in a task.

## Code language

Write code and comments in English regardless of the language the user speaks. Use English for identifiers, JSDoc, test names, general test fixtures, logs, and default messages. Keep translations and language-specific documentation in their target language. Use non-English test data when a test checks localization or language-specific behavior.

## Architecture

```text
Node.js or Electron → startCore → createEngine → stores, agent adapters, plugins
React UI and CLI    → local HTTP → Hono routes → engine operations
React Query cache   ← /api/stream (SSE)       ← engine events
```

| Package    | Responsibility                                                                          | Start here                                                                                                                                 |
| ---------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `workflow` | Define the shared graph, file output schema and template syntax                         | [Definition](packages/workflow/src/definition.ts) · [Graph](packages/workflow/src/graph.ts)                                                |
| `core`     | Wire dependencies, run workflows, persist state, serve the API                          | [Host](packages/core/src/core.ts) · [Engine](packages/core/src/engine/engine.ts) · [HTTP](packages/core/src/http/app.ts)                   |
| `view`     | Render the dashboard, editor, task conversations, and settings                          | [Routes](packages/view/src/app/RouteView.tsx) · [Data access](packages/view/src/api/index.ts) · [Graph](packages/view/src/graph/README.md) |
| `cli`      | Parse commands and call the running engine                                              | [Commands](packages/cli/src/run.ts) · [Connection settings](packages/cli/src/config.ts)                                                    |
| `desktop`  | Host Core in Electron and provide OS notifications, secret storage, and packaged assets | [Main process](packages/desktop/src/main.ts) · [Build and smoke test](packages/desktop/README.md)                                          |

[`startCore`](packages/core/src/core.ts) binds the loopback port before recovery, writes the CLI launcher, loads plugins and profiles, then starts the engine. HTTP requests wait for readiness. Close the returned host with `close()` so the server, scheduled work, and active runs shut down together.

## Follow a task

1. [Workflow validation](packages/core/src/workflow/validate.ts) checks the definition. [Trigger handling](packages/core/src/engine/tasks/create.ts) maps and validates inputs, groups items when requested, and persists a queued task.
2. [The node runner](packages/core/src/engine/tasks/run.ts) loads the [saved task plan](packages/core/src/engine/tasks/plan.ts), resolves references, and runs an [agent](packages/core/src/engine/tasks/agent.ts), a [plugin](packages/core/src/engine/tasks/plugin.ts), or a built-in step. User input waits for an answer, [branches](packages/core/src/nodes/condition.ts) select one edge, and end nodes set the task outcome.
3. [Declarations](packages/core/src/engine/tasks/declare.ts) and [user actions](packages/core/src/engine/tasks/actions.ts) determine when to ask, wait, retry, or advance. Agent adapters translate process events. Keep transition rules in the engine.
4. [The task store](packages/core/src/store/task-store.ts) separates the saved workflow, current state, run results, [workspace files](packages/core/src/store/workspace-files.ts), and display events. Check [record types](packages/core/src/records.ts) before changing any of them. [Recovery](packages/core/src/engine/tasks/recovery.ts) restores interrupted work without automatically repeating external calls or running the next node.

## Code boundaries

- **Workflow** — Core and View share the pure `@yes-chef/workflow` package. Keep it independent of platform, UI, and storage. A return edge must pass through user input. Rewind the active path on a repeat. Send only the latest feedback when reusing a session. A fresh session also gets the original request. Keep linked rounds and file versions available on demand.
- **API** — View and CLI import types only from [`@yes-chef/core/api`](packages/core/src/api-types.ts). Keep HTTP parsing and response mapping in `core/src/http`. Put execution rules in `core/src/engine` and inject OS capabilities through the host.
- **UI** — Compose screens in `RouteView`. Keep requests and cache updates in [`api`](packages/view/src/api), shared chat UI in [`conversation`](packages/view/src/conversation), and editor rules in [`workflow`](packages/view/src/workflow). [The event stream](packages/view/src/api/stream.ts) invalidates cached queries on reconnect.
- **Storage** — [Data paths](packages/core/src/config/paths.ts) default to `~/.yes-chef`. Use `$task.workspace` for task-specific files and `$workflow.shared` for files used across tasks in the same workflow. Treat prompts, event logs, and plugin data as potentially sensitive.
- **Files** — A task or conversation owns its `workspace`, so deleting the owner deletes its files. Sent files go to `attachments/`. A copy of each returned file goes to `output/{run ID}-{round}/`, wherever the agent saved the original. Records store workspace-relative paths, while agents and plugins receive absolute paths. Files sent with the task input reach every agent node and `$task.attachments`. Files sent with a message reach only that session. [Policy tests](packages/core/src/engine/file-policy.test.ts) define these rules.

## Extension points

- **Agent** — Implement [`AgentAdapter`](packages/core/src/agents/adapter.ts). Passing `CoreOptions.adapters` replaces the entire list. Use `[...createBuiltinAdapters(options), myAdapter]` to keep Claude and Codex.
- **Plugin** — Start with the [contract](packages/core/src/plugins/contract.ts) and [built-in tools](packages/core/plugins/chef-core). A user plugin lives in `$YES_CHEF_HOME/plugins/<id>/package/`. It runs with the user's permissions. Keep credentials out of `store.json`.
- **Language** — Update [language IDs](packages/core/src/languages.ts), [UI strings](packages/view/src/i18n), [schema labels](packages/view/src/screens/workflow-editor/schema-labels.ts), [desktop strings](packages/desktop/src/texts.ts), and plugin translations together. Desktop formats OS notifications when sending them.
- **Diagnostics** — Create a [Diagnostic](packages/core/src/errors.ts) at the failure site. Keep its code, English message and parameters in records, events and validation issues. Report field paths relative to the owning node, trigger or workflow. Throw `CoreError` for rejected operations. [HTTP and CLI](packages/core/src/api-types.ts) use `code` for the category and `reason` for the diagnostic code. [View](packages/view/src/i18n/diagnostics.ts) translates at render time.
- **Prompts** — Keep [agent instructions](packages/core/src/prompts/index.ts) in English and preserve user text. Put live state in [run context](packages/core/src/engine/tasks/context.ts) and command details in [node help](packages/core/src/agents/node-cli.ts) or [assistant help](packages/cli/src/help.ts).
- **Theme** — Register the theme in the [catalog](packages/view/src/theme/catalog.ts), add its [palette](packages/view/src/theme/palette.css), and translate its display name.

## Local development

Use the Node.js version in [`.node-version`](.node-version) and the pnpm version in [`package.json`](package.json). Run from the repository root in a POSIX shell.

```sh
pnpm install --frozen-lockfile
export YES_CHEF_HOME="$(mktemp -d)"
pnpm dev
```

Visit `http://127.0.0.1:5173`. The development server proxies the API to Core on port `4720`. Use the same `YES_CHEF_HOME` in a second terminal to run `"$YES_CHEF_HOME/bin/yes-chef" workflows`. A temporary home isolates app data but still uses your external CLI logins. Use mocks for tests.

The committed [`.env`](.env) contains public build defaults. [The generator](scripts/build-config.js) writes package-specific constants at install and build time. Restart development or rebuild after changing ports or the release repository. Keep private URLs and credentials out of this file. User stores in `config.json` (`pluginMarkets`) save only the name and HTTPS URL. The built-in store keeps the ID `official`. Other store IDs are SHA-256 hashes of the normalized repository URL without trailing slashes or a final `.git`. At runtime, `YES_CHEF_PLUGIN_MARKETS` replaces the entire market list and disables editing without changing the saved stores. Use `[]` to disable markets.

## Verification

```sh
pnpm typecheck
pnpm lint
pnpm test
```

[Architecture tests](test/architecture.test.js) enforce import boundaries. [Contract tests](test/contracts.test.js) compare shared behavior across Core and View. For recovery changes, cover shutdown after an agent declares a result or question and during plugin polling. For host or resource changes, run the [desktop smoke test](packages/desktop/README.md#smoke-test).

For prompt or CLI changes, run `pnpm test:prompts` and replay the affected [prompt scenarios](test/prompts/README.ko.md) with `pnpm simulate:prompts`.

For the optional Telegram contract tests, install the [marketplace plugin](https://github.com/argon1025/yes-chef-plugins/tree/main/plugins/telegram) in an isolated home and run `YES_CHEF_TEST_PLUGINS="$YES_CHEF_HOME/plugins" pnpm test`. The tests mock the Bot API.

Keep [English](README.md) and [Korean](README.ko.md) user instructions in sync. Check UI labels against the matching dictionary and verify local links after moving files.
