/**
 * IDs of the components yes-chef adds to the A2UI basic catalog. The UI cannot import runtime values from Core, so
 * these repeat `A2UI_CATALOG_ID`, `DIAGRAM_COMPONENT`, and `FLOW_SIMULATION_COMPONENT` from
 * `packages/core/src/a2ui/catalog.ts`. Change both files together.
 */
export const YES_CHEF_CATALOG_ID = 'urn:yes-chef:a2ui:catalog:v1';

/** A component for drawing flowcharts, sequence diagrams, and state diagrams in Mermaid text format. */
export const DIAGRAM_COMPONENT = 'Diagram';

/** A component that follows each step sequentially by receiving nodes, connections, and steps. */
export const FLOW_SIMULATION_COMPONENT = 'FlowSimulation';
