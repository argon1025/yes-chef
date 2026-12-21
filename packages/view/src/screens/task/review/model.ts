import type { FeedbackTarget, Location, ValueRef } from '@yes-chef/core/api';

export interface FeedbackDraft {
  run: string;
  targets: FeedbackTarget[];
  instruction: string;
  data: string;
  source?: ValueRef;
  active?: number;
  note?: { message: string; location?: Location; edit?: number };
}

// A draft belongs to its original item. Stage it locally before switching items or submitting the round.
export function stage(draft: FeedbackDraft): FeedbackDraft {
  const { note, source, targets } = draft;
  const message = note?.message.trim();
  if (!source || !message || !note) return { ...draft, note: undefined };
  const target: FeedbackTarget = { ref: source, message, ...(note.location && { location: note.location }) };
  return {
    ...draft,
    targets: note.edit === undefined ? [...targets, target] : targets.with(note.edit, target),
    active: note.edit ?? targets.length,
    note: undefined,
  };
}

export function discard(draft: FeedbackDraft, index: number): FeedbackDraft {
  const shift = (pos?: number) => (pos === undefined || pos === index ? undefined : pos > index ? pos - 1 : pos);
  const note = draft.note;
  return {
    ...draft,
    targets: draft.targets.toSpliced(index, 1),
    active: shift(draft.active),
    note: note && note.edit !== index ? { ...note, edit: shift(note.edit) } : undefined,
  };
}
