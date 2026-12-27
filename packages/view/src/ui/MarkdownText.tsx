import type { ComponentProps } from 'react';
import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cx } from './cx';

const plugins = [remarkGfm];
export const MarkdownLink = ({ href, children }: ComponentProps<'a'>) => (
  <a href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
);
// Keep previews local, even if the source contains remote images.
const previewImages: Components = { img: ({ alt }) => <span>{alt}</span> };

export function MarkdownText({
  markdown,
  className,
  components,
  rehypePlugins,
  preview,
}: {
  markdown: string;
  className?: string;
  components?: Pick<Components, 'pre' | 'table' | 'a'>;
  rehypePlugins?: Options['rehypePlugins'];
  preview?: boolean;
}) {
  return (
    <div className={cx('md', className, preview && '[&_p]:whitespace-pre-wrap')}>
      <ReactMarkdown
        remarkPlugins={plugins}
        rehypePlugins={rehypePlugins}
        components={{ a: MarkdownLink, ...components, ...(preview && previewImages) }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}

export function renderMarkdownPreview(markdown: string, rehypePlugins?: Options['rehypePlugins']) {
  return <MarkdownText markdown={markdown} rehypePlugins={rehypePlugins} preview />;
}
