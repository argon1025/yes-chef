import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { A2UI_CATALOG_ID } from './catalog.js';
import { createA2uiProcessor, plainParts } from './processor.js';

/** Message that asks the user to choose between two buttons */
const ASK = `Please decide whether to continue with the plan.

<a2ui>
surface("main")
root = Card(body)
body = Column([question, buttons])
question = Text("Continue with the plan?")
buttons = Row([approveBtn, holdBtn])
approveBtn = Button(approveText, "primary", Event("approve", {step: "plan"}, userMessage="Approve"))
approveText = Text("Approve")
holdBtn = Button(holdText, "default", Event("hold", {step: "plan"}, userMessage="Hold"))
holdText = Text("Hold")
</a2ui>`;

/** Message displaying a screen with no actionable buttons */
const INFO_ONLY = `Summary.

<a2ui>
surface("info")
root = Text("Details")
</a2ui>`;

/** Block using a component not present in any component catalog */
const INVALID_BLOCK = `<a2ui>
surface("broken")
root = DiffBlock("a")
</a2ui>`;

const INVALID = `Here are the changes.

${INVALID_BLOCK}

Please confirm.`;

/** Block that embeds a diagram inside a basic component */
const DIAGRAM_BLOCK = `<a2ui>
surface("flow")
root = Card(body)
body = Column([title, chart])
title = Text("Order flow")
chart = Diagram(r"""
sequenceDiagram
  API->>Queue: "Place order"
  Queue->>Worker: Forward
""")
</a2ui>`;

const FLOW_BLOCK = `<a2ui>
surface("sim")
root = FlowSimulation([{id: "api", label: "Order API"}, {id: "queue", label: "Queue"}], [{from: "api", to: "queue"}], [{at: "api", note: "Order saved as PENDING"}, {at: "queue", note: "Publish message"}])
</a2ui>`;

const a2ui = createA2uiProcessor();

type A2uiPart = Extract<
  ReturnType<typeof a2ui.parse>[number],
  { type: 'a2ui' }
>;

/** Returns the components from the first message if a piece passes validation */
function componentsOf(part: unknown): Record<string, unknown>[] {
  expect(part).toMatchObject({ type: 'a2ui' });
  const [message] = (part as A2uiPart).messages as Array<{
    createSurface: { components: Record<string, unknown>[] };
  }>;
  return message!.createSurface.components;
}

describe('promptSnippet', () => {
  it('returns Express instruction with base and additional components', () => {
    expect(a2ui.promptSnippet).toContain('<a2ui>');
    expect(a2ui.promptSnippet).toContain('Button');
    expect(a2ui.promptSnippet).toContain('ChoicePicker');
    expect(a2ui.promptSnippet).toContain('Diagram(mermaid');
    expect(a2ui.promptSnippet).toContain('FlowSimulation(nodes');
    expect(a2ui.promptSnippet).toContain(A2UI_CATALOG_ID);
    expect(a2ui.promptSnippet.length).toBeGreaterThan(10_000);
  });
});

describe('parse', () => {
  it('splits mixed text and block message into text, a2ui segments in order', () => {
    const parts = a2ui.parse(`${ASK}\n\nDone.`);

    expect(parts.map((part) => part.type)).toEqual(['text', 'a2ui', 'text']);
    expect(parts[0]).toEqual({
      type: 'text',
      text: 'Please decide whether to continue with the plan.',
    });
    expect(parts[1]).toMatchObject({
      type: 'a2ui',
      surfaceId: 'main',
      hasAction: true,
      messages: [{ version: '1.0', createSurface: { surfaceId: 'main' } }],
    });
    expect(parts[2]).toEqual({ type: 'text', text: 'Done.' });
  });

  it('keeps hasAction as false when no action is present', () => {
    const parts = a2ui.parse(INFO_ONLY);

    expect(parts[1]).toMatchObject({
      type: 'a2ui',
      surfaceId: 'info',
      hasAction: false,
    });
  });

  it('keeps one text segment when no block is present', () => {
    expect(a2ui.parse('Plain text.')).toEqual([
      { type: 'text', text: 'Plain text.' },
    ]);
  });

  it('keeps a2ui-error with original text and error when invalid component is used', () => {
    const parts = a2ui.parse(INVALID);

    expect(parts.map((part) => part.type)).toEqual([
      'text',
      'a2ui-error',
      'text',
    ]);
    expect(parts[1]).toMatchObject({ type: 'a2ui-error', raw: INVALID_BLOCK });
    expect((parts[1] as { error: string }).error).toContain('DiffBlock');
    expect(parts[2]).toEqual({ type: 'text', text: 'Please confirm.' });
  });

  it('keeps correct block in screen when only one of two blocks is wrong', () => {
    const parts = a2ui.parse(`${INFO_ONLY}\n\n${INVALID_BLOCK}`);

    expect(parts.map((part) => part.type)).toEqual([
      'text',
      'a2ui',
      'a2ui-error',
    ]);
  });

  it('keeps text instead of the wrapper when a block is incorrectly wrapped', () => {
    const parts = a2ui.parse(
      `Before\n\n\`\`\`\n${INVALID_BLOCK}\n\`\`\`\n\nAfter`,
    );

    expect(parts).toMatchObject([
      { type: 'text', text: 'Before' },
      { type: 'a2ui-error', raw: INVALID_BLOCK },
      { type: 'text', text: 'After' },
    ]);
  });
});

