import type { ChatEvent, TaskEvent } from '@yes-chef/core/api';

export type EventOf<K extends TaskEvent['kind']> = Extract<TaskEvent, { kind: K }>;

export type TimelineEvent = TaskEvent | ChatEvent;

export type ApprovalState = 'pending' | 'allowed' | 'denied' | 'closed';

export type Row<E extends TimelineEvent = TaskEvent> =
  | { type: 'event'; key: number; event: E }
  | { type: 'text'; key: number; event: EventOf<'text'>; live: boolean }
  | { type: 'approval'; key: number; event: EventOf<'approval-request'>; state: ApprovalState; answers?: string[][] }
  | { type: 'subagent'; key: number; event: EventOf<'subagent'> }
  | { type: 'tools'; key: number; events: EventOf<'tool'>[] };

export interface RunGroup {
  key: string;
  start: EventOf<'node-start'> | null;
  session?: string;
  rows: Row[];
}

export interface TimelineContext {
  run: string | null;
  approval: string | null;
  canMessage: boolean;
}

interface Timeline {
  groups: RunGroup[];
  turn: number | null;
}

export const FOLD_AT = 5;

export function buildTimeline(events: readonly TaskEvent[], { run, canMessage, approval }: TimelineContext): Timeline {
  // A2UI can only be manipulated after the last user input or prompt in the current execution.
  const input = events.findLast((e) => e.run === run && (e.kind === 'user' || e.kind === 'prompt'));
  const turn = canMessage && run !== null ? (input?.seq ?? 0) : null;
  const make = rowMaker(events, approval, (e) => turn !== null && e.run === run && e.seq > turn);
  const groups: RunGroup[] = [];
  const byRun = new Map<string, RunGroup>();
  for (const event of events) {
    if (event.kind === 'node-start') {
      const group: RunGroup = { key: event.run ?? `task-${event.seq}`, start: event, rows: [] };
      byRun.set(group.key, group);
      groups.push(group);
      continue;
    }
    let group = (event.run && byRun.get(event.run)) || groups.at(-1);
    if (!group) {
      group = { key: 'task', start: null, rows: [] };
      groups.push(group);
    }
    if (event.session !== undefined) group.session ??= event.session;
    const row = make(event);
    if (row) group.rows.push(row);
  }
  for (const group of groups) group.rows = foldTools(group.rows);
  return { groups, turn };
}

export function buildChatTimeline(events: readonly ChatEvent[], { approval }: { approval: string | null }) {
  const make = rowMaker(events, approval, () => false);
  return foldTools(events.map(make).filter((row) => row !== null));
}

function rowMaker<E extends TimelineEvent>(
  events: readonly E[],
  approval: string | null,
  live: (e: EventOf<'text'>) => boolean,
) {
  const answers = new Map<string, EventOf<'approval-answer'>>();
  const agents = new Map<string, EventOf<'subagent'>>();
  const agentKey = (event: EventOf<'subagent'>) => `${event.run ?? ''}\n${event.agent.id}`;
  for (const e of events) {
    if (e.kind === 'approval-answer') answers.set(e.id, e);
    if (e.kind === 'subagent') agents.set(agentKey(e), e);
  }
  return (original: E): Row<E> | null => {
    const event: TimelineEvent = original;
    const key = event.seq;
    switch (event.kind) {
      case 'approval-answer':
        return null;
      case 'approval-request': {
        const reply = answers.get(event.id);
        const state = reply ? (reply.allow ? 'allowed' : 'denied') : event.id === approval ? 'pending' : 'closed';
        // Displays the question card at the input field only once, prior to responding.
        if (event.questions && state === 'pending') return null;
        return { type: 'approval', key, event, state, answers: reply?.answers };
      }
      case 'subagent': {
        // Shows only the most recent state at the initial position.
        const id = agentKey(event);
        const latest = agents.get(id);
        agents.delete(id);
        return latest ? { type: 'subagent', key, event: latest } : null;
      }
      case 'text':
        return { type: 'text', key, event, live: live(event) };
      default:
        return event.kind === 'turn-end' && event.ok ? null : { type: 'event', key, event: original };
    }
  };
}

function foldTools<E extends TimelineEvent>(rows: Row<E>[]) {
  const folded: Row<E>[] = [];
  for (let index = 0; index < rows.length;) {
    const start = index;
    const events: EventOf<'tool'>[] = [];
    while (index < rows.length) {
      const row = rows[index]!;
      if (row.type !== 'event' || row.event.kind !== 'tool') break;
      events.push(row.event);
      index++;
    }
    if (events.length >= FOLD_AT) folded.push({ type: 'tools', key: events[0]!.seq, events });
    else for (let i = start; i < index; i++) folded.push(rows[i]!);
    if (index < rows.length) folded.push(rows[index++]!);
  }
  return folded;
}

export function sameRow(a: Row<TimelineEvent>, b: Row<TimelineEvent>): boolean {
  if (a.type !== b.type || a.key !== b.key) return false;
  if (a.type === 'tools' || b.type === 'tools') {
    return (
      a.type === 'tools' &&
      b.type === 'tools' &&
      a.events.length === b.events.length &&
      a.events.every((item, i) => item === b.events[i])
    );
  }
  if (a.event !== b.event) return false;
  if (a.type === 'approval' && b.type === 'approval') return a.state === b.state && a.answers === b.answers;
  if (a.type === 'text' && b.type === 'text') return a.live === b.live;
  return true;
}
