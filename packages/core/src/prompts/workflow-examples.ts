import type { WorkflowDefinition } from '@yes-chef/workflow';

// The CLI indexes these examples by name so the assistant can request one definition at a time.
const agent = { type: 'agent', agent: '<agent>', model: '<model>' } as const;
const review = {
  id: 'check',
  type: 'review',
  name: 'Review',
  question: 'Accept this draft or request a revision?',
} as const;
const revision = { from: 'check', to: 'draft', repeat: { session: 'continue' } } as const;
const approved = { id: 'finish', type: 'end', name: 'Accepted', outcome: 'done', result: 'draft' } as const;
const items = {
  id: 'items',
  on: 'manual',
  from: { values: ['Fix export', 'Update the setup guide'] },
} satisfies WorkflowDefinition['triggers'][number];

export const workflowExamples = {
  review: {
    guide:
      'Scheduled approval: draft → review → end. Every forward path from the repeat target must reach the review. Return the latest draft, since review has no output.',
    definition: {
      version: 1,
      name: 'Weekly draft',
      triggers: [{ id: 'weekly', on: 'cron', cron: '0 13 * * 5' }],
      start: 'draft',
      nodes: [{ ...agent, id: 'draft', name: 'Draft', prompt: 'Draft a weekly report.' }, review, approved],
      edges: [{ from: 'draft', to: 'check' }, revision, { from: 'check', to: 'finish' }],
    },
  },
  delivery: {
    guide:
      'Separate preparation and delivery: collect → draft → review → send → end. Repeat only the draft so collection runs once. Only add a requested external action on the approved path. Pass the approved draft unchanged.',
    definition: {
      version: 1,
      name: 'Approved release announcement',
      triggers: [{ id: 'manual', on: 'manual' }],
      start: 'collect',
      nodes: [
        { ...agent, id: 'collect', name: 'Collect facts', prompt: 'Extract verified changes from the supplied notes.' },
        {
          ...agent,
          id: 'draft',
          name: 'Draft',
          prompt: { template: 'Write a short release announcement using these facts: {{collect}}' },
        },
        review,
        {
          id: 'send',
          type: 'plugin',
          name: 'Notify locally',
          use: 'chef-core/notify',
          inputs: { title: { value: 'Release notes' }, body: 'draft' },
        },
        approved,
      ],
      edges: [
        { from: 'collect', to: 'draft' },
        { from: 'draft', to: 'check' },
        revision,
        { from: 'check', to: 'send' },
        { from: 'send', to: 'finish' },
      ],
    },
  },
  routing: {
    guide:
      'Independent work: taskMode "each" gives each selected item its own task. Check → switch on a typed output → done or failed. Connect every case and the default. A notification alone does not mark a failure.',
    definition: {
      version: 1,
      name: 'Check each change',
      taskMode: 'each',
      triggers: [items],
      start: 'check',
      nodes: [
        {
          ...agent,
          id: 'check',
          name: 'Check',
          prompt: 'Decide whether the change has a clear action and target. Explain your decision.',
          output: {
            type: 'object',
            properties: { ready: { type: 'boolean' }, reason: { type: 'string' } },
            required: ['ready', 'reason'],
            additionalProperties: false,
          },
        },
        { id: 'route', type: 'switch', name: 'Ready?', left: 'check.ready', cases: [{ id: 'yes', value: true }] },
        { id: 'ready', type: 'end', name: 'Ready', outcome: 'done', result: 'check.reason' },
        {
          id: 'incomplete',
          type: 'end',
          name: 'Incomplete',
          outcome: 'failed',
          memo: { template: '{{check.reason}}' },
        },
      ],
      edges: [
        { from: 'check', to: 'route' },
        { from: 'route', when: 'yes', to: 'ready' },
        { from: 'route', when: 'default', to: 'incomplete' },
      ],
    },
  },
  batch: {
    guide:
      'One digest: taskMode "batch" sends the selected items in a single array, even for one item. Summarize → end. Keep a simple task in one agent unless separate steps have distinct responsibilities.',
    definition: {
      version: 1,
      name: 'One change digest',
      taskMode: 'batch',
      triggers: [items],
      start: 'digest',
      nodes: [
        {
          ...agent,
          id: 'digest',
          name: 'Summarize',
          prompt: 'Summarize all changes in the input array in one paragraph.',
        },
        { id: 'finish', type: 'end', name: 'Done', outcome: 'done', result: 'digest' },
      ],
      edges: [{ from: 'digest', to: 'finish' }],
    },
  },
} satisfies Record<string, { guide: string; definition: WorkflowDefinition }>;