describe('returns additional component', () => {
  it('keeps diagram component merged with base component, passes validation, and retains Mermaid text', () => {
    const parts = a2ui.parse(`Flow.\n\n${DIAGRAM_BLOCK}`);

    expect(parts.map((part) => part.type)).toEqual(['text', 'a2ui']);
    expect(parts[1]).toMatchObject({ surfaceId: 'flow', hasAction: false });
    expect(componentsOf(parts[1])).toContainEqual({
      id: 'chart',
      component: 'Diagram',
      '@catalogId': A2UI_CATALOG_ID,
      mermaid:
        '\nsequenceDiagram\n  API->>Queue: "Place order"\n  Queue->>Worker: Forward\n',
    });
  });

  it('keeps node, connection, and step data in flow simulation component and passes validation', () => {
    const parts = a2ui.parse(FLOW_BLOCK);

    expect(componentsOf(parts[0])).toEqual([
      {
        id: 'root',
        component: 'FlowSimulation',
        '@catalogId': A2UI_CATALOG_ID,
        nodes: [
          { id: 'api', label: 'Order API' },
          { id: 'queue', label: 'Queue' },
        ],
        edges: [{ from: 'api', to: 'queue' }],
        steps: [
          { at: 'api', note: 'Order saved as PENDING' },
          { at: 'queue', note: 'Publish message' },
        ],
      },
    ]);
  });

  it('diagram component without mermaid text returns a2ui-error', () => {
    const raw = `<a2ui>\nsurface("flow")\nroot = Diagram()\n</a2ui>`;

    const parts = a2ui.parse(`Before\n\n${raw}`);

    expect(parts).toMatchObject([
      { type: 'text', text: 'Before' },
      { type: 'a2ui-error', raw },
    ]);
    expect((parts[1] as { error: string }).error).toContain('mermaid');
  });

  it('flow simulation component with no end or steps returns a2ui-error', () => {
    const noTarget = `<a2ui>\nsurface("sim")\nroot = FlowSimulation([{id: "a", label: "A"}], [{from: "a"}], [{at: "a", note: "Start"}])\n</a2ui>`;
    const noSteps = `<a2ui>\nsurface("sim")\nroot = FlowSimulation([{id: "a", label: "A"}], [], [])\n</a2ui>`;

    const [first] = a2ui.parse(noTarget);
    const [second] = a2ui.parse(noSteps);

    expect(first).toMatchObject({ type: 'a2ui-error', raw: noTarget });
    expect((first as { error: string }).error).toContain('edges.0.to');
    expect(second).toMatchObject({ type: 'a2ui-error', raw: noSteps });
    expect((second as { error: string }).error).toContain('steps');
  });
});

describe('default component catalog file', () => {
  it('when path is provided reads the file instead of package folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'yes-chef-a2ui-'));
    try {
      const entry = createRequire(import.meta.url).resolve('@a2ui/web_core');
      const copied = join(dir, 'basic-catalog.json');
      await copyFile(
        join(
          dirname(dirname(entry)),
          'src/v1_0/schemas/catalogs/basic/catalog.json',
        ),
        copied,
      );

      const processor = createA2uiProcessor({ basicCatalogPath: copied });

      expect(processor.promptSnippet).toContain('ChoicePicker');
      expect(processor.parse(ASK).map((part) => part.type)).toEqual([
        'text',
        'a2ui',
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('when file not found at provided path throws with path notification', () => {
    expect(() =>
      createA2uiProcessor({ basicCatalogPath: '/missing/catalog.json' }),
    ).toThrow('/missing/catalog.json');
  });
});

describe('plainParts', () => {
  it('when A2UI is disabled response text keeps one text block', () => {
    expect(plainParts(INFO_ONLY)).toEqual([{ type: 'text', text: INFO_ONLY }]);
  });

  it('when text is empty or whitespace only returns no fragments', () => {
    expect(plainParts('')).toEqual([]);
    expect(plainParts(' \n ')).toEqual([]);
  });
});
