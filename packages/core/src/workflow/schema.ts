import { diagnostic, type Diagnostic } from '../errors.js';
import { Ajv, type ErrorObject } from 'ajv';
import { checkSchema, checkOutputSchema } from '../json-schema.js';
import {
  workflowIcon,
  WORKFLOW_ICON_NAMES,
  WORKFLOW_COLORS,
  ID_PATTERN,
  USE_PATTERN,
  BUILTIN_REFS,
  CONDITION_OPS,
  TRIGGER_KINDS,
  fileSchema,
  EMPTY_OPS,
  WORKFLOW_VERSION,
  type WorkflowDefinition,
} from '@yes-chef/workflow';
import { type Issue } from './types.js';
import { isObject, pointerParts, type JsonSchema } from '../json.js';

type Schema = Record<string, unknown>;

// Verbose Ajv errors point to these exact schemas, even when the field moves or is reused.
type Guidance = (keyword: string, field: string) => Diagnostic | undefined;
const guidance = new Map<Schema, Guidance>();
function field<T extends Schema>(schema: T, expected: Diagnostic | Guidance): T {
  guidance.set(schema, typeof expected === 'function' ? expected : () => expected);
  return schema;
}

// Field order is also used in Ajv's error reporting order
function object(properties: Record<string, Schema>, required = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false };
}

// Simple oneOf shows errors for other types as well. It only validates the selected type
function union(tag: string, variants: Record<string, ReturnType<typeof object> & Schema>) {
  return {
    type: 'object',
    properties: { [tag]: { enum: Object.keys(variants) } },
    required: [tag],
    discriminator: { propertyName: tag },
    oneOf: Object.entries(variants).map(([value, variant]) => ({
      ...variant,
      properties: { ...variant.properties, [tag]: { const: value } },
    })),
  };
}

function exclusive(variants: Record<string, ReturnType<typeof object>>) {
  const names = Object.keys(variants).join(', ');
  const description = 'Specify exactly one of ' + names + '.';
  const none = field({ description, not: {} }, diagnostic('field-exclusive', description, { names }));
  return Object.entries(variants).reduceRight<Schema>(
    (otherwise, [name, variant]) => ({ if: { required: [name] }, then: variant, else: otherwise }),
    none,
  );
}

const string = { type: 'string' };
const number = { type: 'number' };
const boolean = { type: 'boolean' };
const any = {};
const id = field({ type: 'string', pattern: ID_PATTERN.source }, (keyword, field) =>
  keyword === 'pattern'
    ? diagnostic('field-id', 'Use only ASCII letters, digits, underscores and hyphens.', { field })
    : undefined,
);
const jsonSchema = { type: 'object' };

