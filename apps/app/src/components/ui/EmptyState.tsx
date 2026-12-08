import type { ReactNode } from 'react';

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon?: ReactNode;
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center px-6 py-12 text-center">
      {icon && <div className="text-fg-subtle mb-4 [&_svg]:size-10">{icon}</div>}
      <h2 className="font-display text-lg font-semibold">{title}</h2>
      {body && <p className="text-fg-muted mt-2 text-sm">{body}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
