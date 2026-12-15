/**
 * Register the yes-chef and A2UI basic catalogs together. A2UI v1.0 lets each component specify its own `@catalogId`.
 * Merging the catalogs would invalidate the IDs in the basic catalog’s instructions and examples. The UI registers
 * the implementations under the names below.
 */
import catalog from './catalog/yes-chef.json' with { type: 'json' };

export const A2UI_CATALOG_ID = 'urn:yes-chef:a2ui:catalog:v1';

/** Component that draws flowcharts, sequence diagrams, and state diagrams using Mermaid text */
export const DIAGRAM_COMPONENT = 'Diagram';

/** Component that follows each step sequentially by receiving nodes, connections, and steps */
export const FLOW_SIMULATION_COMPONENT = 'FlowSimulation';

/** Catalog document displayed on screen. Basic components are not included */
export function a2uiCatalog(): unknown {
  return catalog;
}
