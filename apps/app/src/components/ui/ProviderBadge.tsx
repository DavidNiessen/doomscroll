import { useTranslation } from 'react-i18next';

import type { ProviderId } from '@/lib/bindings/ProviderId';

import { cn } from './cn';

const dots: Record<ProviderId, string> = {
  tiktok: 'bg-provider-tiktok',
  instagram: 'bg-provider-instagram',
  youtube: 'bg-provider-youtube',
};

/** The provider's name with a neutral colour dot (never a logo). */
export function ProviderBadge({
  provider,
  className,
  compact = false,
}: {
  provider: ProviderId;
  className?: string;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const name = t(`providers.${provider}`);
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium', className)}>
      <span className={cn('size-2 shrink-0 rounded-full', dots[provider])} aria-hidden />
      {compact ? <span className="sr-only">{name}</span> : name}
    </span>
  );
}
