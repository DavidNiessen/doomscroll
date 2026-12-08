import type { ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { api } from '@/lib/api';
import { isOpenable } from '@/lib/links';
import { useProviders } from '@/lib/queries';

function Heading({ children }: { children?: ReactNode }) {
  return <p className="text-fg mt-3 font-medium first:mt-0">{children}</p>;
}

/** Elements for the notes, styled to sit inside a settings group. */
const ELEMENTS: Components = {
  // The notes sit below the page's own headings; theirs would break the
  // outline, so they read as emphasised lines.
  h1: Heading,
  h2: Heading,
  h3: Heading,
  h4: Heading,
  h5: Heading,
  h6: Heading,
  p: ({ children }) => <p className="mt-2 first:mt-0">{children}</p>,
  ul: ({ children }) => <ul className="mt-2 list-disc space-y-1 ps-5 first:mt-0">{children}</ul>,
  ol: ({ children }) => <ol className="mt-2 list-decimal space-y-1 ps-5 first:mt-0">{children}</ol>,
  strong: ({ children }) => <strong className="text-fg font-medium">{children}</strong>,
  code: ({ children }) => (
    <code className="bg-surface-active rounded px-1 py-0.5 font-mono text-xs">{children}</code>
  ),
  pre: ({ children }) => <pre className="mt-2 overflow-x-auto">{children}</pre>,
  hr: () => <hr className="border-border my-3" />,
  // Nothing loads from the network: an image is shown by its description.
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
};

/**
 * Release notes as GitHub writes them, in Markdown. Raw HTML is left out
 * and links open in the browser, never in the app; one the app may not
 * open (see `isOpenable`) reads as plain text.
 */
export default function ReleaseNotes({ notes }: { notes: string }) {
  const { data: providers = [] } = useProviders();
  const origins = providers.map((provider) => provider.origin);

  const elements: Components = {
    ...ELEMENTS,
    a: ({ href, children }) =>
      href && isOpenable(href, origins) ? (
        <a
          href={href}
          className="text-fg underline decoration-[color-mix(in_oklab,currentColor_40%,transparent)] underline-offset-2 hover:decoration-current"
          onClick={(event) => {
            event.preventDefault();
            void api.openInBrowser(href);
          }}
        >
          {children}
        </a>
      ) : (
        <span>{children}</span>
      ),
  };

  return (
    <div className="text-fg-muted text-sm break-words">
      <Markdown remarkPlugins={[remarkGfm]} components={elements} skipHtml>
        {notes}
      </Markdown>
    </div>
  );
}
