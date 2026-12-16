<div align="center">
  <img src="packages/view/public/chef.svg" alt="yes-chef logo" width="88" />
  <h1>yes-chef</h1>
  <h3>A chef shouldn't have to chase down the cooks.</h3>
  <p>
    Stop hunting for agents across projects and worktrees.<br />
    Each issue, PR, or message is an order. Your agents follow the recipe.<br />
    When they need your judgment, they stop and ask. <em>“Chef, I may have overdone the salt.”</em>
  </p>
  <p>
    <a href="#quick-start">Quick Start</a> ·
    <a href="#features">Features</a> ·
    <a href="#usage">Usage</a> ·
    <a href="#limitations--roadmap">Roadmap</a> ·
    <a href="#docs">Docs</a> ·
    <a href="#license">License</a>
  </p>
  <p><a href="README.md">English</a> · <a href="README.ko.md">한국어</a></p>
</div>

<p align="center"><img src="docs/assets/readme/hero.gif" alt="A task moves through a workflow, pauses for a question, then resumes after the user answers" width="960" /></p>

yes-chef is a **local workflow engine** that lets you see what your agents are doing and step in when they need you.

---

## Why yes-chef?

> “Which tab was working on issue #412? It's been quiet for a while. Oh, it's waiting for my approval.”

yes-chef tracks each issue, pull request, or message as a **task**.

### 1. Agents use their own tools

Your agents work directly with Git and other tools. yes-chef tracks how far each task has progressed and where it needs your input.

### 2. Every agent checks back in

An agent hands off its result or pauses to ask you a question. If it exits without either, the engine stops the task and tells you.

### 3. One order board for all your tasks

See which tasks need an answer or approval, even when several are running at once. Open a notification to jump straight to the conversation.

### 4. Write the recipe once

Define the steps and conditions in a workflow. The engine chooses the next step so each agent can focus on its assignment.

---

## Features

<table>
<tr>
<td width="50%" valign="top">

### Live workflow

See where each task is running and which step needs attention.

</td>
<td width="50%" valign="top">

<img src="docs/assets/readme/workflow-live.gif" alt="A task advances to the next node and a completed task moves to history" width="100%" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Questions in context

Answer a question in the task conversation or the workflow assistant to continue the same session. Pick an option or type your own answer, then select **Send answers**.

</td>
<td width="50%" valign="top">

<img src="docs/assets/readme/task-question.gif" alt="An agent asks a question and continues after the user selects an answer" width="100%" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Approvals and reviews

In a mode that requires approval, you can allow or deny a command before it runs. Enable **Request review on completion** to inspect a node’s output before selecting **Proceed**.

</td>
<td width="50%" valign="top">

<img src="docs/assets/readme/task-review.gif" alt="Approving a command and reviewing the output before the next step" width="100%" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Dashboard and sidebar

Tasks that need your attention appear first. Filter by workflow or search for a task in the sidebar.

</td>
<td width="50%" valign="top">

<img src="docs/assets/readme/dashboard.gif" alt="Filtering the dashboard by workflow and opening a task conversation" width="100%" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Workflow editor

Connect agents, plugins, user inputs, conditions, switches, and end nodes in execution order. Type `@` in a prompt to insert the output of an earlier step.

</td>
<td width="50%" valign="top">

<img src="docs/assets/readme/editor.gif" alt="Connecting nodes and inserting a previous node’s output into a prompt" width="100%" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Session reuse

Start a code review in a fresh session, then apply the feedback in the original implementation session. Choose the same agent and model and select the earlier node whose session you want to reuse.

</td>
<td width="50%" valign="top">

<img src="docs/assets/readme/session-reuse.gif" alt="Two nodes share a color after session reuse is enabled" width="100%" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Triggers

Enter a task, pick an item from a list, run on a schedule, or call the CLI. The start block creates one task per item or groups the items from a single trigger into one task.

Search the list by title, issue key, or status. **Select all results** applies to matching items and keeps earlier selections outside the search results.

</td>
<td width="50%" valign="top">

<img src="docs/assets/readme/trigger-list.gif" alt="Refreshing a list of open pull requests and selecting one to start a task" width="100%" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Workflow assistant

Describe what you want to automate. The assistant can create a workflow or edit an existing one in the conversation.

</td>
<td width="50%" valign="top">

<img src="docs/assets/readme/assistant.gif" alt="The assistant creates a workflow and a profile, then opens the workflow graph" width="100%" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Interactive responses with A2UI

Answer questions with buttons and forms, or step through a diagram that explains a complex process.

</td>
<td width="50%" valign="top">

