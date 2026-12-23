// Shared by the engine and both adapters. The build emits the same contract for the standalone CLI.
const scope = {
  RUN_ID_ENV: 'YES_CHEF_RUN_ID',
  RUN_KIND_ENV: 'YES_CHEF_RUN_KIND',
  CHAT_ID_ENV: 'YES_CHEF_CHAT_ID',
  API_URL_ENV: 'YES_CHEF_API_URL',
} as const;
export const { RUN_ID_ENV, RUN_KIND_ENV, CHAT_ID_ENV, API_URL_ENV } = scope;

const help = [
  { args: ['help'], access: 'read', summary: 'List commands.' },
  { args: ['help', '<command>'], access: 'read', summary: 'Usage and examples.' },
] as const;

const task = [
  ...help,
  {
    args: ['context'],
    access: 'read',
    summary: 'Task, progress, node, round, session and folders.',
    detail:
      'paths.workspace is the working directory for this task. paths.shared spans tasks in this workflow. Progress counts the longest remaining branch.',
  },
  {
    args: ['context', '--map'],
    access: 'read',
    summary: 'Workflow graph and actual path.',
    detail:
      'The graph is fixed at task creation. A branch selects a case ID or default via when. A review can repeat a segment or continue without output. Compose publishes a value from any completed runs. Completed lists the active path.',
  },
  {
    args: ['context', '--output'],
    access: 'read',
    summary: 'Task output schema and references.',
    detail:
      'Consumers list explicit references. The next agent also receives the latest result from another node, skipping nodes without results.',
  },
  {
    args: ['task', '--history'],
    access: 'read',
    summary: 'Read the completed steps of this task, including previous rounds.',
    detail: 'Each entry identifies an immutable result by runID. A target uses that ID and a JSON pointer.',
  },
  { args: ['task'], access: 'approval', summary: 'Task details and history.' },
  { args: ['task', '--result', '<node>'], access: 'approval', summary: 'Latest result by node ID.' },
  {
    args: ['task', '--round', '<n>'],
    access: 'read',
    summary: 'Read all completed steps of one earlier round of this loop.',
    detail: 'Rounds start at 1. Use a number below node.round from yes-chef context. File paths refer to that version.',
  },
  {
    args: ['done'],
    access: 'declare',
    summary: 'Finish with the result on stdin (schema JSON or text).',
    detail:
      'Include failed outcomes in the result. Correct rejected values and retry. With yes_chef, pass raw stdin and args ["done"]. In Bash use a quoted heredoc, for example:\nyes-chef done <<\'EOF\'\n{"summary":"Finished"}\nEOF',
  },
  {
    args: ['ask'],
    access: 'declare',
    summary: 'Run alone without arguments or stdin. Ask the question in your final reply.',
  },
] as const;

const list = [
  ...help,
  {
    args: ['done'],
    access: 'declare',
    summary:
      'Send the list as a JSON array on stdin. Each item has id, optional title and data. Send [] for an empty list.',
  },
] as const;

export const nodeCli = { scope, task, list } as const;