const literal = object({ value: any });
const binding = field(
  { ...literal, type: ['string', 'object'] },
  diagnostic('field-binding', 'Expected a reference (string) or a literal value { "value": … }.'),
);
const nodeRef = {
  ...string,
  description: `Use input, input.key, nodeId, nodeId.key or a built-in variable (${BUILTIN_REFS.join(', ')})`,
};
const template = object({
  template: { ...string, description: 'Text with {{reference}} placeholders. ' + nodeRef.description },
});
const textOr = (then: Schema) => ({ type: ['string', 'object'], if: jsonSchema, then });
const nodeBinding = field(
  {
    ...textOr(exclusive({ value: literal, template })),
    description: nodeRef.description + ', a literal value or a string template',
  },
  diagnostic(
    'field-node-binding',
    'Expected a reference (string), a literal value { "value": … } or a string template { "template": "…" }.',
  ),
);
const use = field({ type: 'string', pattern: USE_PATTERN.source }, (keyword) =>
  keyword === 'pattern'
    ? diagnostic(
        'field-use',
        'Use {plugin ID}/{name}. Each part may contain only ASCII letters, digits, underscores and hyphens.',
      )
    : undefined,
);
const sessionSource = field({ ...id }, diagnostic('select-session', 'Select a node to reuse its session.'));
const session = union('mode', {
  new: object({}),
  continue: object({ from: sessionSource, compact: boolean }, ['from']),
});
const point = object({ x: number, y: number });
const base = { id, name: string, ui: point };
const selected = { type: 'string', pattern: '^\\S(?:.*\\S)?$' };
const effortHint = 'Choose a level from models[].efforts in yes-chef agents or omit effort for the CLI default.';
const agent = {
  agent: field(selected, diagnostic('select-agent', 'Select an agent.')),
  model: field(
    { ...selected, not: { const: 'default' }, description: 'Choose a model.' },
    diagnostic('select-model', 'Select a model.'),
  ),
  effort: field(
    { ...selected, not: { const: 'default' }, description: effortHint },
    diagnostic('select-effort', effortHint),
  ),
  permission: { ...string, description: 'Check agent, model and permission IDs with yes-chef agents.' },
};
const omitRight = 'Omit this field for empty and not-empty operators.';
const prompt = field(
  textOr(template),
  diagnostic('field-prompt', 'Expected text (string) or a string template { "template": "…" }.'),
);
const inputs = (schema: Schema) => ({ type: 'object', additionalProperties: schema });
const outputSchema = {
  ...jsonSchema,
  description:
    'Mark each file object as in the example. Producers supply path and optional name. The engine assigns the file ID.',
  examples: [
    {
      type: 'object',
      properties: {
        images: { type: 'array', title: 'Images', description: 'Final images in display order.', items: fileSchema() },
      },
      required: ['images'],
    },
  ],
};
const node = union('type', {
  agent: object({ ...base, ...agent, prompt, session, output: outputSchema }, [
    'id',
    'name',
    'agent',
    'model',
    'prompt',
  ]),
  review: object({ ...base, question: textOr(template) }, ['id', 'name', 'question']),
  compose: object({ ...base, question: textOr(template), output: outputSchema }, ['id', 'name', 'question']),
  switch: object(
    {
      ...base,
      left: nodeRef,
      cases: {
        type: 'array',
        items: {
          ...object({ id, op: { enum: CONDITION_OPS }, value: any }, ['id']),
          if: { required: ['op'], properties: { op: { enum: EMPTY_OPS } } },
          then: {
            properties: {
              value: field({ description: omitRight, not: {} }, diagnostic('field-omit-right', omitRight)),
            },
          },
          else: { required: ['value'] },
        },
        description:
          'First matching condition wins. Omit op for exact matches. Connect all case IDs and default using edge.when.',
      },
    },
    ['id', 'name', 'left', 'cases'],
  ),
  end: object({ ...base, outcome: { enum: ['done', 'failed'] }, memo: textOr(template), result: nodeRef }, [
    'id',
    'name',
    'outcome',
  ]),
  plugin: object({ ...base, use, profile: string, inputs: inputs(nodeBinding) }, ['id', 'name', 'use']),
});
const edge = object(
  {
    from: string,
    to: string,
    when: { ...string, description: 'Case ID or default for branches.' },
    repeat: {
      ...object({ session: { enum: ['new', 'continue', 'compact'] } }),
      description:
        'Each review has one forward exit and one repeat edge to an earlier node. Only repeat on a user request. Keep the intervals separate. A review has no output. Compose is an independent node for user-defined results.',
    },
  },
  ['from', 'to'],
);
const array = (items: Schema) => ({ type: 'array', items });
const from = exclusive({
  values: object({ values: array(any) }),
  use: object({ use, profile: string, params: jsonSchema }, ['use']),
  agent: object({ agent: object({ ...agent, prompt: string }, ['agent', 'model', 'prompt']) }),
});
const trigger = object(
  {
    id,
    name: string,
    on: {
      enum: TRIGGER_KINDS,
      description:
        'One start mode per trigger ID. manual accepts form input only. list requires from and selects items in the UI. cron runs only on schedule with fixed input or its own from source. cli reads stdin. Use separate IDs for manual selection and scheduled checks of the same source.',
    },
    ui: point,
    cron: { ...string, description: 'Schedule in the local time zone of the running app.' },
    from: {
      type: 'object',
      description:
        'Omit input and inputs to use each item’s data unchanged. To map it, use "input":"item.key" or "inputs":{"issue":"item.key"}.',
      if: jsonSchema,
      then: from,
    },
    each: {
      enum: ['new', 'all'],
      description:
        'For scheduled lists, new uses the first poll as a baseline. Later polls skip IDs in the previous poll or already used by this trigger.',
    },
    input: binding,
    inputs: inputs(binding),
  },
  ['id', 'on'],
);

export const definitionSchema: JsonSchema = field(
  object(
    {
      version: { const: WORKFLOW_VERSION },
      name: string,
      input: {
        ...jsonSchema,
        description: 'JSON Schema for each input. Set default on a property to prefill it in the manual form only.',
      },
      taskMode: {
        enum: ['each', 'batch'],
        description:
          'Defaults to each. In batch mode, one trigger invocation creates a single task with an array of items. The input schema describes a single item.',
      },
      triggers: array(trigger),
      start: string,
      nodes: array(node),
      edges: array(edge),
      ui: object(
        {
          start: point,
          icon: object({ name: { enum: WORKFLOW_ICON_NAMES }, color: { enum: WORKFLOW_COLORS } }),
          manualText: { type: 'string', description: 'Initial text for the manual form when input is omitted.' },
        },
        ['icon'],
      ),
    },
    ['version', 'name', 'triggers', 'start', 'nodes', 'edges', 'ui'],
  ),
  (keyword) =>
    keyword === 'type' ? diagnostic('workflow-type', 'The workflow definition must be an object.') : undefined,
);

const validate = new Ajv({
  allErrors: true,
  discriminator: true,
  allowUnionTypes: true,
  verbose: true,
}).compile<WorkflowDefinition>(definitionSchema);

