# Workflow graph

[`WorkflowGraph`](WorkflowGraph.tsx) renders the same definition in the read-only workflow detail screen and the editor. Edges show execution order. Input rows identify data sources. [Color bands](session-groups.ts) indicate planned session reuse. The [engine](../../../core/src/engine/tasks/history.ts) selects the actual session from run history.

## Editing

- [Canvas](canvas.ts) handles measurements, zoom, and dragging. [Placement](place.ts) applies coordinates. [Editor rules](../workflow/edit.ts) decide which connections are valid.
- Before adding, connecting, or deleting nodes, preserve the current layout with `graph.current?.pin(definition) ?? definition`. Opening a workflow alone must leave it unchanged.
- The [editor](../screens/workflow-editor/Editor.tsx) owns the definition. Supply `editable` and `onChange` to edit it, plus `createNode` to add nodes from open output handles.

## Tests

Without `ResizeObserver`, jsdom renders a list of triggers, the start block, and nodes. Use it for screen tests. For layout or drag behavior, call `stubFlowDom()` before rendering and `waitForGraph()` before assertions. See [test helpers](testing.ts) and [graph tests](WorkflowGraph.test.tsx).
