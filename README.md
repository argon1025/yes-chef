<div align="center">
  <img src="packages/view/public/chef.svg" alt="yes-chef logo" width="88" />
  <h1>yes-chef</h1>
  <p>
    Stop hunting for agents across projects and worktrees.<br />
    Each issue, PR, or message is an order. Your agents follow the recipe.<br />
    When they need your judgment, they stop and ask. <em>“Chef, I may have overdone the salt.”</em>
  </p>
  <p>
    <a href="#features">Features</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="#docs">Docs</a>
  </p>
  <p><a href="README.md">English</a> · <a href="README.ko.md">한국어</a></p>
</div>

yes-chef is a **local workflow engine** for managing multiple agents in one place.

![Select a line in the release notes, request instructions for exporting a CSV, then finish the review with the updated draft from round 2](docs/assets/readme/hero.gif)

## Features

<details>
<summary><strong>Dashboard</strong> · Track tasks and approvals</summary>

![Dashboard with tasks awaiting a reply or permission, running tasks, and recent outcomes by workflow](docs/assets/readme/dashboard.png)

![Pull requests in one workflow, with a node filter, title search, and the status of each task](docs/assets/readme/workflow-tasks.png)

</details>

<details>
<summary><strong>Chat</strong> · Reply and approve tool requests</summary>

![Choose CSV and PDF on a question card, send the answer, and watch the agent continue](docs/assets/readme/task-question.gif)

![Play a four-step diagram that traces a report export through the API, cache, and storage](docs/assets/readme/a2ui-flow.gif)

</details>

<details>
<summary><strong>Review round</strong> · Mark what to change</summary>

Send feedback to repeat the selected steps. Finish the review to pass the latest results to the next step.

![Mark the poster title and pin the closing time, then hover over a pin to read one of the two comments](docs/assets/readme/task-review.gif)

</details>

<details>
<summary><strong>Compose result</strong> · Choose what to keep</summary>

Combine text and files from different steps or rounds in a format you define. No review step is required.

![Pick a poster from round 2 and a cover from a different step in round 1, add the caption from round 2, and confirm the post](docs/assets/readme/result-compose.gif)

</details>

<details>
<summary><strong>Workflows</strong> · Build in chat or in the editor</summary>

![The assistant creates a release notes workflow from a short request and opens it on the graph](docs/assets/readme/assistant.gif)

![Reuse the writing session for revisions, then make releaseNotes a required text field in the final JSON object](docs/assets/readme/editor.gif)

</details>

<details>
<summary><strong>Files</strong> · Choose, drop or paste</summary>

Choose or drop files, or paste images, in assistant chats, messages to a running agent, and manual task forms. Each request accepts up to 50 MB. Deleting the chat or task also deletes its attachments.

</details>

<details>
<summary><strong>Agents</strong> · Assign roles and reuse sessions</summary>

![One pull request waits for a reply while another moves from code review to test coverage](docs/assets/readme/workflow-live.gif)

![After an independent review, the Apply feedback node reuses the Implement fix session](docs/assets/readme/session-reuse.gif)

</details>

<details>
<summary><strong>Triggers</strong> · Lists, schedules, and the CLI</summary>

![Refresh a folder listing, search for export, select two matches, and create one task](docs/assets/readme/trigger-list.gif)

</details>

<details>
<summary><strong>Plugins</strong> · Connect Slack and Telegram</summary>

![Select Telegram in the official store, confirm installation, and open the installed plugin’s nodes](docs/assets/readme/plugin-telegram.gif)

</details>

## Quick start

Install and sign in to your agent CLI (`claude` or `codex`).

- **macOS** Download the DMG for your Mac from [v0.0.4 beta](https://github.com/argon1025/yes-chef/releases/tag/v0.0.4) and drag Yes Chef to Applications.
- **From source** Install Node.js 24+ and pnpm 10.16+, then run the commands below.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the app or the [development server](http://127.0.0.1:5173). Switch to English under **설정 → 언어 → English**, then choose **Create with assistant** on the dashboard and describe what to automate.

> Create a workflow that drafts release notes. Revise the draft whenever I request changes. When I finish the review, use the latest draft as the final result.

> [!WARNING]
> By default, agents can run commands and change files without approval. Codex also runs without a sandbox. Check **Run settings → Permissions and session** before running a workflow.

<details>
<summary>Installation, usage, and permissions</summary>

- **Updates** Beta versions may be incompatible with earlier data. Finish open tasks, quit the app, and back up your data folder (by default, `~/.yes-chef`) before upgrading.
- **macOS** The app lacks an Apple Developer ID signature and notarization. See [Apple’s guidance](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac) if macOS blocks it.
- **Agent CLIs** must be on your `PATH`. Claude uses the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) under [Anthropic’s terms](https://code.claude.com/docs/en/legal-and-compliance). Codex requires a CLI with App Server and dynamic tool support.
- **Usage** counts toward your CLI account’s plan or API bill, including scheduled agent calls.
- **Plugins** run with your user permissions. Install only plugins you trust.
- **The local API** accepts requests on `127.0.0.1` without authentication. Running from source stores profile secrets in plain text.

</details>

## Docs

[Development guide](AGENT.md) · [Desktop builds](packages/desktop/README.md) · [Plugin store](https://github.com/argon1025/yes-chef-plugins)

[MIT License](LICENSE) · [Third-party licenses and terms](THIRD_PARTY_NOTICES.md)
