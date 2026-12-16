import { sameJson } from '../../json';
import { isFinished } from '../../tasks/model';
import type { NodeDefinition, TaskRecord, WorkflowDefinition, WorkflowDetail } from '@yes-chef/core/api';
import { useRef, useState } from 'react';
import { useCatalog } from '../../plugins/catalog';
import { useAgents, useSaveWorkflow } from '../../api';
import * as workflow from '../../workflow';
import { rejected, useValidation } from './useValidation';
import { WorkflowGraph, type WorkflowGraphHandle, changesLayout, addNode } from '../../graph';
import { navigate, type Route } from '../../router';
import { errorText, useT } from '../../i18n';
import { IconPicker } from './IconPicker';
import { Button, Screen, Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { useLeaveEditor } from './useLeaveEditor';
import { AddNodeButton } from './AddNodeButton';
import { DeleteWorkflow } from './DeleteWorkflow';
import { ProblemContext, useProblems } from '../../forms';
import { IssueList } from './IssueList';
import { NodePanel } from './NodePanel';
import { fieldId } from './fields';
import { newNode, newDefinition, duplicateNode, newTrigger, newTriggerId, editTrigger } from './ops';
import { blockFieldDomId, TriggerPanel, triggerDomId, AddTriggerButton, StartPanel } from './TriggerPanel';

interface EditorProps {
  detail?: WorkflowDetail;
  tasks?: readonly TaskRecord[];
}

function focusLater(panelId: string, field?: string) {
  requestAnimationFrame(() => {
    const target = field && document.getElementById(fieldId(field));
    if (target) {
      const details = target.closest('details');
      if (details) details.open = true;
      const control =
        target.querySelector<HTMLElement>('input:checked') ??
        target.querySelector<HTMLElement>('input, textarea, [contenteditable="true"], select') ??
        target.querySelector<HTMLElement>('button') ??
        target;
      control.focus();
      if (document.activeElement === control) return;
    }
    document.getElementById(panelId)?.focus();
  });
}

export function Editor({ detail, tasks }: EditorProps) {
  const t = useT();
  const id = detail?.id;
  const title = t(detail ? 'screen.editor.editTitle' : 'screen.editor.createTitle');
  const [initial] = useState(() => {
    if (detail) return detail.definition;
    const draft = newDefinition();
    const suffix = draft.triggers[0]!.id.slice(-4).toUpperCase();
    return { ...draft, name: t('screen.editor.newName', { suffix }) };
  });
  const openTasks = tasks?.filter((task) => !isFinished(task)).length ?? 0;
  const [definition, setDefinition] = useState(initial);
  /**
   * The ID of the selected node, if it's a start block, then `START_BLOCK_ID` (does not overlap with node ID),
   * otherwise null.
   */
  const [selected, setSelected] = useState<string | null>(null);
  const [wide, setWide] = useState(false);
  const select = (next: string | null) => {
    setSelected(next);
    if (next === null || next.startsWith('@')) setWide(false);
  };
  const graph = useRef<WorkflowGraphHandle>(null);
  /**
   * The definition written in the current visible location of the graph for a node that has no position. If graph
   * rendering fails, it remains unchanged.
   */
  const pin = (next: WorkflowDefinition) => graph.current?.pin(next) ?? next;
  /** Adjusts position to prevent other nodes from shifting when editing changes the automatic layout. */
  const apply = (next: WorkflowDefinition) => setDefinition(changesLayout(definition, next) ? pin(next) : next);
  const { report, count: problemCount } = useProblems();
  const save = useSaveWorkflow(id);
  const catalog = useCatalog();
  const agentQuery = useAgents();
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const missingName = !(nameDraft ?? definition.name).trim();
  const empty = definition.nodes.length === 0;
  const commitName = () => {
    if (nameDraft === null) return;
    const name = nameDraft.trim();
    if (name !== definition.name) setDefinition((current) => ({ ...current, name }));
    setNameDraft(null);
  };
  const { located, marks, errors, checked, onError } = useValidation(
    definition,
    missingName,
    catalog.plugins,
    detail,
    agentQuery.dataUpdatedAt,
  );
  const blockers = errors + problemCount;
  const disabled = empty || blockers > 0 || save.isPending;
  const dirty =
    problemCount > 0 || (nameDraft !== null && nameDraft.trim() !== definition.name) || !sameJson(definition, initial);
  const { destination, confirmLeave, stay } = useLeaveEditor(dirty);
  const back: Route = id === undefined ? { name: 'home' } : { name: 'workflow', id };
  const selectedNode = selected === null ? undefined : workflow.nodeById(definition, selected);

  const selectedTrigger = workflow.triggerNodes(definition).find((entry) => entry.id === selected);
  const addTrigger = (on: WorkflowDefinition['triggers'][number]['on']) => {
    const id = newTriggerId(definition.triggers.map((trigger) => trigger.id));
    const current = pin(definition);
    setDefinition({ ...current, triggers: [...current.triggers, newTrigger(on, id)] });
    select(workflow.triggerNodeId(id));
    focusLater(triggerDomId(id));
  };

  const panel = {
    catalog,
    agents: agentQuery,
    definition,
    onChange: setDefinition,
    located,
    onClose: () => select(null),
  };
  const createNode = (choice: workflow.NodeChoice, base: WorkflowDefinition) => newNode(choice, base, t);
  function insert(node: NodeDefinition) {
    setDefinition(addNode(pin(definition), node));
    select(node.id);
  }

  const pick = (item: workflow.LocatedIssue) => {
    if (item.node !== undefined) {
      select(item.node);
      focusLater('editor-node', item.field);
      return;
    }
    if (item.trigger !== undefined) {
      select(workflow.triggerNodeId(item.trigger));
      focusLater(triggerDomId(item.trigger), item.field);
      return;
    }
    if (workflow.onBlock(item)) {
      select(workflow.START_BLOCK_ID);
      focusLater(
        blockFieldDomId(item.field === 'input' || item.field === 'triggers' ? item.field : 'title'),
        item.field,
      );
      return;
    }
    if (item.field === 'name') setNameDraft(definition.name);
    else select(null);
  };

  function submit() {
    if (disabled) return;
    save.mutate({ definition }, { onError, onSuccess: (detail) => navigate({ name: 'workflow', id: detail.id }) });
  }
  const saveError = rejected(save.error) ? null : save.error;

  return (
    <ProblemContext value={report}>
      <Screen
        inert={save.isPending}
        leading={
          <IconPicker
            icon={definition.ui?.icon}
            onChange={(icon) => {
              const ui = { ...definition.ui };
              if (icon) ui.icon = icon;
              else delete ui.icon;
              const next = { ...definition };
              if (Object.keys(ui).length) next.ui = ui;
              else delete next.ui;
              setDefinition(next);
            }}
          />
        }
        title={
          nameDraft === null ? (
            <button
              type="button"
              className="flex max-w-full items-center gap-2 rounded-md py-1 pr-2 text-left hover:bg-w-hover"
              title={t('screen.editor.rename')}
              aria-description={t('screen.editor.rename')}
              onClick={() => setNameDraft(definition.name)}
            >
              <span className="sr-only">{title} </span>
              <span className={missingName ? 'text-w-red' : 'truncate'}>
                {definition.name.trim() || t('screen.editor.enterName')}
              </span>
              <Icons.Pencil size={14} className="shrink-0 text-w-fg-3" />
            </button>
          ) : (
            <input
              id="editor-workflow-name"
              className="w-input max-w-lg"
              autoFocus
              required
              aria-label={t('screen.editor.name')}
              aria-invalid={missingName}
              placeholder={t('screen.editor.nameExample')}
              value={nameDraft}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setNameDraft(event.target.value)}
              onBlur={commitName}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter') event.currentTarget.blur();
                if (event.key === 'Escape') setNameDraft(null);
              }}
            />
          )
        }
        actions={
          <>
            {blockers > 0 ? (
              <span id="editor-save-blocked" className="mr-1 text-w-sm text-w-red">
                {t('screen.editor.blocked', { count: blockers })}
              </span>
            ) : null}
            {id !== undefined ? <DeleteWorkflow tasks={tasks} id={id} name={initial.name.trim() || id} /> : null}
            <Button onClick={() => confirmLeave(back)}>{t('action.cancel')}</Button>
            <Button
              variant="primary"
              disabled={disabled}
              aria-describedby={blockers > 0 ? 'editor-save-blocked' : undefined}
              onClick={submit}
            >
              <Icons.Check size={14} />
              {t(save.isPending ? 'screen.editor.saving' : 'action.save')}
            </Button>
          </>
        }
      >
        {openTasks > 0 && (
          <p className="border-b border-w-line px-4 py-2 text-w-sm text-w-fg-2">
            {t('screen.editor.openTasks', { count: openTasks })}
          </p>
        )}
        {saveError ? (
          <p role="alert" className="border-b border-w-line px-4 py-2 text-w-red">
            {t('screen.editor.saveFailed', { reason: errorText(t, saveError) })}
          </p>
        ) : null}
        <div className="relative flex min-h-0 flex-1">
          <div inert={wide} className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center gap-1.5 border-b border-w-line px-3 py-2">
              <AddTriggerButton onAdd={addTrigger} />
              <AddNodeButton plugins={catalog.plugins} onPick={(choice) => insert(createNode(choice, definition))} />
              {empty ? <span className="ml-2 text-w-sm text-w-fg-2">{t('screen.editor.firstNode')}</span> : null}
            </div>
            <div className="relative min-h-0 flex-1">
              <WorkflowGraph
                catalog={catalog.plugins}
                ref={graph}
                editable
                definition={definition}
                onChange={apply}
                createNode={createNode}
                selected={selected}
                onSelect={select}
                marks={marks}
              />
            </div>
            {!empty || located.length > 0 ? (
              <IssueList located={located} definition={definition} checked={checked} onPick={pick} />
            ) : null}
          </div>
          {selected !== null ? (
            <aside
              aria-label={t('screen.editor.panel')}
              // relative: Places the screen-invisible label (sr-only) within the settings field. If not specified,
              // it's positioned relative to the surrounding text, and when focus shifts to an input, the entire
              // screen scrolls upward.
              key={selected}
              className="w-scroll relative w-[380px] shrink-0 overflow-y-auto border-l border-w-line"
              style={
                wide
                  ? { position: 'absolute', inset: 0, width: '100%', background: 'var(--color-w-panel)', zIndex: 10 }
                  : undefined
              }
              onKeyDown={(event) => {
                if (wide && event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing)
                  setWide(false);
              }}
            >
              {selected === workflow.START_BLOCK_ID ? (
                <StartPanel {...panel} onSelect={select} />
              ) : selectedTrigger ? (
                <TriggerPanel
                  {...panel}
                  entry={selectedTrigger}
                  workflowId={id}
                  onStart={() => select(workflow.START_BLOCK_ID)}
                  onDelete={() => {
                    const next = editTrigger(definition, selectedTrigger.index);
                    apply(next);
                    select(
                      workflow.triggerNodes(next).at(Math.min(selectedTrigger.index, next.triggers.length - 1))?.id ??
                        workflow.START_BLOCK_ID,
                    );
                  }}
                />
              ) : selectedNode ? (
                <NodePanel
                  {...panel}
                  node={selectedNode}
                  wide={wide}
                  onToggleWide={() => setWide(!wide)}
                  onDuplicate={() => insert(duplicateNode(selectedNode, definition, t))}
                  onDelete={() => {
                    apply(workflow.removeElements(definition, { nodes: [selectedNode.id] }));
                    select(null);
                  }}
                />
              ) : null}
            </aside>
          ) : null}
        </div>
      </Screen>
      {save.isPending && <span role="status" className="sr-only" aria-label={t('screen.editor.saving')} />}

      <Dialog
        open={destination !== null}
        onClose={stay}
        title={t('screen.editor.leave.title')}
        size="sm"
        confirm={{
          danger: true,
          label: t('screen.editor.leave.discard'),
          cancelLabel: t('screen.editor.leave.stay'),
          onClick: () => destination?.proceed(),
        }}
      >
        <p>{t('screen.editor.leave.body')}</p>
      </Dialog>
    </ProblemContext>
  );
}
