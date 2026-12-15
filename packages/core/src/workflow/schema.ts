import { Ajv, type ErrorObject } from 'ajv';
import { checkSchema } from '../json-schema.js';
import { ID_PATTERN, USE_PATTERN } from '../identifiers.js';
import {
  BUILTIN_REFS,
  CONDITION_OPS,
  TRIGGER_KINDS,
  EMPTY_OPS,
  WORKFLOW_VERSION,
  type Issue,
  type WorkflowDefinition,
} from './types.js';
import type { JsonSchema } from '../json.js';

type Schema = Record<string, unknown>;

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
  const none: Schema = { description: `Specify exactly one of ${names}.`, not: {} };
  return Object.entries(variants).reduceRight<Schema>(
    (otherwise, [name, variant]) => ({ if: { required: [name] }, then: variant, else: otherwise }),
    none,
  );
}

const string = { type: 'string' };
const number = { type: 'number' };
const boolean = { type: 'boolean' };
const any = {};
const id = { type: 'string', pattern: ID_PATTERN.source };
const jsonSchema = { type: 'object' };

const literal = object({ value: any });
const binding = { ...literal, type: ['string', 'object'] };
const nodeRef = {
  ...string,
  description: `Trigger input (input), previous node result or built-in variable (${BUILTIN_REFS.join(', ')})`,
};
const template = object({
  template: { ...string, description: 'Text with {{reference}} placeholders. ' + nodeRef.description },
});
const textOr = (then: Schema) => ({ type: ['string', 'object'], if: jsonSchema, then });
const nodeBinding = {
  ...textOr(exclusive({ value: literal, template })),
  description: nodeRef.description + ', a literal value or a string template',
};
const use = { type: 'string', pattern: USE_PATTERN.source };
const session = union('mode', { new: object({}), continue: object({ from: id, compact: boolean }, ['from']) });
const point = object({ x: number, y: number });
const base = { id, name: string, ui: point };
const selected = { type: 'string', pattern: '^\\S(?:.*\\S)?$' };
const agent = {
  agent: selected,
  model: { ...selected, not: { const: 'default' }, description: 'Choose a model.' },
  permission: string,
};
const inputs = (schema: Schema) => ({ type: 'object', additionalProperties: schema });
const node = union('type', {
  agent: object({ ...base, ...agent, prompt: textOr(template), session, pauseAfter: boolean, output: jsonSchema }, [
    'id',
    'name',
    'agent',
    'model',
    'prompt',
  ]),
  condition: {
    ...object({ ...base, left: nodeRef, op: { enum: CONDITION_OPS }, right: any }, ['id', 'name', 'left', 'op']),
    if: { properties: { op: { enum: EMPTY_OPS } }, required: ['op'] },
    then: { properties: { right: { description: 'Omit this field for empty and not-empty operators.', not: {} } } },
    else: { required: ['right'] },
  },
  plugin: object({ ...base, use, profile: string, inputs: inputs(nodeBinding), pauseAfter: boolean }, [
    'id',
    'name',
    'use',
  ]),
});
const edge = object({ from: string, to: string, when: boolean }, ['from', 'to']);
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
    on: { enum: TRIGGER_KINDS },
    ui: point,
    cron: string,
    from: { type: 'object', if: jsonSchema, then: from },
    each: { enum: ['new', 'all'] },
    input: binding,
    inputs: inputs(binding),
  },
  ['id', 'on'],
);

export const definitionSchema: JsonSchema = object(
  {
    version: { const: WORKFLOW_VERSION },
    name: string,
    input: jsonSchema,
    taskMode: {
      enum: ['each', 'batch'],
      description:
        'Defaults to each. In batch mode, one trigger invocation creates a single task with an array of items. The input schema describes a single item.',
    },
    triggers: array(trigger),
    start: string,
    nodes: array(node),
    edges: array(edge),
    ui: object({ start: point, icon: object({ name: id, color: id }) }, []),
  },
  ['version', 'name', 'triggers', 'start', 'nodes', 'edges'],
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
  object: 'Expected an object.',
  array: 'Expected an array.',
  'string,object': 'Expected a reference (string) or a literal value { "value": … }.',
};

