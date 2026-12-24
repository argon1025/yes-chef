import './chats.css';
import type { WorkflowDraft } from '../../router';
import { ChatList } from './ChatList';
import { ChatView } from './ChatView';
import { NewChat } from './NewChat';

export function ChatScreen({ id, draft }: { id?: string; draft?: WorkflowDraft }) {
  return (
    <div className="flex min-h-0 flex-1">
      <ChatList current={id} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Switching conversations or opening a different repair target starts a fresh draft. */}
        {id === undefined ? (
          <NewChat key={draft && draft.mode + '/' + draft.workflow} draft={draft} />
        ) : (
          <ChatView key={id} id={id} />
        )}
      </div>
    </div>
  );
}
