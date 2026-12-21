import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { posix as path } from 'node:path';
import { isBuiltin } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';
import { sources } from '../scripts/sources.js';
import { koDiagnostics } from '../packages/view/src/i18n/diagnostics.ts';

const files = new Set(sources());
const edges = [];
const runtime = new Map();
const all = new Map();
const external = [];
const strings = [];
const diagnostics = [];
const connections = [];
const network = new Set([
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
]);
const classes = new Map();
const view = 'packages/view/src/';
const classNames = (css) =>
  Array.from(
    css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .matchAll(/\.([a-z][\w-]*-[a-z][\w-]*)/g),
    (m) => m[1],
  );
const shared = new Set(classNames(readFileSync(view + 'index.css', 'utf8')));

function resolve(from, name) {
  const file = path.join(path.dirname(from), name);
  if (file.endsWith('.json') && existsSync(file)) return file;
  return [
    file,
    file.replace(/\.js$/, '.ts'),
    file + '.ts',
    file + '.tsx',
    file + '/index.ts',
    file + '/index.tsx',
  ].find((f) => files.has(f));
}

function recordDiagnostic(file, code, params) {
  if (!code) return;
  if (ts.isConditionalExpression(code)) {
    recordDiagnostic(file, code.whenTrue, params);
    recordDiagnostic(file, code.whenFalse, params);
  }
  if (!ts.isStringLiteralLike(code)) return;
  const fields = !params
    ? []
    : ts.isObjectLiteralExpression(params)
      ? params.properties.map((prop) => prop.name?.text)
      : undefined;
  diagnostics.push({ file, code: code.text, fields });
}

function inspect(file) {
  const text = readFileSync(file, 'utf8');
  const link = (line, name, type = false) => {
    const at = `${file}:${line} → ${name}`;
    assert.doesNotMatch(name, /^(?:file:|\/)/, at);
    if (!name.startsWith('.')) {
      external.push({ file, name, type, at });
      return;
    }
    const target = resolve(file, name);
    assert.ok(target, 'reference outside product code ' + at);
    edges.push({ file, target, type, at });
    all.get(file).add(target);
    if (!type) runtime.get(file).add(target);
  };
  if (file.endsWith('.css')) {
    // index.css owns global design tokens and component classes.
    if (file.startsWith(view) && !file.endsWith('/index.css')) {
      for (const name of classNames(text)) {
        if (
          shared.has(name) ||
          name.startsWith('react-flow') ||
          name.startsWith('a2ui-')
        )
          continue;
        const owners = classes.get(name) ?? new Set();
        owners.add(file);
        classes.set(name, owners);
      }
    }
    for (const match of text.matchAll(
      /@(?:import|reference)\s+['"]([^'"]+)['"]/g,
    )) {
      link(text.slice(0, match.index).split('\n').length, match[1]);
    }
    return;
  }
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function visit(node) {
    const add = (name, type) =>
      link(
        tree.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        name,
        type,
      );
    if (
      file.startsWith(view) &&
      (ts.isStringLiteralLike(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node))
    ) {
      strings.push({
        file,
        text: node.text,
        line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      });
    }
    if (
      file.startsWith(view) &&
      ((ts.isIdentifier(node) && network.has(node.text)) ||
        (ts.isElementAccessExpression(node) &&
          network.has(node.argumentExpression.text)))
    ) {
      const line = tree.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      connections.push({ file, at: `${file}:${line} → ${node.getText()}` });
    }
    if (file.startsWith('packages/core/src/')) {
      if (
        ts.isCallExpression(node) &&
        ['diagnostic', 'error', 'warning'].includes(node.expression.text)
      ) {
        const [code, , values, fields] = node.arguments;
        recordDiagnostic(
          file,
          code,
          node.expression.text === 'diagnostic' ? values : fields,
        );
      }
      if (ts.isObjectLiteralExpression(node)) {
        const value = Object.fromEntries(
          node.properties.map((prop) => [prop.name?.text, prop.initializer]),
        );
        if (value.message) recordDiagnostic(file, value.code, value.params);
      }
    }
    // With verbatimModuleSyntax, even import { type X } emits an empty import in JavaScript.
    if (ts.isImportDeclaration(node)) {
      add(node.moduleSpecifier.text, node.importClause?.isTypeOnly);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      add(node.moduleSpecifier.text, node.isTypeOnly);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node.moduleReference.expression.text, node.isTypeOnly);
    } else if (ts.isImportTypeNode(node)) {
      add(node.argument.literal.text, true);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        node.expression.text === 'require')
    ) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) add(arg.text, false);
      else
        assert.equal(
          file,
          'packages/core/src/plugins/repo.ts',
          'only the plugin loader can use dynamic entry points',
        );
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

