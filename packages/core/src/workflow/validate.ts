import { propertySchema } from '../json-schema.js';
import { defined } from '../json.js';
import { WorkflowGraph } from './graph.js';
import { describeRef, isBuiltinRef, isTemplate, parseRef, refsOf } from './refs.js';
import { error, warning, inputIssues, agentIssues, profileIssues, permitsProperty } from './rules.js';
import { parseDefinition } from './schema.js';
import {
  INPUT_REF,
  type AgentNode,
  type Issue,
  type PluginNode,
  type PluginNodeShape,
  type RuleIssue,
  type ValidateContext,
  type ValidateWorkflow,
} from './types.js';

type Report = (issue: RuleIssue, node?: string) => void;

function checkGraph(graph: WorkflowGraph, report: Report) {
  const { start, name, nodes, triggers, edges } = graph.definition;
  if (!name.trim()) report(error('workflow-name-required', 'Enter a workflow name.', ['name']));
  for (const [id, group] of Map.groupBy(nodes, (node) => node.id)) {
    if (group.length < 2) continue;
    const names = group.map((n) => (n.name.trim() ? n.name : id)).join(', ');
    report(error('duplicate-id', `Multiple nodes share ID ${id}: ${names}`), id);
  }
  if (graph.nodes.has(INPUT_REF))
    report(
      error('reserved-id', `The name ${INPUT_REF} is reserved for trigger input and cannot be a node ID.`),
      INPUT_REF,
    );
  if (!graph.nodes.has(start))
    report(error('start-missing', start ? `Start node not found: ${start}` : 'Select a start node.', ['start']));
  for (const edge of edges) {
    const from = graph.nodes.get(edge.from);
    const to = graph.nodes.get(edge.to);
    const label = `${graph.label(edge.from)} → ${graph.label(edge.to)}`;
    if (!from || !to)
      report(
        error('edge-unknown-node', `The edge refers to a missing node: ${label}`, undefined, { edge: label }),
        from?.id ?? to?.id,
      );
    if (!from) continue;
    if (from.type === 'switch') {
      if (edge.when !== 'default' && !from.cases.some((entry) => entry.id === edge.when))
        report(error('switch-edge', 'Select a valid case or the default branch.'), from.id);
      continue;
    }
    if (from.type === 'condition' && typeof edge.when !== 'boolean')
      report(
        error('edge-when', `An edge from a condition node requires a true or false value for when: ${label}`),
        from.id,
      );
    if (from.type !== 'condition' && edge.when !== undefined)
      report(error('edge-when', `Only condition and switch edges can specify when: ${label}`), from.id);
  }
  for (const node of nodes) {
    const { id, type } = node;
    const out = graph.outgoing(id);
    if (type === 'end' && out.length) report(error('end-edge', 'An end node cannot have outgoing edges.'), id);
    if (type === 'user-input') {
      const question = typeof node.question === 'string' ? node.question : node.question.template;
      if (!question.trim()) report(error('input-question', 'Enter a question.', ['question']), id);
      if (
        node.options &&
        (node.initial !== undefined ||
          !node.options.length ||
          node.options.some((value) => !value.trim()) ||
          new Set(node.options).size !== node.options.length)
      )
        report(error('input-options', 'Enter unique, nonblank choices without an initial value.', ['options']), id);
    }
    if (type === 'switch') {
      const ids = new Set(node.cases.map((entry) => entry.id));
      const values = new Set(node.cases.map((entry) => entry.value));
      if (
        !node.cases.length ||
        ids.has('default') ||
        ids.size !== node.cases.length ||
        values.size !== node.cases.length ||
        node.cases.some(({ value }) => typeof value === 'string' && !value.trim())
      )
        report(
          error('switch-cases', 'Enter unique, nonblank values and unique case IDs other than default.', ['cases']),
          id,
        );
      const counts = Map.groupBy(out, (edge) => edge.when);
      if ([...ids, 'default'].some((key) => counts.get(key)?.length !== 1))
        report(error('switch-connections', 'Connect each case and the default branch exactly once.'), id);
      continue;
    }
    if (type !== 'condition') {
      if (out.length > 1)
        report(error('edge-count', 'Only conditions and switches can have more than one outgoing edge.'), id);
      continue;
    }
    for (const branch of [true, false]) {
      const label = branch ? 'true' : 'false';
      const count = out.filter((e) => e.when === branch).length;
      if (count > 1) report(error('edge-count', `The ${label} branch can have only one outgoing edge.`), id);
      if (!count)
        report(
          warning('condition-branch-missing', `The ${label} branch has no target node.`, undefined, { branch: label }),
          id,
        );
    }
  }
  if (graph.hasCycle()) report(error('cycle', 'Workflows cannot contain cycles.'));
  if (graph.nodes.has(start))
    for (const { id } of nodes) {
      if (!graph.reachable.has(id))
        report(warning('unreachable', `Node ${graph.label(id)} is unreachable from the start node.`), id);
    }
  if (!triggers.length) report(warning('no-trigger', 'Add a trigger before creating tasks.', ['triggers']));
}

function sessionFromProblem(graph: WorkflowGraph, node: AgentNode): string | null {
  const { session } = node;
  if (session?.mode !== 'continue') return null;
  const target = graph.nodes.get(session.from);
  const from = graph.label(session.from);
  if (!target) return `Cannot reuse a session from a missing node: ${from}`;
  if (target.id === node.id) return 'A node cannot reuse its own session.';
  if (target.type !== 'agent') {
    return `Only agent nodes provide sessions to reuse: ${from}`;
  }
  const order = graph.precedence(target.id, node.id);
  if (order === 'never') {
    return `Cannot reuse a session from ${from} because it cannot run before this node.`;
  }
  if (graph.nodes.has(graph.definition.start) && order !== 'always')
    return 'Cannot reuse the session because some paths skip the selected node.';
  if (node.agent !== target.agent) return 'Session reuse requires the same agent.';
  if (node.model !== target.model) return 'Session reuse requires the same model.';
  return null;
}

