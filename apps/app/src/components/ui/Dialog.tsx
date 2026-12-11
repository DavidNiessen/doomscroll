import { X } from 'lucide-react';
import { Dialog as Primitive } from 'radix-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { keepOpenForWindowChrome } from '../layout/titleBar';
import { TitleBarSpace } from '../layout/TitleBarSpace';
import { cn } from './cn';
import { IconButton } from './IconButton';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}

const sizes = { sm: 'sm:max-w-sm', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl' } as const;

/** A modal dialog; a bottom sheet on narrow screens. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
}: DialogProps) {
  const { t } = useTranslation();
  return (
    <Primitive.Root open={open} onOpenChange={onOpenChange}>
      <Primitive.Portal>
        <Primitive.Overlay className="bg-overlay data-[state=open]:animate-fade-in fixed inset-0 z-40 backdrop-blur-sm">
          {/* The window still moves by its title bar while a dialog is open. */}
          <TitleBarSpace />
        </Primitive.Overlay>
        <Primitive.Content
          onPointerDownOutside={keepOpenForWindowChrome}
          onFocusOutside={keepOpenForWindowChrome}
          className={cn(
            'bg-bg-elevated border-border fixed z-50 flex max-h-[90dvh] w-full flex-col border shadow-2xl outline-none',
            'inset-x-0 bottom-0 rounded-t-xl pb-[env(safe-area-inset-bottom)]',
            'sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl sm:pb-0',
            'data-[state=open]:animate-sheet-in',
            sizes[size],
          )}
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <header className="px-5 pt-5 pr-14 pb-3">
            <Primitive.Title className="font-display text-lg font-semibold">
              {title}
            </Primitive.Title>
            {description && (
              <Primitive.Description className="text-fg-muted mt-1 text-sm">
                {description}
              </Primitive.Description>
            )}
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
          {footer && (
            <footer className="border-border flex justify-end gap-2 border-t px-5 py-3">
              {footer}
            </footer>
          )}
          {/* Last in the DOM so focus lands on the first field when the dialog opens. */}
          <Primitive.Close asChild>
            <IconButton
              label={t('common.close')}
              size="sm"
              tooltip={false}
              className="absolute top-4 right-4"
            >
              <X />
            </IconButton>
          </Primitive.Close>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