const NODE_BINDING_REASON =
  'Expected a reference (string), a literal value { "value": … } or a string template { "template": "…" }.';

const PROMPT_PATH = /^\/nodes\/\d+\/prompt$/;
const PROMPT_REASON = 'Expected text (string) or a string template { "template": "…" }.';

function reason({ keyword, params, message, parentSchema, instancePath }: ErrorObject): string {
  switch (keyword) {
    case 'required':
      return 'This field is required.';
    case 'additionalProperties':
      return 'Unknown field.';
    case 'type': {
      const type = String(params.type);
      if (type === 'string,object' && PROMPT_PATH.test(instancePath)) {
        return PROMPT_REASON;
      }
      if (type === 'string,object' && instancePath.startsWith('/nodes/')) {
        return NODE_BINDING_REASON;
      }
      return TYPE_REASONS[type] ?? 'Invalid type.';
    }
    case 'const':
      return `Only ${JSON.stringify(params.allowedValue)} is allowed.`;
    case 'enum':
      return `Choose one of ${params.allowedValues.join(', ')}.`;
    case 'pattern':
      if (params.pattern === selected.pattern)
        return instancePath.endsWith('/model') ? 'Select a model.' : 'Select an agent.';
      if (instancePath.endsWith('/session/from')) return 'Select a node to reuse its session.';
      return params.pattern === USE_PATTERN.source
        ? 'Use {plugin ID}/{name}. Each part may contain only ASCII letters, digits, underscores and hyphens.'
        : 'Use only ASCII letters, digits, underscores and hyphens.';
    case 'not':
      // The `exclusive` property is described in the `description` field
      return typeof parentSchema?.description === 'string' ? parentSchema.description : (message ?? 'Invalid format.');
    default:
      return message ?? 'Invalid format.';
  }
}

// Ajv reports missing and extra properties separately from the parent object path
function toIssue(error: ErrorObject, input: unknown): Issue {
  if (error.instancePath === '' && error.keyword === 'type')
    return { code: 'shape', message: 'The workflow definition must be an object.' };
  const path = error.instancePath
    .split('/')
    .slice(1)
    .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'));
  const child = error.params.missingProperty ?? error.params.additionalProperty;
  if (child !== undefined) path.push(child);
  const where = path.map((key, i) => (/^\d+$/.test(key) ? `[${key}]` : i === 0 ? key : `.${key}`)).join('');
  const issue = { code: 'shape', message: `${where}: ${reason(error)}` };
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
    const problem = schema === undefined ? null : checkSchema(schema);
    if (problem === null) return;
    issues.push({
      code: 'shape',
      path: [node === undefined ? 'input' : 'output'],
      message: `${where}: Invalid JSON Schema (${problem}).`,
      ...(node === undefined ? {} : { node }),
    });
  };
  check(definition.input, 'input');
  definition.nodes.forEach((node, index) => {
    if (node.type === 'agent') {
      check(node.output, `nodes[${index}].output`, node.id);
    }
  });
  return issues;
}

export function parseDefinition(input: unknown): { definition: WorkflowDefinition | null; errors: Issue[] } {
  if (!validate(input)) {
    const errors = (validate.errors ?? [])
      // Issues with type selection are already shown via the `tag` item's required/enum. Issues with shape
      // selection via `if` are already shown in the selected shape (`then`/`else`)
      .filter((error) => error.keyword !== 'discriminator' && error.keyword !== 'if')
      .map((error) => toIssue(error, input));
    return { definition: null, errors };
  }
  const errors = checkEmbeddedSchemas(input);
  return { definition: errors.length === 0 ? input : null, errors };
}
