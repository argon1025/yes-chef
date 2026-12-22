import { sameRound, type Round, type RoundInput, type Location } from '@yes-chef/workflow';
import { CoreError, diagnostic } from '../../errors.js';
import type { JsonValue } from '../../json.js';
import type { ResultFile, RunRecord } from '../../records.js';
import type { TaskContext } from './state.js';
import { invalidRef, readRef } from './references.js';

function validLocation(location: Location, value: JsonValue, file?: ResultFile) {
  const type = file?.mediaType ?? '';
  switch (location.kind) {
    case 'text': {
      const { start, end, quote } = location;
      if (start < 0 || end <= start || quote.length !== end - start || !quote.trim()) return false;
      return file
        ? type.startsWith('text/') || type === 'application/json'
        : typeof value === 'string' && value.slice(start, end) === quote;
    }
    case 'time':
      return (
        (type.startsWith('audio/') || type.startsWith('video/')) &&
        location.startMs >= 0 &&
        (location.endMs === undefined || location.endMs > location.startMs)
      );
    case 'page':
      return type === 'application/pdf' && location.page > 0;
    case 'cell':
      return type === 'text/csv' && location.row > 0 && location.column > 0;
    case 'point':
      return type.startsWith('image/') && location.x >= 0 && location.x <= 1 && location.y >= 0 && location.y <= 1;
    case 'area':
      return (
        type.startsWith('image/') &&
        location.x >= 0 &&
        location.y >= 0 &&
        location.width > 0 &&
        location.height > 0 &&
        location.x + location.width <= 1 + Number.EPSILON &&
        location.y + location.height <= 1 + Number.EPSILON
      );
  }
}

/** Only the current pass accepts feedback. Check quotes against the same archived bytes shown in the preview. */
export async function validateFeedback(
  ctx: TaskContext,
  task: string,
  runs: RunRecord[],
  round: Round,
  input: RoundInput,
) {
  if (!input.instruction?.trim() && !input.targets?.length && input.data === undefined) {
    throw new CoreError('INVALID', diagnostic('ROUND_INPUT', 'Enter a request or select a target.'));
  }
  const texts = new Map<string, string>();
  for (const target of input.targets ?? []) {
    const { source, value } = readRef(runs, target.ref);
    if (!target.message.trim() || !sameRound(source.round, round)) invalidRef();
    const { location } = target;
    if (!location) continue;
    const file = source.files?.find((f) => f.pointer === target.ref.path);
    if (!validLocation(location, value, file)) invalidRef();
    if (file && location.kind === 'text') {
      let text = texts.get(file.path);
      if (text === undefined) {
        try {
          const { open } = await ctx.tasks.openFile(task, file.path);
          text = await new Response(await open({ start: 0, end: 65535 })).text();
        } catch {
          invalidRef();
        }
        texts.set(file.path, text);
      }
      if (text.slice(location.start, location.end) !== location.quote) invalidRef();
    }
  }
}

/** Resolve only annotated values for the next pass. Previous results stay in the task journal. */
export function feedbackFor(runs: readonly RunRecord[], round?: Round): JsonValue | undefined {
  if (!round || round.number === 1) return;
  const previous = { loop: round.loop, number: round.number - 1 };
  const input = runs.findLast(
    (r) => r.node === round.loop && r.status === 'done' && sameRound(r.round, previous),
  )?.repeat;
  if (!input) return;
  if (!input.targets) return structuredClone(input);
  const targets = input.targets.map((target) => {
    const { source, value } = readRef(runs, target.ref);
    return { ...target, node: source.node, value };
  });
  return structuredClone({ ...input, targets });
}