function pluginIssues(
  { use, inputs = {}, profile }: PluginNode,
  shape: PluginNodeShape | undefined,
  ctx: ValidateContext,
) {
  if (!shape) return [warning('unknown-plugin', `No loaded plugin provides node ${use}.`, ['use'], { use })];
  const issues = inputIssues(shape.input, inputs, use);
  for (const [name, binding] of Object.entries(inputs)) {
    if (!isTemplate(binding)) continue;
    const type = propertySchema(shape.input, name)?.type;
    if (type === undefined || type === 'string' || (Array.isArray(type) && type.includes('string'))) continue;
    const shown = Array.isArray(type) ? type.join(', ') : String(type);
    issues.push(
      error(
        'template-not-text',
        `Input ${name} of ${use} expects ${shown} and cannot accept a text template.`,
        ['inputs', name],
        { expected: shown, field: name },
      ),
    );
  }
  return [...issues, ...profileIssues(shape, profile, ctx)];
}

function checkRefs(graph: WorkflowGraph, plugins: Map<string, PluginNodeShape>, report: Report) {
  for (const node of graph.definition.nodes) {
    const refs = refsOf(node);
    if (!refs.length) continue;
    for (const { path, ref, written } of refs) {
      const where = path.join('.');
      if (ref.startsWith('$')) {
        if (!isBuiltinRef(ref)) {
          report(
            error('ref-unknown-builtin', `Unknown built-in variable in ${where}: ${written}`, path, { ref: written }),
            node.id,
          );
        }
        continue;
      }
      const parsed = parseRef(ref);
      if (!parsed) {
        report(
          error(
            'ref-syntax',
            `Invalid reference ${JSON.stringify(written)} in ${where}. Use a node ID or input followed by an optional dot and property name.`,
            path,
            { ref: written },
          ),
          node.id,
        );
        continue;
      }
      const shown = describeRef(parsed, graph.label);
      const issue = (kind: typeof error, code: string, reason: string) =>
        report(kind(code, `${where} — ${reason}: ${shown}`, path, { ref: shown }), node.id);
      if (parsed.source === INPUT_REF && graph.definition.taskMode === 'batch' && parsed.property !== undefined) {
        issue(
          error,
          'ref-unknown-property',
          'The reference points to an array property. Use the full input in batch mode',
        );
        continue;
      }
      let schema = graph.definition.input;
      if (parsed.source !== INPUT_REF) {
        const source = graph.nodes.get(parsed.source);
        if (!source) {
          issue(error, 'ref-unknown-node', 'The referenced node does not exist');
          continue;
        }
        const plugin = source.type === 'plugin' ? plugins.get(source.use) : undefined;
        if (
          source.type === 'condition' ||
          source.type === 'switch' ||
          source.type === 'end' ||
          (plugin && !plugin.output)
        ) {
          issue(error, 'ref-no-result', 'The referenced node produces no result');
          continue;
        }
        const order = graph.precedence(source.id, node.id);
        if (order === 'never') issue(error, 'ref-never-before', 'The referenced node cannot run before this node');
        else if (graph.reachable.has(node.id) && order === 'sometimes')
          issue(
            warning,
            'ref-maybe-missing',
            'Some paths skip the referenced node. The task stops with an error on those paths',
          );
        schema =
          source.type === 'agent' ? source.output : source.type === 'user-input' ? { type: 'string' } : plugin?.output;
        if (parsed.property !== undefined && source.type === 'agent' && !schema)
          issue(warning, 'ref-unknown-property', 'The referenced node returns text, which has no properties');
      }
      if (parsed.property !== undefined && !permitsProperty(schema, parsed.property)) {
        const owner = parsed.source === INPUT_REF ? 'workflow input schema' : 'output schema';
        issue(warning, 'ref-unknown-property', `The referenced property is missing from the ${owner}`);
      }
    }
  }
}

export const validateWorkflow: ValidateWorkflow = (input, context) => {
  const { definition, errors } = parseDefinition(input);
  const warnings: Issue[] = [];
  if (!definition) return { definition, errors, warnings };
  const collect = ({ level, ...issue }: RuleIssue, node?: string, trigger?: string) => {
    (level === 'error' ? errors : warnings).push(defined({ ...issue, node, trigger }));
  };
  const graph = new WorkflowGraph(definition);
  const plugins = new Map(context.pluginNodes.map((p) => [p.use, p]));
  checkGraph(graph, collect);
  for (const [id, group] of Map.groupBy(definition.triggers, (t) => t.id)) {
    if (group.length > 1) collect(error('duplicate-id', `Multiple triggers share ID ${id}.`), undefined, id);
  }
  for (const trigger of definition.triggers) {
    for (const issue of context.checkTrigger(trigger, definition, context)) collect(issue, undefined, trigger.id);
  }
  for (const node of definition.nodes) {
    if (node.type === 'agent') {
      for (const issue of agentIssues(node, context)) collect(issue, node.id);
      const problem = sessionFromProblem(graph, node);
      if (problem) collect(error('session-from', problem, ['session', 'from']), node.id);
    }
    if (node.type === 'plugin') {
      for (const issue of pluginIssues(node, plugins.get(node.use), context)) collect(issue, node.id);
    }
  }
  checkRefs(graph, plugins, collect);
  return { definition: errors.length ? null : definition, errors, warnings };
};
