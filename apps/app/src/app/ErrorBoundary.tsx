import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { TitleBarSpace } from '@/components/layout/TitleBarSpace';
import { Button } from '@/components/ui/Button';

/** Full-page error view, used by the boundary and by the router. */
export function ErrorFallback({ error }: { error: Error }) {
  const { t } = useTranslation();
  return (
    <div className="flex h-full flex-col">
      <TitleBarSpace />
      <div role="alert" className="grid flex-1 place-items-center p-6">
        <div className="max-w-md text-center">
          <h1 className="font-display text-2xl font-semibold">{t('errors.title')}</h1>
          <p className="text-fg-muted mt-2">{t('errors.body')}</p>
          <Button
            variant="primary"
            className="mt-6"
            onClick={() => {
              window.location.reload();
            }}
          >
            {t('errors.reload')}
          </Button>
          <details className="text-fg-muted mt-6 text-left text-xs">
            <summary className="cursor-pointer">{t('errors.details')}</summary>
            <pre className="bg-surface mt-2 overflow-auto rounded-md p-3 whitespace-pre-wrap select-text">
              {error.stack ?? error.message}
            </pre>
          </details>
        </div>
      </div>
    </div>
  );
}

/** Catches render errors so one broken view never blanks the window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Unhandled render error', error, info.componentStack);
  }

  override render() {
    return this.state.error ? <ErrorFallback error={this.state.error} /> : this.props.children;
  }
}
