import { WorkflowGraph, textAnswer } from '@yes-chef/workflow';
import type { PluginIndex } from '../../plugins/model';
import { schemaProperties } from '../../json';
import type { AgentNode, JsonSchema, NodeDefinition, WorkflowDefinition } from '@yes-chef/core/api';
import {
  nodeName,
  ancestors,
  adjacency,
  distances,
  INPUT_REF,
  BUILTIN_REFS,
  referencePart,
  type ReferencePart,
  schemaTypeLabel,
  triggerLabel,
} from '../../workflow';
import type { Translate } from '../../i18n';

interface RefOption {
  ref: string;
  reference: ReferencePart;
  label: string;
  detail: string;
  type?: string;
  values?: (string | number)[];
}

export interface RefSource {
  id: string;
  node?: NodeDefinition;
  label: string;
  nearest: boolean;
  options: RefOption[];
  /**
   * Whether the source has a property or not. If the input schema of the workflow does not define a property, the
   * server accepts any property, so no error is raised for properties not present in the list.
   */
  open: boolean;
}

function resultOf(node: NodeDefinition, plugins: PluginIndex) {
  if (node.type === 'compose') return { node, schema: node.output ?? textAnswer };
  if (node.type === 'agent') return { node, schema: node.output };
  const schema = node.type === 'plugin' && plugins.node(node.use)?.node.output;
  return schema ? { node, schema } : undefined;
}

function describeSchema(name: string, schema: JsonSchema, t: Translate): string {
  const description = typeof schema.description === 'string' ? schema.description.trim() : '';
  const title = typeof schema.title === 'string' ? schema.title.trim() : '';
  const detail = description || schemaTypeLabel(schema, t);
  return title && title !== name && title !== detail ? title + ' · ' + detail : detail;
}

export function refOptions(
  definition: WorkflowDefinition,
  nodeId: string,
  plugins: PluginIndex,
  t: Translate,
): RefSource[] {
  const parents = adjacency(definition.edges, 'in');
  const steps = distances(parents, nodeId);
  const results = new Map<string, { node: NodeDefinition; schema?: JsonSchema }>();
  for (const node of definition.nodes) {
    if (node.id === nodeId || !steps.has(node.id)) continue;
    const result = resultOf(node, plugins);
    if (result) results.set(node.id, result);
  }
  const nearest = distances(parents, nodeId, (id) => results.has(id));
  const option = (ref: string, detail: string, schema: JsonSchema | undefined) => {
    const reference = referencePart(definition, ref, t);
    return {
      ref,
      ...(typeof schema?.type === 'string' && { type: schema.type }),
      ...(Array.isArray(schema?.enum) && {
        values: schema.enum.filter(
          (value): value is string | number => typeof value === 'string' || typeof value === 'number',
        ),
      }),
      reference,
      label: reference.label,
      detail,
    };
  };
  const options = (id: string, schema: JsonSchema | undefined) => {
    const properties = schemaProperties(schema);
    const fields =
      properties
        .slice(0, 3)
        .map(([name]) => name)
        .join(', ') + (properties.length > 3 ? '…' : '');
    const detail =
      schema === undefined
        ? t(id === INPUT_REF ? 'screen.editor.value.inputText' : 'form.markdown')
        : fields
          ? t('screen.editor.value.fields', { type: schemaTypeLabel(schema, t), fields })
          : schemaTypeLabel(schema, t);
    const rows = [option(id, detail, schema)];
    // First register the actual key of each object. When nested paths and names overlap, the execution engine
    // displays the actual key.
    const actualKeys = new Set<string>();
    const append = (parent: JsonSchema | undefined, prefix: string) => {
      const entries = schemaProperties(parent).filter(([name]) => name !== '' && !actualKeys.has(prefix + name));
      for (const [name] of entries) actualKeys.add(prefix + name);
      for (const [name, property] of entries) {
        const path = prefix + name;
        rows.push(option(id + '.' + path, describeSchema(name, property, t), property));
        if (!name.includes('.') && property.type !== 'array') append(property, path + '.');
      }
    };
    append(schema, '');
    return rows;
  };

  const triggers = definition.triggers.map((item) => triggerLabel(item, t, definition.triggers));
  const input: RefSource = {
    id: INPUT_REF,
    label: [t('trigger.on'), ...triggers].join(' · '),
    nearest: false,
    options: options(INPUT_REF, definition.taskMode === 'batch' ? { type: 'array' } : definition.input),
    open: definition.taskMode !== 'batch' && schemaProperties(definition.input).length === 0,
  };
  const nodes: RefSource[] = [...results.values()].map(({ node, schema }) => ({
    id: node.id,
    node,
    label: t(`nodeType.${node.type}`),
    nearest: nearest.has(node.id),
    options: options(node.id, schema),
    open: false,
  }));
  const far = nodes
    .filter((source) => !source.nearest)
    .sort((a, b) => (steps.get(a.id) ?? Infinity) - (steps.get(b.id) ?? Infinity));
  const builtins: RefSource = {
    id: '$',
    label: t('screen.editor.value.builtins'),
    nearest: false,
    options: BUILTIN_REFS.map((ref) =>
      option(
        ref,
        t(`builtin.${ref}.hint`),
        ref === '$history' || ref === '$task.attachments'
          ? { type: 'array' }
          : ref === '$round.number'
            ? { type: 'integer' }
            : ref === '$round.input'
              ? {}
              : { type: 'string' },
      ),
    ),
    open: false,
  };
  return [...nodes.filter((source) => source.nearest), input, builtins, ...far];
}

/**
 * Whether it's a selectable value. If a chip corresponds to a reference not in the list (e.g., deleted nodes,
 * missing properties, nodes that return no results, or nodes that run later), it flags the issue. Properties from
 * a source with no specified value (`open`) are considered acceptable since the server receives them.
 */
export function isKnownRef(sources: readonly RefSource[], ref: string): boolean {
  if (sources.some((s) => s.options.some((item) => item.ref === ref))) return true;
  const dot = ref.indexOf('.');
  if (dot <= 0 || dot === ref.length - 1) return false;
  const id = ref.slice(0, dot);
  return sources.some((source) => source.id === id && source.open);
}

export function sessionSources(definition: WorkflowDefinition, node: AgentNode, t: Translate) {
  const graph = new WorkflowGraph(definition);
  const required = graph.requiredBefore(node.id);
  const before = ancestors(definition, node.id);
  return definition.nodes.flatMap((source) => {
    if (source.type !== 'agent' || source.id === node.id || !before.has(source.id)) return [];
    const problem = graph.sessionProblem(node, source, required);
    const name = nodeName(source);
    return [
      {
        id: source.id,
        label: problem ? name + ' · ' + t(`screen.editor.session.problem.${problem}`) : name,
        disabled: !!problem,
      },
    ];
  });
}
