import { ConversationLayout } from './ConversationLayout';
import { memo, useContext, type ComponentProps } from 'react';
import type { ExtraProps } from 'react-markdown';
import { DiagramView } from '../mermaid/DiagramView';
import { MarkdownLink, MarkdownText } from '../ui/MarkdownText';
import { CodeCard } from './CodeCard';

type HastNode = NonNullable<ExtraProps['node']>;
type HastChild = HastNode['children'][number];

function textOf(node: HastChild | HastNode): string {
  if (node.type === 'text') return node.value;
  if ('children' in node) return node.children.map(textOf).join('');
  return '';
}

function CodeBlock({ node, children }: ComponentProps<'pre'> & ExtraProps) {
  const code = node?.children.find((child): child is HastNode => child.type === 'element' && child.tagName === 'code');
  if (!code) return <pre>{children}</pre>;
  const classes = code.properties.className;
  const language = (Array.isArray(classes) ? classes : []).map(String).find((name) => name.startsWith('language-'));
  const meta = (code.data as { meta?: unknown } | undefined)?.meta;
  const source = textOf(code).replace(/\n$/, '');
  if (language?.toLowerCase() === 'language-mermaid') return <DiagramView source={source} />;
  return (
    <CodeCard
      code={source}
      info={language?.slice('language-'.length) ?? ''}
      meta={typeof meta === 'string' ? meta : null}
    />
  );
}

/** The wide table is pushed to the side. */
function Table({ children }: ComponentProps<'table'>) {
  return (
    <div className="td-table w-scroll my-2.5 overflow-x-auto rounded-[9px] border border-w-line-2">
      <table>{children}</table>
    </div>
  );
}

function ConversationLink({ href, children }: ComponentProps<'a'>) {
  const { openWorkspaceFile } = useContext(ConversationLayout);
  if (openWorkspaceFile && href && !/^(https?:|mailto:|#)/i.test(href)) {
    return (
      <button type="button" className="cursor-pointer text-left underline" onClick={() => openWorkspaceFile(href)}>
        {children}
      </button>
    );
  }
  return <MarkdownLink href={href}>{children}</MarkdownLink>;
}
const blocks = { pre: CodeBlock, table: Table, a: ConversationLink };
export const Markdown = memo(function Markdown({ text, preview }: { text: string; preview?: boolean }) {
  return (
    <MarkdownText markdown={text} className="td-md min-w-0 text-w-md text-w-fg" components={blocks} preview={preview} />
  );
});
