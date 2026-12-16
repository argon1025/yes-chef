import { describe, expect, it } from 'vitest';
import { inputProblems } from './input.js';

const schema = {
  type: 'object',
  properties: { pr: { type: 'string' } },
  required: ['pr'],
};

describe('inputProblems', () => {
  it('Keeps no issues when input schema matches', () => {
    expect(inputProblems(schema, { pr: 'https://pr/1' })).toEqual([]);
  });

  it('Returns incorrect locations and reasons when it does not match', () => {
    expect(inputProblems(schema, { pr: 3 })).toEqual([
      {
        code: 'value-type',
        message: '/pr must be string',
        params: { path: ['pr'], types: ['string'] },
      },
    ]);
  });

  it('Keeps null when value is missing and validates', () => {
    expect(inputProblems(schema, undefined)).toEqual(
      inputProblems(schema, null),
    );
    expect(inputProblems(schema, undefined)).not.toEqual([]);
    expect(inputProblems({ type: ['object', 'null'] }, undefined)).toEqual([]);
  });

  it('Keeps accepting any value as text when input schema is missing', () => {
    for (const value of [undefined, null, 'text', 3, false, [1], { pr: 1 }]) {
      expect(inputProblems(undefined, value)).toEqual([]);
    }
  });
});
