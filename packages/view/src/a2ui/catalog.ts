/**
 * Register both A2UI catalogs for agent-generated surfaces. Core sets `@catalogId` on each validated component and
 * omits a default catalog from `createSurface`. This lets MessageProcessor in @a2ui/web_core 0.17 resolve each
 * component against its own catalog.
 *
 * - The v1.0 `basicCatalog` provides custom elements rendered by `A2uiSurface`.
 * - The yes-chef catalog provides React implementations of `Diagram` and `FlowSimulation`.
 */
import type { ReactCatalogComponent } from '@a2ui/react';
import { Catalog, MessageProcessor, type ActionListener } from '@a2ui/web_core';
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1';
import { Diagram } from './Diagram';
import { FlowSimulation } from './FlowSimulation';
import { YES_CHEF_CATALOG_ID } from './ids';

const yesChefCatalog = new Catalog<ReactCatalogComponent>(YES_CHEF_CATALOG_ID, '1.0', [Diagram, FlowSimulation]);

/** Handler for receiving an A2UI message verified by the workflow engine. One per screen (`a2ui` fragment). */
export function createProcessor(onAction: ActionListener): MessageProcessor<ReactCatalogComponent> {
  return new MessageProcessor<ReactCatalogComponent>([basicCatalog, yesChefCatalog], onAction);
}
