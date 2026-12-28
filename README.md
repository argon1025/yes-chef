<div align="center">
  <img src="packages/view/public/chef.svg" alt="yes-chef logo" width="88" />
  <h1>yes-chef</h1>
  <p>
    A local workflow engine for Claude Code and Codex.<br />
    Define workflows, run tasks in parallel, and manage them in one place.
  </p>
  <p>
    <a href="#features">Features</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="#docs">Docs</a>
  </p>
  <p><a href="README.md">English</a> · <a href="README.ko.md">한국어</a></p>
</div>

![A reviewer requests CSV export instructions and checks the revised release notes](docs/assets/readme/hero.gif)

## Features

<details>
<summary><strong>Workflows</strong> · Steps, branches, and loops</summary>

Create a workflow by describing it to the assistant or connecting nodes in the editor.

![A release notes workflow created by the assistant](docs/assets/readme/assistant.gif)

![Review loop settings and a required field in the final output](docs/assets/readme/editor.gif)

</details>

<details>
<summary><strong>Workflow sharing</strong> · Export and import a JSON file</summary>

Choose **Share workflow** in the workflow details to download a JSON file. The optional description appears only in the shared file. Sharing supports built-in plugins and plugins installed from the official store.

- **Editor** — Choose **Workflows + → Import from file** in the sidebar. If a plugin or profile is missing, follow the link to set it up, then select the file again. Choose **Open in editor**, select local profiles, review node settings, and save as a new workflow.
- **Workflow assistant** — Attach the file and ask to import it. The assistant guides you through plugin installation, profile selection, and node settings. Enter tokens in the app’s profile form. Reply when setup is complete so the assistant can recheck dependencies and confirm changes with you before saving. Canceling leaves installed plugins and new profiles in place.

> The file excludes profiles, stored credentials, run history, and task files. Tokens, paths, channel IDs, and other values typed directly into prompts or settings remain in the file. Check for sensitive values before exporting. Review permissions, destinations, and schedules before saving. Schedules become active on save.

</details>

<details>
<summary><strong>Tasks</strong> · Run, retry, or stop</summary>

Review several pull requests in parallel. Open a task from the sidebar to check a pending request or follow a running or queued review.

In **History**, each row shows the outcome, finish time, and duration. When the agent reports token usage, the number on the right shows the task total (`12.3k` means about 12,300 tokens).

A review suggestion opens above the run and edit buttons when you send an extra instruction during a run, rerun a node, request a second revision in the same loop, or encounter a failed step. Starting a task or answering a question does not count. The icon stays hidden until there is qualifying activity. After dismissing the suggestion, select ✨ beside the title to expand it again. It reopens automatically on the next qualifying event. Saving the workflow hides the previous suggestion and icon. Earlier tasks stay in History. Only tasks started on the saved revision can prompt a new review.

**Find improvements in run history →** opens an editable draft with the workflow selected. Agent usage starts when you send it. Asking the assistant to improve a named workflow starts the same review. Once the assistant fetches the review, the server blocks saves and runs from that chat for the rest of the turn.

The assistant favors small edits that preserve behavior. For a split or a change to triggers, inputs, outputs, or approvals, it asks whether to edit the original or add a separate workflow unless you already chose. Choosing a destination still requires separate approval to save.

![Three pull requests at different stages of the same workflow](docs/assets/readme/workflow-tasks.png)

![Live PR reviews, messages for each step, and test results from a completed task](docs/assets/readme/workflow-live.gif)

</details>

<details>
<summary><strong>Dashboard</strong> · Progress and run history</summary>

See active tasks and pending requests in one place and filter results by date, workflow, and outcome.

![Dashboard with active tasks, pending requests, and recent results](docs/assets/readme/dashboard.png)

![Daily task counts and failed runs in the PR review workflow](docs/assets/readme/activity.gif)

</details>

<details>
<summary><strong>Agents</strong> · Roles and session reuse</summary>

After Claude implements a fix and Codex reviews it, Claude can resume the original session to revise the code.

![Claude resumes its implementation session to address feedback from Codex](docs/assets/readme/session-reuse.gif)

</details>

<details>
<summary><strong>Triggers</strong> · Direct input, list selection, Cron, and CLI</summary>

A workflow can have multiple triggers. Each trigger uses one method. **Run now** lists manual input and list selection triggers by node name.

In the start block, enter default text or expand a JSON property in the structure editor to set its default. For a field with options, add the options first and then choose one as the default. Edit a prefilled value in the manual form to show **Restore default** for that field.

When a trigger supplies multiple items, **Per item** creates a separate task for each. **Batch** passes all items to a single task as an array. Each manual submission counts as one item, including multiline text and JSON arrays.

When registering a workflow with `yes-chef workflow save < workflow.json`, put defaults on individual fields under `input.properties`, for example `"limit": {"type": "integer", "default": 5}`. Leave numbers and booleans unquoted. For plain text, omit `input` and set `ui.manualText`. Cron and `yes-chef trigger` use the input supplied at run time.

Cron nodes show the last and next runs. Hover over a run to see how many tasks it created or why it failed. You can skip the next run, pause for a set period, or pause until you resume.

By default, each scheduled list uses its first fetch as a baseline and processes only new items. Each trigger checks its own history for duplicates. A pause prevents new fetches and lets any fetch in progress finish.

A validation error blocks new tasks and list fetches for the entire workflow. Warnings alone allow runs. The error panel can open an editable repair request in the workflow assistant.

![A release notes request with a Markdown change list attached](docs/assets/readme/attachments.gif)

