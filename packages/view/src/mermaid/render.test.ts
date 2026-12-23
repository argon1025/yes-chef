import { beforeEach, describe, expect, it, vi } from 'vitest';

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async (id: string, text: string) => {
    if (text.startsWith('oops')) throw new Error('Parse error on line 1');
    return { svg: `<svg id="${id}">${text}</svg>`, diagramType: 'flowchart' };
  }),
}));

vi.mock('mermaid', () => ({ default: mermaid }));

// The imported mermaid is remembered by the module, so it's reloaded each time during testing.
async function load() {
  vi.resetModules();
  return import('./render');
}

beforeEach(() => {
  mermaid.initialize.mockClear();
  mermaid.render.mockClear();
});

describe('renderMermaid', () => {
  it('initializes securely once at first drawing', async () => {
    const { renderMermaid } = await load();

    await renderMermaid('graph TD; A-->B');
    await renderMermaid('graph TD; B-->C');

    expect(mermaid.initialize).toHaveBeenCalledTimes(1);
    const config = mermaid.initialize.mock.calls[0]![0];
    expect(config).toMatchObject({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      fontSize: 13,
      themeVariables: { fontSize: '13px' },
      look: 'classic',
      suppressErrorRendering: true,
    });
    // Prevents changing security settings through instructions inside the diagram.
    expect(config.secure).toEqual(
      expect.arrayContaining([
        'securityLevel',
        'htmlLabels',
        'dompurifyConfig',
        'secure',
      ]),
    );
  });

  it('returns a new theme with the same security settings when color mode changes', async () => {
    const { renderMermaid } = await load();
    await renderMermaid('graph TD; A-->B', 'light');
    await renderMermaid('graph TD; B-->C', 'light');
    await renderMermaid('graph TD; B-->C', 'dark');
    expect(
      mermaid.initialize.mock.calls.map(([config]) => config.theme),
    ).toEqual(['neutral', 'dark']);
    expect(mermaid.initialize).toHaveBeenLastCalledWith(
      expect.objectContaining({ securityLevel: 'strict', htmlLabels: false }),
    );
  });

  it('returns SVG text with a unique ID for each diagram', async () => {
    const { renderMermaid } = await load();

    const first = await renderMermaid('graph TD; A-->B');
    const second = await renderMermaid('graph TD; A-->B');

    expect(first).toContain('graph TD; A-->B');
    expect(first).not.toBe(second);
  });

  it("rejects invalid text due to mermaid's specified reason", async () => {
    const { renderMermaid } = await load();

    await expect(renderMermaid('oops')).rejects.toThrow(
      'Parse error on line 1',
    );
  });
});
