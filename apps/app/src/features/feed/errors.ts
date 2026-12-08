import type { TFunction } from 'i18next';

import type { ProviderId } from '@/lib/bindings/ProviderId';
import type { IpcError } from '@/lib/ipc';
import { providerName } from '@/lib/labels';

/**
 * What the user can do about a failed feed. `verify` shows the provider's
 * page so they can solve its check that they are human.
 */
export type Remedy = 'retry' | 'verify' | 'signIn' | 'reauthenticate' | 'report' | 'none';

export interface FeedErrorView {
  message: string;
  remedy: Remedy;
  /**
   * Trying again needs a fresh provider page: the backend keeps the one
   * that showed a check, in case the user wants to solve it there.
   */
  freshRetry?: boolean;
}

export interface FeedErrorContext {
  /** Whether this platform can show the provider's hidden page (desktop). */
  canShowPage: boolean;
}

/** Turns a backend error into a sentence and the most useful next step. */
export function describeFeedError(
  t: TFunction,
  error: IpcError,
  provider: ProviderId,
  { canShowPage }: FeedErrorContext,
): FeedErrorView {
  const name = providerName(t, provider);
  const failure = error.error;
  if (failure.kind !== 'provider') {
    return {
      message: failure.kind === 'notFound' ? t('feed.errors.generic') : error.message,
      remedy: 'retry',
    };
  }
  const cause = failure.error;
  switch (cause.code) {
    case 'authRequired':
      return { message: t('feed.errors.authRequired'), remedy: 'signIn' };
    case 'sessionExpired':
      return {
        message: t('feed.errors.sessionExpired', { provider: name }),
        remedy: 'reauthenticate',
      };
    case 'rateLimited':
      return { message: t('feed.errors.rateLimited', { provider: name }), remedy: 'retry' };
    case 'refused':
      return { message: t('feed.errors.refused', { provider: name }), remedy: 'retry' };
    case 'challenge':
      return canShowPage
        ? {
            message: t('feed.errors.challenge', { provider: name }),
            remedy: 'verify',
            freshRetry: true,
          }
        : {
            message: t('feed.errors.challengeElsewhere', { provider: name }),
            remedy: 'retry',
            freshRetry: true,
          };
    case 'unsupported':
      return { message: t('feed.errors.unsupported', { provider: name }), remedy: 'none' };
    case 'notFound':
      return { message: t('feed.errors.notFound', { provider: name }), remedy: 'none' };
    case 'network':
      return { message: t('feed.errors.network', { provider: name }), remedy: 'retry' };
    case 'http':
      return {
        message: t('feed.errors.http', { provider: name, status: cause.status }),
        remedy: 'retry',
      };
    case 'parse':
      return { message: t('feed.errors.parse', { provider: name }), remedy: 'report' };
    case 'bridge':
      return { message: t('feed.errors.bridge', { provider: name }), remedy: 'retry' };
  }
}
