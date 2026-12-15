import { describe, expect, it } from 'vitest';
import {
  A2UI_CATALOG_ID,
  DIAGRAM_COMPONENT,
  FLOW_SIMULATION_COMPONENT,
  a2uiCatalog,
} from './catalog.js';

describe('a2uiCatalog', () => {
  it('A2UI v1.0 component catalog document uses constant IDs', () => {
    expect(a2uiCatalog()).toMatchObject({
      protocolVersion: '1.0',
      catalogId: A2UI_CATALOG_ID,
    });
  });

  it('defines only two additional components with the same name as constant', () => {
    const catalog = a2uiCatalog() as { components: Record<string, unknown> };

    expect(Object.keys(catalog.components)).toEqual([
      DIAGRAM_COMPONENT,
      FLOW_SIMULATION_COMPONENT,
    ]);
  });
});
