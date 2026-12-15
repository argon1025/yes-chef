import { useT } from '../../i18n';
import { Screen, Icons } from '../../ui';
// The draft and transmission target are initialized only when the conversation ID changes
import './chats.css';
import { ChatList } from './ChatList';
import { ChatView } from './ChatView';
import { NewChat } from './NewChat';

export function ChatScreen({ id }: { id?: string }) {
  const t = useT();
  return (
    <Screen leading={<Icons.Sparkles size={17} className="text-w-fg-3" />} title={t('nav.chats')}>
      <div className="flex min-h-0 flex-1">
        <ChatList current={id} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {id === undefined ? <NewChat /> : <ChatView key={id} id={id} />}
        </div>
      </div>
    </Screen>
  );
}
