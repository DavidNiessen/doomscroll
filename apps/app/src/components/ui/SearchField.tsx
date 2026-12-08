import { Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from './cn';

/** Waits this long after the last keystroke before searching. */
const DEBOUNCE_MS = 250;

/**
 * A search box that reports its text after typing pauses. It follows
 * `value` when that changes from elsewhere (e.g. browser navigation).
 */
export function SearchField({
  value,
  onSearch,
  placeholder,
  className,
}: {
  value: string;
  onSearch: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(value);
  const [committed, setCommitted] = useState(value);
  if (value !== committed) {
    setCommitted(value);
    setText(value);
  }

  useEffect(() => {
    if (text === committed) return;
    const timer = window.setTimeout(() => {
      onSearch(text);
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [text, committed, onSearch]);

  return (
    <div className={cn('relative', className)}>
      <Search
        className="text-fg-subtle pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
        aria-hidden
      />
      <input
        type="search"
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSearch(text);
          if (event.key === 'Escape' && text) {
            event.stopPropagation();
            setText('');
            onSearch('');
          }
        }}
        className="bg-surface border-border placeholder:text-fg-subtle focus:border-accent h-10 w-full rounded-md border ps-9 pe-9 text-sm outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {text && (
        <button
          type="button"
          aria-label={t('common.clear')}
          className="text-fg-subtle hover:text-fg absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-full"
          onClick={() => {
            setText('');
            onSearch('');
          }}
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
