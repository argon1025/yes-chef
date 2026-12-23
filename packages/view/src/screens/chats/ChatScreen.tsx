import './chats.css';
import { ChatList } from './ChatList';
import { ChatView } from './ChatView';
import { NewChat } from './NewChat';

export function ChatScreen({ id }: { id?: string }) {
  return (
    <div className="flex min-h-0 flex-1">
      <ChatList current={id} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Only switching conversations resets the draft, attachments and selected workflows. */}
        {id === undefined ? <NewChat /> : <ChatView key={id} id={id} />}
      </div>
    </div>
  );
}