for (const file of files) {
  all.set(file, new Set());
  runtime.set(file, new Set());
  inspect(file);
}

test('matches literal Core diagnostic codes and parameter names to the UI catalog', () => {
  for (const { file, code, fields } of diagnostics) {
    assert.ok(Object.hasOwn(koDiagnostics, code), file + ' · ' + code);
    if (!fields) continue;
    for (const [, name] of koDiagnostics[code].matchAll(/\{(\w+)\}/g))
      assert.ok(
        name === 'message' || fields.includes(name),
        file + ' · ' + code + ' · ' + name,
      );
  }
});

function acyclic(graph) {
  const complete = new Set(),
    path = [];
  function visit(key) {
    if (complete.has(key)) return;
    assert.ok(!path.includes(key), [...path, key].join(' → '));
    path.push(key);
    for (const child of graph.get(key) ?? []) visit(child);
    path.pop();
    complete.add(key);
  }
  for (const key of graph.keys()) visit(key);
}
test('has no runtime import cycles between files', () => acyclic(runtime));
test('has no import cycles even with type imports and re-exports', () =>
  acyclic(all));

test('enforces package boundaries and adapter dependencies', () => {
  for (const { file, target, at } of edges)
    assert.equal(file.split('/')[1], target.split('/')[1], at);
  for (const { file, name, type, at } of external) {
    const pkg = file.split('/')[1];
    assert.notEqual(
      pkg,
      'workflow',
      `Workflow rules must run without external dependencies: ${at}`,
    );
    if (name.startsWith('@yes-chef/')) {
      if (file.startsWith(view)) assert.notEqual(area(file), 'ui', at);
      if (name === '@yes-chef/workflow')
        assert.ok(['core', 'view'].includes(pkg), at);
      else if (name === '@yes-chef/core') assert.equal(pkg, 'desktop', at);
      else
        assert.ok(pkg !== 'core' && name === '@yes-chef/core/api' && type, at);
    }
    if (name === 'electron' || name.startsWith('electron/'))
      assert.equal(pkg, 'desktop', at);
    if (name.startsWith('@anthropic-ai/'))
      assert.ok(file.startsWith('packages/core/src/agents/claude/'), at);
    if (
      name === 'hono' ||
      name.startsWith('@hono/') ||
      name.startsWith('hono/')
    )
      assert.ok(file.includes('/core/src/http/'), at);
    if (file.startsWith(view))
      assert.ok(!isBuiltin(name) && !name.startsWith('node:'), at);
    if (name.startsWith('@a2ui/')) assert.ok(file.includes('/src/a2ui/'), at);
    if (name === '@radix-ui/react-dialog')
      assert.equal(source(file), 'ui/Dialog', at);
    if (/^jsonjoy-builder(\/|$)/.test(name))
      assert.match(
        source(file),
        /^screens\/workflow-editor\/(SchemaFields|schema-labels)$/,
        at,
      );
    if (name.startsWith('@xyflow/'))
      assert.match(source(file), /^(graph|a2ui)\/|^ui\/FlowControls$/, at);
    if (/\/core\/src\/(engine|http)\//.test(file))
      assert.doesNotMatch(name, /^(node:)?(fs|child_process)(\/|$)/, at);
  }
});

const source = (file) =>
  file.replace(/^packages\/[^/]+\/src\//, '').replace(/\.tsx?$/, '');
const area = (file) => source(file).split('/')[0];
const entry = (file) => file.split('/').slice(0, 4).join('/');

test('has no module cycles even with type imports', () => {
  const modules = new Map();
  const moduleOf = (entry) =>
    entry.startsWith('packages/core/plugins/')
      ? entry.split('/').slice(0, 4).join('/')
      : [entry.split('/')[1], area(entry)].join('/');
  for (const { file, target } of edges) {
    const from = moduleOf(file),
      to = moduleOf(target);
    if (from === to) continue;
    if (!modules.has(from)) modules.set(from, new Set());
    modules.get(from).add(to);
  }
  acyclic(modules);
});

test('keeps HTTP handlers on the engine contract and injects stores and implementations at startup', () => {
  for (const { file, target, at, type } of edges) {
    if (file.startsWith('packages/core/plugins/')) {
      assert.equal(entry(file), entry(target), at);
      continue;
    }
    if (!file.startsWith('packages/core/src/')) continue;
    assert.ok(target.startsWith('packages/core/src/'), at);
    const from = area(file),
      to = area(target),
      path = source(target);
    if (/^agents\/[^/]+\//.test(path) && from !== 'core')
      assert.ok(
        from === 'agents' && source(file).split('/')[1] === path.split('/')[1],
        at,
      );
    const adapter = source(file).match(/^agents\/([^/]+)\//)?.[1];
    if (adapter && to === 'agents')
      assert.ok(
        path.startsWith(`agents/${adapter}/`) ||
          path === 'agents/adapter' ||
          path === 'agents/command-access' ||
          path === 'agents/env',
        at,
      );
    if (from === to) continue;
    if (from === 'http')
      assert.ok(
        path === 'engine/types' ||
          path === 'json' ||
          (path === 'api-types' && type),
        at,
      );
    if (to === 'http') assert.equal(from, 'core', at);
    if (to === 'engine')
      assert.ok(
        from === 'core' ||
          from === 'http' ||
          (from === 'api-types' && type && path === 'engine/contracts'),
        at,
      );
    if (to === 'api-types') assert.ok(from === 'http' && type, at);
    if (from === 'engine') {
      assert.doesNotMatch(
        path,
        /^(store\/(?!types)|system\/(?!types)|config\/(?!types)|profiles\/(?!types|secrets)|plugins\/(?!types|shapes|nls)|workflow\/repo|agents\/[^/]+\/|files$)/,
        at,
      );
    }
    if (['plugins', 'profiles', 'workflow'].includes(from))
      assert.ok(
        [
          'json',
          'json-schema',
          'identifiers',
          'errors',
          'files',
          'serial',
          'languages',
          'order',
        ].includes(to),
        at,
      );
    if (from === 'records') assert.ok(type, at);
    if (from === 'store')
      assert.ok(
        ['files', 'serial', 'json', 'errors', 'records', 'order'].includes(
          to,
        ) ||
          (type && path === 'plugins/contract'),
        at,
      );
    if (from === 'agents')
      assert.ok(['errors', 'json', 'identifiers'].includes(to), at);
  }
});

test('assembles screens in the router and uses public APIs for shared modules', () => {
  for (const { file, target, at } of edges) {
    if (
      !file.startsWith('packages/view/src/') ||
      target.endsWith('/src/index.css')
    )
      continue;
    const from = area(file),
      to = area(target),
      path = source(target);
    if (to === 'screens' && source(file) !== 'app/RouteView') {
      assert.equal(from, 'screens', at);
      assert.equal(source(file).split('/')[1], path.split('/')[1], at);
    }
    if (from === to) continue;
    if (path === 'api/stream') assert.equal(from, 'app', at);
    if (target.endsWith('.css')) assert.equal(source(file), 'index.css', at);
    if (to === 'app') assert.equal(from, 'main', at);
    // Screens use only module entry points. Schema operations must work without React controls.
    if (
      path.includes('/') &&
      !path.endsWith('.css') &&
      !['screens', 'app'].includes(to)
    ) {
      assert.ok(
        [
          to + '/index',
          'forms/schema',
          'tasks/model',
          'plugins/model',
          'plugins/PluginIcon',
          'plugins/ProfileDialog',
          'plugins/ProfileSelect',
          'plugins/catalog',
          'ui/FlowControls',
          'ui/MarkdownText',
          'ui/Dialog',
          'ui/Picker',
          'graph/NodeIcon',
          'graph/NodePicker',
          'conversation/Timeline',
          'conversation/CodeCard',
          'conversation/Markdown',
          'api/stream',
          'workflow/WorkflowIcon',
          'api/paths',
          'a2ui/A2uiView',
        ].includes(path),
        at,
      );
    }
    if (['json', 'errors', 'diagram', 'router'].includes(from)) assert.fail(at);
    if (from === 'i18n' || from === 'api') assert.equal(to, 'errors', at);
    if (from === 'graph')
      assert.ok(
        [
          'ui',
          'diagram',
          'i18n',
          'json',
          'theme',
          'workflow',
          'plugins',
        ].includes(to),
        at,
      );
    if (from === 'a2ui')
      assert.ok(['theme', 'ui', 'diagram', 'i18n'].includes(to), at);
    if (from === 'conversation')
      assert.ok(['ui', 'i18n', 'a2ui', 'json'].includes(to), at);
    if (from === 'theme' || from === 'ui') assert.equal(to, 'i18n', at);
    if (from === 'forms') assert.ok(['ui', 'i18n', 'json'].includes(to), at);
    if (from === 'workflow')
      assert.ok(
        to === 'json' ||
          to === 'i18n' ||
          (source(file) === 'workflow/WorkflowIcon' && to === 'ui'),
        at,
      );
    if (from === 'status') assert.ok(to === 'i18n' || to === 'ui', at);
    if (from === 'tasks')
      assert.ok(['ui', 'i18n', 'api', 'router', 'status'].includes(to), at);
    if (from === 'plugins')
      assert.ok(['ui', 'json', 'i18n', 'api', 'forms'].includes(to), at);
  }
});

const owner = (file) =>
  area(file) === 'screens'
    ? source(file).split('/').slice(0, 2).join('/')
    : area(file);

test('keeps HTTP, streams and direct query cache updates in the API layer', () => {
  for (const { file, at } of connections) {
    assert.equal(area(file), 'api', at);
    assert.notEqual(source(file), 'api/paths', at);
  }
  for (const { file, text, line } of strings) {
    if (text.startsWith('/api/'))
      assert.equal(area(file), 'api', `${file}:${line} → ${text}`);
  }
  for (const { file, name, at } of external) {
    if (!file.startsWith(view)) continue;
    if (name.startsWith('@tanstack/'))
      assert.ok(area(file) === 'api' || source(file) === 'app/App', at);
  }
});

test('keeps unique CSS classes scoped to individual screens or modules', () => {
  for (const [name, paths] of classes) {
    assert.equal(
      new Set([...paths].map(owner)).size,
      1,
      [name, ...paths].join(' '),
    );
  }
  for (const { file, text, line } of strings) {
    for (const [name] of text.matchAll(/[\w-]+-[\w-]+/g)) {
      const paths = classes.get(name);
      if (paths)
        for (const path of paths)
          assert.equal(
            owner(file),
            owner(path),
            `${file}:${line} → .${name} (${path})`,
          );
    }
  }
});

test('prevents shared UI from using screen-specific translation keys', () => {
  const screens = {
    editor: 'workflow-editor',
    detail: 'workflow-detail',
    chat: 'chats',
  };
  for (const { file, text, line } of strings) {
    const section = /^screen\.(\w+)\./.exec(text)?.[1];
    if (!section || area(file) === 'i18n') continue;
    assert.equal(
      owner(file),
      'screens/' + (screens[section] ?? section),
      `${file}:${line} → ${text}`,
    );
  }
});

// Follow imports from each entry point to the loaded module, including re-exports and intermediate files.
function dependencies(graph, roots, blocked, blockedExternal) {
  const seen = new Set(),
    violations = new Set();
  function walk(file, chain) {
    if (seen.has(file)) return;
    seen.add(file);
    for (const { file: origin, name, type, at } of external) {
      if (
        origin === file &&
        (!type || graph === all) &&
        blockedExternal(name, type)
      )
        violations.add([...chain, at].join(' → '));
    }
    for (const child of graph.get(file) ?? []) {
      if (blocked(child)) violations.add([...chain, child].join(' → '));
      else walk(child, [...chain, source(child)]);
    }
  }
  for (const file of files) if (roots(file)) walk(file, [file]);
  assert.deepEqual([...violations], []);
}

test('wires plugins and secrets at startup and passes only the required capabilities to the runner', () => {
  dependencies(
    all,
    (file) =>
      file.startsWith('packages/core/src/engine/') &&
      !['engine/engine', 'engine/plugins'].includes(source(file)),
    (file) => source(file) === 'engine/plugins',
    () => false,
  );
});

test('keeps engine and workflow validation from indirectly loading file, scheduler, or SDK implementations', () => {
  dependencies(
    runtime,
    (file) =>
      file.startsWith('packages/core/src/') &&
      /^(engine\/|workflow\/validate$)/.test(source(file)),
    (file) =>
      /^(agents\/[^/]+\/|store\/|system\/|files$|http\/|plugins\/repo|profiles\/store|workflow\/repo|config\/config-store|triggers\/scheduler)/.test(
        source(file),
      ),
    (name) =>
      !['node:crypto', 'node:path', 'ajv', '@yes-chef/workflow'].includes(name),
  );
});

test('keeps HTTP, engine public contracts, and extension contracts disconnected from implementation or repository modules', () => {
  dependencies(
    all,
    (file) =>
      file.startsWith('packages/core/src/') &&
      /^(api-types|engine\/(?:types|contracts)|plugins\/contract|agents\/adapter)$/.test(
        source(file),
      ),
    (file) =>
      !/^(api-types|engine\/contracts|agents\/adapter|plugins\/contract|(?:config|nodes|plugins|profiles|system|workflow)\/types|records|languages|json|errors)$/.test(
        source(file),
      ),
    (name, type) => name !== '@yes-chef/workflow' || !type,
  );
});

test('keeps assistant conversation, trigger list, agent turn, and plugin metadata from referencing the task executor', () => {
  dependencies(
    all,
    (file) =>
      file.startsWith('packages/core/src/') &&
      /^engine\/(chats|lists|turn|plugins|runtime|workflows)$/.test(
        source(file),
      ),
    (file) => /^engine\/(tasks\/|engine$)/.test(source(file)),
    () => false,
  );
});

test('keeps screen calculation rules from importing React, API, or CSS even when reexported', () => {
  const rules = [
    /^workflow\/(?!WorkflowIcon$)/,
    /^(diagram|json|errors|ui\/filter|forms\/schema|plugins\/model|tasks\/model)$/,
    /^graph\/(card|choices|layout|place|session-groups|route)$/,
    /^conversation\/(format|message|highlight|rows)$/,
    /^a2ui\/(action|flow|flow-route|ids)$/,
    /^screens\/[^/]+\/(ops|refs|value|profiles|input-form|summary|tasks|steps|schema-rows|list|triggers|options|chip-dom)$/,
    /^app\/sidebar\/(tasks|groups)$/,
  ];
  dependencies(
    runtime,
    (file) =>
      file.startsWith(view) && rules.some((rule) => rule.test(source(file))),
    (file) =>
      file.endsWith('.tsx') || file.endsWith('.css') || area(file) === 'api',
    (name) =>
      /^(react|@tanstack|@xyflow|@radix-ui|jsonjoy-builder|lucide-react|zustand)(\/|$)/.test(
        name,
      ),
  );
});

test('uses graph data from the screen without starting queries directly or indirectly', () => {
  dependencies(
    runtime,
    (file) => file.startsWith(view) && area(file) === 'graph',
    (file) => area(file) === 'api' && source(file) !== 'api/paths',
    (name) => /^@tanstack\//.test(name),
  );
});

// Share types, but load optional features only where they are used.
test('keeps basic UI and query hook entry points from importing dedicated renderer, modal, or stream', () => {
  const roots = [
    'ui/index',
    'api/index',
    'conversation/index',
    'plugins/catalog',
    'graph/NodeIcon',
    'graph/NodePicker',
    'screens/chats/ChatComposer',
  ];
  dependencies(
    runtime,
    (file) => file.startsWith(view) && roots.includes(source(file)),
    (file) =>
      /^(api\/stream|plugins\/Profile(Dialog|Select)|graph\/WorkflowGraph|conversation\/Timeline|ui\/(MarkdownText|FlowControls|Dialog))$/.test(
        source(file),
      ),
    (name) => /^(react-markdown|@xyflow\/|@radix-ui\/)/.test(name),
  );
});
