'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { normaliseMath } from '@/lib/latex';
import { cn } from '@/lib/utils';

/**
 * Renders model output.
 *
 * Models answer in Markdown whether or not you ask them to, so printing the
 * text raw showed people literal `**asterisks**` and `- ` bullets. Nothing in
 * the product asked for them; they are an artefact of how the model writes.
 *
 * Raw HTML is deliberately not enabled. react-markdown ignores it by default,
 * and this text comes from a model that may be repeating something it read on
 * a web page or in an uploaded document — untrusted input, rendered into a
 * page holding a session cookie.
 *
 * Every element is styled here rather than through a typography plugin,
 * because the defaults are set for articles and this is a dense console.
 */
export function Markdown({ content, className }: { content: string; className?: string }) {
  // Models answer numeric questions in LaTeX; see lib/latex.ts.
  const text = normaliseMath(content);

  return (
    <div className={cn('text-sm leading-relaxed', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p className="mb-3 last:mb-0">{children}</p>,

          strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
          em: ({ children }) => <em className="italic">{children}</em>,
          del: ({ children }) => (
            <del className="text-muted-foreground line-through">{children}</del>
          ),

          h1: ({ children }) => (
            <h1 className="mb-2 mt-4 text-[15px] font-semibold tracking-[-0.012em] first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mb-2 mt-4 text-[15px] font-semibold tracking-[-0.012em] first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mb-1.5 mt-3.5 text-sm font-semibold first:mt-0">{children}</h3>
          ),

          ul: ({ children }) => (
            <ul className="mb-3 ml-1 list-outside list-disc space-y-1 pl-4 last:mb-0">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="mb-3 ml-1 list-outside list-decimal space-y-1 pl-4 last:mb-0">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="pl-0.5 marker:text-muted-foreground">{children}</li>,

          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              // noreferrer matters here: the destination came from a model.
              rel="noreferrer noopener"
              className="font-medium text-primary underline underline-offset-2 hover:opacity-80"
            >
              {children}
            </a>
          ),

          code: ({ className: lang, children }) => {
            // react-markdown gives a fenced block a language class and an
            // inline span none, which is the only way to tell them apart.
            const fenced = Boolean(lang);
            if (fenced) {
              return <code className="font-mono text-xs leading-relaxed">{children}</code>;
            }
            return (
              <code className="rounded border border-border bg-muted px-1 py-0.5 font-mono text-[0.85em]">
                {children}
              </code>
            );
          },
          pre: ({ children }) => (
            <pre className="mb-3 overflow-x-auto rounded-lg border border-border bg-surface p-3 last:mb-0">
              {children}
            </pre>
          ),

          blockquote: ({ children }) => (
            <blockquote className="mb-3 border-l-2 border-border-strong pl-3 text-muted-foreground last:mb-0">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-4 border-border" />,

          table: ({ children }) => (
            <div className="mb-3 overflow-x-auto last:mb-0">
              <table className="w-full border-collapse text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border border-border bg-muted px-2.5 py-1.5 text-left font-semibold">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border border-border px-2.5 py-1.5 align-top">{children}</td>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
