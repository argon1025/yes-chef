import { z } from 'zod';
import type { Draft } from '../api-types.js';
import { text, value } from './body.js';

const ref = z.strictObject({ runID: text.min(1), path: text });
const draft: z.ZodType<Draft> = z.lazy(() =>
  z.union([
    z.strictObject({ value }),
    z.strictObject({ ref }),
    z.strictObject({ fields: z.record(text, draft) }),
    z.strictObject({ items: z.array(draft) }),
  ]),
);
const positive = z.number().int().positive();
const offset = z.number().int().nonnegative();
const fraction = z.number().min(0).max(1);
const location = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('text'), start: offset, end: offset, quote: text }),
  z.strictObject({ kind: z.literal('point'), x: fraction, y: fraction }),
  z.strictObject({ kind: z.literal('cell'), row: positive, column: positive }),
  z.strictObject({ kind: z.literal('page'), page: positive }),
  z.strictObject({ kind: z.literal('time'), startMs: offset, endMs: offset.optional() }),
  z
    .strictObject({
      kind: z.literal('area'),
      x: fraction,
      y: fraction,
      width: fraction.positive(),
      height: fraction.positive(),
    })
    .refine((r) => r.x + r.width <= 1 + Number.EPSILON && r.y + r.height <= 1 + Number.EPSILON),
]);
const target = z.strictObject({ ref, message: text, location: location.optional() });
const input = z.strictObject({
  instruction: text.optional(),
  data: value.optional(),
  targets: z.array(target).optional(),
});
export const compositionBody = z.strictObject({ run: text, draft });
export const reviewBody = z.discriminatedUnion('action', [
  z.strictObject({ run: text, action: z.literal('finish') }),
  z.strictObject({ run: text, action: z.literal('repeat'), input }),
]);