![Two matching files from a folder listing grouped into one task](docs/assets/readme/trigger-list.gif)

</details>

<details>
<summary><strong>Notifications</strong> · Questions and approvals</summary>

Get notified when an agent asks a question or requests permission to use a tool, then respond in the task chat.

![A notification about test coverage and the agent continuing after a reply](docs/assets/readme/task-question.gif)

</details>

<details>
<summary><strong>Review</strong> · Revisions and final results</summary>

Comment on text or images and combine results from different rounds into a final version.

![Comments on the poster title and closing time](docs/assets/readme/task-review.gif)

![A post with a poster and caption from round 2 and a cover from round 1](docs/assets/readme/result-compose.gif)

</details>

<details>
<summary><strong>Plugins</strong> · Slack and Telegram</summary>

**Plugin stores** lists plugins from all configured stores. Filter by store or search English and Korean names, IDs, and descriptions. Matches in names and IDs appear first.

A Telegram bot can ask a question and pass the reply to the next workflow step.

![Input and output fields for the Telegram Ask and wait node](docs/assets/readme/plugin-telegram.gif)

</details>

## Quick start

> [!WARNING]
> Beta releases do not guarantee backward compatibility. An update may drop support for workflows created in earlier versions.

Install and sign in to your agent CLI (`claude` or `codex`).

- **macOS** Download the DMG for your Mac from [the latest release](https://github.com/argon1025/yes-chef/releases/latest) and drag Yes Chef to Applications.
- **From source** Install Node.js 24+ and pnpm 10.16+, then run the commands below.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the app or the [development server](http://127.0.0.1:5173). Switch to English under **설정 → 언어 → English**. Select **Create with assistant** on the empty dashboard or **Workflow assistant** in the sidebar.

> Create a workflow for product updates. Draft release notes from my change list, then revise them until I approve. Use the approved draft as the final result.

When the assistant or a task agent asks a question with numbered options, select an answer and send it. Expand a group of tool calls or status changes to see individual events. **Copy reply** copies the original Markdown.

Select a **Reasoning effort** level supported by the model in assistant chats, workflow agent nodes, and agent-backed lists. **Default** omits `effort` and lets the agent CLI use its own settings. Changes during a chat take effect on the next run. In workflow JSON, use a value from that model’s `models[].efforts` in `yes-chef agents` or omit `effort`.

When Codex requests approval for an MCP tool call, review the tool and its arguments in the chat or task and select **Allow** or **Deny**. Each decision applies only to that call. List refreshes run without an interactive prompt and decline requests that need approval.

Mermaid code blocks appear as diagrams in conversations. Workflow diagrams with step types use the editor’s node cards and colors. Use **View source** or **View diagram** next to **Copy code** to switch views. Both views copy the same Mermaid source.

The assistant asks one question at a time, starting with the decision that most affects the design. It skips permissions and destinations you already specified. When a live test would help, it proposes the input and expected effects and proceeds within your approval. Relative file links in replies open in the chat preview.

Validation and saving require `ui.icon.name` and `ui.icon.color`. See `yes-chef workflow schema` for supported values. Older workflows and task plans without icons use the default icon on read.

| CLI command                                   | Output                                                          |
| --------------------------------------------- | --------------------------------------------------------------- |
| `yes-chef workflow summary <id>`              | Triggers, start node, nodes and connections                     |
| `yes-chef workflow <id> --review`             | Current definition and summary of recent runs                   |
| `yes-chef workflow <id>`                      | Full definition and validation results                          |
| `yes-chef workflow validate < workflow.json`  | Errors and warnings without saving                              |
| `yes-chef workflow save [id] < workflow.json` | Validates and saves in one call, returning only `{ "id": "…" }` |

CLI saves stop before writing on any error or warning. Unsupported permission IDs for a registered agent are validation errors. A task agent receives top-level input fields rendered directly in its prompt once, with remaining fields in the automatic input section.

Run `yes-chef help workflow` for examples of approval and revision loops, separate preparation and delivery steps, conditional routing, and processing items individually or as a batch.

> [!WARNING]
> By default, agents can run commands and change files without approval. Codex also runs without a sandbox. Check **Run settings → Permissions and session** before running a workflow.

<details>
<summary>Installation, usage, and permissions</summary>

- **macOS** The app lacks an Apple Developer ID signature and notarization. See [Apple’s guidance](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac) if macOS blocks it.
- **Notifications** Each window keeps the latest 100 notifications in memory. Reloading or closing the window clears the list. The desktop app also requests system notifications when supported.
- **Attachments** Manual requests, assistant chats, and task messages accept up to 50 MB per request. Deleting a task or chat also deletes its attachments.
- **Agent CLIs** must be on your `PATH`. Claude uses the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) under [Anthropic’s terms](https://code.claude.com/docs/en/legal-and-compliance). Codex requires a CLI with App Server and dynamic tool support.
- **Usage** counts toward your CLI account’s plan or API bill, including scheduled agent calls. The bottom bar shows remaining quotas when available.
- **Plugins** run with your user permissions. Install only plugins you trust.
- **The local API** accepts requests on `127.0.0.1` without authentication. Running from source stores profile secrets in plain text.

</details>

## Docs

[Development guide](AGENT.md) · [Desktop builds](packages/desktop/README.md) · [Plugin store](https://github.com/argon1025/yes-chef-plugins)

[MIT License](LICENSE) · [Third-party licenses and terms](THIRD_PARTY_NOTICES.md)
