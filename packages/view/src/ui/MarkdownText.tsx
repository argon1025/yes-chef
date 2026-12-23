import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';

const plugins = [remarkGfm];
const link: Components['a'] = ({ href, children }) => (
  <a href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
);

export function MarkdownText({
  markdown,
  className,
  components,
  rehypePlugins,
}: {
  markdown: string;
  className: string;
  components?: Pick<Components, 'pre' | 'table' | 'img'>;
  rehypePlugins?: Options['rehypePlugins'];
}) {
  return (
    <div className={`md ${className}`}>
      <ReactMarkdown remarkPlugins={plugins} rehypePlugins={rehypePlugins} components={{ a: link, ...components }}>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}

// Keep drafts local. Preview image descriptions without requesting remote URLs.
export function renderMarkdownPreview(markdown: string, rehypePlugins?: Options['rehypePlugins']) {
  return (
    <MarkdownText
      markdown={markdown}
      rehypePlugins={rehypePlugins}
      className="[&_p]:whitespace-pre-wrap"
      components={{ img: ({ alt }) => <span>{alt}</span> }}
    />
  );
}