<img src="docs/assets/readme/a2ui-flow.gif" alt="An animated flow diagram followed by a Mermaid diagram in an agent response" width="100%" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Plugins

The app ships with `chef-core`. Open **Plugins** to install [Telegram](https://github.com/argon1025/yes-chef-plugins/blob/main/plugins/telegram/README.md) from the [official marketplace](https://github.com/argon1025/yes-chef-plugins). The demo shows the earlier built-in version. Installing from the marketplace preserves your profiles and node names.

Open **Settings → Plugin stores → Add store** and enter a name and an HTTPS Git URL. The default branch must contain a [store index.json](https://github.com/argon1025/yes-chef-plugins/blob/main/index.json) at the root. Private repositories use local Git credentials.

You can rename a store you added. Removing it keeps installed plugins and their settings. Add the same repository again to resume updates.

Stores require Git. Plugins run with your user permissions. Check the source and version before installing.

</td>
<td width="50%" valign="top">

<img src="docs/assets/readme/plugin-telegram.gif" alt="Inspecting Telegram nodes and testing a bot connection in the plugin profile" width="100%" />

</td>
</tr>
</table>

---

## Supported Agents

yes-chef supports **Claude** and **Codex**. Install only the CLI you plan to use. To add another CLI, implement and register an [`AgentAdapter`](AGENT.md#extension-points).

### Authentication and usage

- **Sign in** using your local Claude Code CLI (`claude`) or Codex CLI (`codex`). yes-chef does not collect or store a separate copy of your agent login tokens or API keys.
- **Claude** runs through the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview). Review [Anthropic’s authentication and usage terms](https://code.claude.com/docs/en/legal-and-compliance).
- **Billing** follows the account configured in the CLI. Requests may count toward a subscription limit or incur charges on the account that issued the API key.
- **Scheduled runs** count toward usage whenever they call an agent. Asking an agent to fetch a list can incur costs even when it finds no new tasks.

---

## Quick Start

yes-chef 0.0.2 is a beta release. Download the macOS installer from [Releases](https://github.com/argon1025/yes-chef/releases/latest). If you prefer not to use the installer, build and run yes-chef from source as shown below.

The app is not signed with an Apple developer certificate or notarized, so macOS blocks the first launch and says Apple could not verify that it is free of malware. To open it:

1. Move **Yes Chef** to Applications and open it. When the warning appears, select **Done**, not **Move to Trash**.
2. Open **System Settings → Privacy & Security** and scroll down to **Security**.
3. Select **Open Anyway** next to the message about Yes Chef, then confirm with your password or Touch ID.

> [!WARNING]
> By default, workflow agent nodes skip approval for commands and file changes. Codex also runs without a sandbox. Run only trusted workflows. Check **Run settings → Permissions and session** before the first run.

To run from source, you need Node.js 24 or later and pnpm 10.16 or later. To use an agent, put its [authenticated CLI](#authentication-and-usage) on your `PATH`. You can check agent status in **Settings**.

Choose an agent and model for each agent node. The app keeps your selection across installation and login changes. Nodes can share a session only when both selections match. Codex requires a CLI with App Server and dynamic tool support.

```sh
git clone https://github.com/argon1025/yes-chef.git
cd yes-chef
pnpm install --frozen-lockfile
pnpm dev  # Builds the CLI and starts the engine and the web UI
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). On first launch, select **설정 → 언어 → English** to switch the interface and notifications to English. The CLI and built-in agent instructions always use English. The demos above use Korean. See [local development](AGENT.md#local-development) to change ports or the release repository.

1. On the dashboard, select **Create with assistant** or **Add workflow**. Include a direct trigger for this example.
   - Try “Create a workflow that reviews a PR and applies the feedback if I’m the author.”
2. Open the workflow, select **Direct trigger**, and submit the input to start a task.
3. Answer questions in the task conversation. If a node requests a review, inspect the result and select **Proceed**.

---

## Usage

### Organize your workflows

- **Themes** can be previewed in Settings. Use the moon or sun at the bottom of the sidebar to switch between dark and light themes.
- **Workflow icons** appear next to the name in the editor. Select the icon to change its shape and color, then save the workflow.
- **Groups** are optional. Create a folder in the sidebar and drag a workflow into it, or use the row menu. Moving a workflow out of a group keeps the workflow and its history.

### Task conversations

Open a task to see its current step, inputs, conversation, and output. Select a previous step or run on the left to review earlier attempts.

- **Proceed** advances a reviewed step or completes the task after the last step.
- **Restarting the app** restores task state. You decide when to resume polling or start the next step.
- **Pause task** lets you enter an optional note before confirming. The saved note is read-only and stays in the run history after you resume.
- **Resume task** uses the saved session or polling state. If neither is available, the app asks before restarting the node.
- **Rerun node** starts the node again with its current settings. It may repeat external requests.
- **Close task** permanently ends the task with an optional note. Task history shows the outcome and note.

### Input, branching, and completion

- **User input** waits for free text or one choice. Use variables in the question and initial text. The answer is a string that later nodes can use.
- **Switch** follows one path. It matches strings and numbers exactly and uses the required default path when no value matches. You can generate cases from choices or enum values.
- **End** records success or failure with an optional note that can include variables. A path without an explicit end still completes successfully.

### Chef's Tools

- **Wait** (`chef-core/wait`) keeps the task running for a duration or until a specific time. Enter a positive whole number of seconds (default), minutes, hours, or days. For a specific time, use local time (`2027-01-25T18:00`) or include an offset (`2027-01-25T18:00+09:00`). After restarting the app, select **Resume task** to continue using the original deadline.
- **List files in a folder** (`chef-core/files`) is a data source for manual and Cron triggers. Choose a folder, optional extensions, and whether to include subfolders. It skips names starting with a dot and symbolic links. It returns `item.path`, `item.relativePath`, `item.name`, `item.size` (bytes), and `item.modifiedAt` without reading file contents.
- **Save file** (`chef-core/write-file`) writes multiline UTF-8 text to the task workspace. Use `@` to insert variables into the content. Enter a file name without a directory. Saving to the workflow shared folder and overwriting existing files are separate options. An existing file causes an error by default. Later nodes can reference `path`, `name`, and `size`.

For new items only, Cron saves a baseline on the first successful check. Later checks start tasks for new paths. Enable **Treat modified files as new** to include modification time and size in the comparison.

### Built-in variables

In the editor, type `@` or select **Insert variable → Built-in variables**. You can use these variables in agent prompts, plugin inputs, and conditions from the first node onward. Search by label or variable name, such as `$today`.

- **Task workspace** is the working directory shared by the nodes of one task. Agents run here.
- **Workflow shared folder** is available to every task in the same workflow. Use it for shared resources such as project guidelines.

The editor displays variables as chips. A saved prompt looks like this.

```json
{
  "prompt": {
    "template": "Read {{$workflow.shared}}/guide.md and write your report to {{$task.workspace}}/report-{{$today}}.md."
  }
}
```

Paths in external notifications reveal the absolute path on your computer.

### Local data

The default data directory is `~/.yes-chef`. Set `YES_CHEF_HOME` to change it. Closing a task or rerunning a node keeps its files. Deleting a workflow removes its tasks, history, task workspaces, and shared folder.

- **User plugins** go in `plugins/<plugin-id>/package/` under the data directory. Reload plugins in the app. A built-in plugin takes precedence if the IDs match.
- **Profile secrets** use OS encryption when available in the desktop app. If encryption is unavailable at startup, the app warns you and stores secrets in plain text. The standalone Node.js engine and plugin `store.json` files also use plain text.

### CLI

Select **Link to PATH** in Settings to run `yes-chef` in a terminal. Task agents and the workflow assistant receive the command path automatically.

```sh
yes-chef --help
yes-chef workflows
yes-chef tasks --status action-required
```

Run `yes-chef help` for the commands available in your session. Help works offline. Keep the app running to query data or start tasks. `yes-chef trigger` starts a real task and requires a CLI trigger on the workflow.

- **Active workflow nodes** can use `yes-chef context` for position, progress and folders, `context --map` for the graph and completed path, and `context --output` for the output schema and references. `yes-chef task --result <node>` reads one result from the current task.
- **The workflow assistant** can check models and permissions with `yes-chef agents`. Run `yes-chef help workflow validate` to see how to check a definition without saving or running it.

---

## Limitations & Roadmap

### Not available yet

- Cycles such as review, revise, and review again
- Webhook and socket listeners
- Installing plugins from a URL and OAuth plugins
- Code signing and automatic installation
- Pausing, resuming, and closing tasks from the CLI

### Outside the current scope

- Running nodes in parallel within a single task
- A background daemon
- Managing Git operations in the engine
- Skipping nodes

### Trust boundaries

- The local API listens on `127.0.0.1` without authentication.
- Plugins run in the app process with your user permissions.

---

## Docs

[Architecture and development](AGENT.md) · [Desktop builds](packages/desktop/README.md) · [Official plugin marketplace](https://github.com/argon1025/yes-chef-plugins)

## License

The yes-chef source and built-in plugin are available under the [MIT License](LICENSE). External libraries, agent CLIs, and marketplace plugins have [their own licenses and terms](THIRD_PARTY_NOTICES.md).