const TYPE_REASONS: Record<string, string> = {
  string: 'Expected a string.',
  number: 'Expected a number.',
  boolean: 'Expected true or false.',
  'boolean,string': 'Expected a boolean or a branch ID.',
  object: 'Expected an object.',
  array: 'Expected an array.',
};

function violation({ keyword, params, message, parentSchema }: ErrorObject, field: string, child?: string): Diagnostic {
  const rule = guidance.get(child === undefined ? parentSchema : parentSchema?.properties?.[child]);
  const expected = rule?.(keyword, field);
  if (expected) return expected;
  switch (keyword) {
    case 'required':
      return diagnostic('field-required', 'This field is required.', { field });
    case 'additionalProperties':
      return diagnostic('field-unknown', 'Unknown field.', { field });
    case 'type': {
      const type = String(params.type);
      return diagnostic('field-type', TYPE_REASONS[type] ?? 'Invalid type.', { field, type });
    }
    case 'const': {
      const value = JSON.stringify(params.allowedValue);
      return diagnostic('field-const', 'Only ' + value + ' is allowed.', { field, value });
    }
    case 'enum': {
      const values = params.allowedValues.join(', ');
      return diagnostic('field-enum', 'Choose one of ' + values + '.', { field, values });
    }
    default:
      return diagnostic('shape', message ?? 'Invalid format.');
  }
}

// Ajv reports missing and extra properties separately from the parent object path
function toIssue(error: ErrorObject, input: unknown): Issue {
  const path = pointerParts(error.instancePath);
  const child = error.params.missingProperty ?? error.params.additionalProperty;
  if (child !== undefined) path.push(child);
  const where = path.map((key, i) => (/^\d+$/.test(key) ? `[${key}]` : i === 0 ? key : `.${key}`)).join('');
  const problem = violation(error, path.at(-1) ?? where, child);
  if (path.length === 0) return problem;
  const issue = { ...problem, message: where + ': ' + problem.message };
  const [list, index] = path;
  if ((list === 'nodes' || list === 'triggers') && index !== undefined && /^\d+$/.test(index)) {
    const owner = (input as WorkflowDefinition)[list]?.[Number(index)];
    if (typeof owner?.id === 'string') {
      const field = list === 'nodes' ? 'node' : 'trigger';
      return { ...issue, [field]: owner.id, path: path.slice(2) };
    }
  }
  return { ...issue, path };
}

function checkEmbeddedSchemas(definition: WorkflowDefinition): Issue[] {
  const issues: Issue[] = [];
  const check = (schema: JsonSchema | undefined, where: string, node?: string) => {
    const problem = schema === undefined ? null : node === undefined ? checkSchema(schema) : checkOutputSchema(schema);
    if (problem === null) return;
    issues.push({
      code: 'schema-invalid',
      params: { detail: problem },
      path: [node === undefined ? 'input' : 'output'],
      message: `${where}: Invalid JSON Schema (${problem}).`,
      ...(node === undefined ? {} : { node }),
    });
  };
  check(definition.input, 'input');
  definition.nodes.forEach((node, index) => {
    if (node.type === 'agent' || node.type === 'compose') {
      check(node.output, `nodes[${index}].output`, node.id);
    }
  });
  return issues;
}

type ReadMode = 'strict' | 'inspect';

/** Extra trigger keys leave known field types intact. Keep the original for inspection and report all errors. */
function readable(input: unknown, mode: ReadMode): input is WorkflowDefinition {
  if (validate(input)) return true;
  return (
    mode === 'inspect' &&
    !!validate.errors?.length &&
    validate.errors.every(
      (problem) => problem.keyword === 'additionalProperties' && /^\/triggers\/\d+$/.test(problem.instancePath),
    )
  );
}

// Only files already on disk may omit the icon or use an old symbol or color.
// Keep the same visual fallback for workflow files and saved task plans.
export function parseStoredDefinition(input: unknown, mode: ReadMode = 'strict') {
  if (isObject(input) && (input.ui === undefined || isObject(input.ui))) {
    const ui = input.ui ?? {};
    const icon = ui.icon;
    if (icon === undefined || (isObject(icon) && typeof icon.name === 'string' && typeof icon.color === 'string')) {
      input = { ...input, ui: { ...ui, icon: { ...icon, ...workflowIcon(icon) } } };
    }
  }
  return parseDefinition(input, mode);
}

export function parseDefinition(
  input: unknown,
  mode: ReadMode = 'strict',
): { definition: WorkflowDefinition | null; errors: Issue[] } {
  const ok = readable(input, mode);
  const errors = (validate.errors ?? [])
    // The selected shape reports its own errors for discriminator and conditional schemas.
    .filter((error) => error.keyword !== 'discriminator' && error.keyword !== 'if')
    .map((error) => toIssue(error, input));
  if (!ok) return { definition: null, errors };
  const embedded = checkEmbeddedSchemas(input);
  return { definition: embedded.length === 0 ? input : null, errors: [...errors, ...embedded] };
}
