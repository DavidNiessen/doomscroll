import { useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Check, LogIn, ShieldCheck } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { TitleBarSpace } from '@/components/layout/TitleBarSpace';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { Input } from '@/components/ui/Input';
import { Logo } from '@/components/ui/Logo';
import { ProviderBadge } from '@/components/ui/ProviderBadge';
import { useSignIn } from '@/features/accounts/useSignIn';
import { useCreateBoard } from '@/features/board/mutations';
import { toIpcError } from '@/lib/ipc';
import { providerName } from '@/lib/labels';
import { providersQuery, settingsQuery, useAccounts, useSaveSettings } from '@/lib/queries';
import { toast } from '@/stores/toasts';

import { type Template, templateFeeds, TEMPLATES } from './templates';

type Step = 'welcome' | 'template' | 'accounts';
const STEPS: readonly Step[] = ['welcome', 'template', 'accounts'];

/** Three columns of drifting colour: a hint of what the app does. */
function Preview() {
  return (
    <div aria-hidden className="mx-auto flex h-40 w-56 gap-2">
      {(['tiktok', 'youtube', 'instagram'] as const).map((provider, index) => (
        <div key={provider} className="bg-surface relative flex-1 overflow-hidden rounded-lg">
          <div
            className={cn(
              'absolute inset-x-0 h-[200%] animate-[drift_6s_linear_infinite] opacity-80',
              provider === 'tiktok' && 'from-provider-tiktok bg-gradient-to-b to-transparent',
              provider === 'youtube' && 'from-provider-youtube bg-gradient-to-b to-transparent',
              provider === 'instagram' && 'from-provider-instagram bg-gradient-to-b to-transparent',
            )}
            style={{ animationDelay: `${String(index * -2)}s` }}
          />
        </div>
      ))}
    </div>
  );
}

function TemplateCard({
  template,
  selected,
  onSelect,
}: {
  template: Template;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const providers = [...new Set(template.feeds('x').map((feed) => feed.provider))];
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        'border-border hover:bg-surface-hover flex flex-col items-start gap-1 rounded-xl border p-4 text-left',
        selected && 'border-accent bg-accent-muted',
      )}
    >
      <span className="flex w-full items-center justify-between font-semibold">
        {t(`onboarding.templates.${template.id}.name`)}
        {selected && <Check className="text-accent size-4" aria-hidden />}
      </span>
      <span className="text-fg-muted text-sm">{t(`onboarding.templates.${template.id}.body`)}</span>
      {providers.length > 0 && (
        <span className="mt-1 flex gap-3">
          {providers.map((provider) => (
            <ProviderBadge key={provider} provider={provider} className="text-fg-muted" />
          ))}
        </span>
      )}
    </button>
  );
}

/** First run: what this is, a starting board, optional sign-ins. */
export function Onboarding() {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: providers } = useSuspenseQuery(providersQuery);
  const { data: accounts = [] } = useAccounts();
  const saveSettings = useSaveSettings();
  const createBoard = useCreateBoard();
  const signIn = useSignIn();
  const [step, setStep] = useState<Step>('welcome');
  const [templateId, setTemplateId] = useState<Template['id']>('mix');
  const [answer, setAnswer] = useState('');
  const template = TEMPLATES.find((candidate) => candidate.id === templateId) ?? TEMPLATES[0];
  const busy = createBoard.isPending || saveSettings.isPending;

  const finish = () => {
    if (!template) return;
    createBoard.mutate(
      {
        name: t(`onboarding.templates.${template.id}.name`),
        icon: null,
        feeds: templateFeeds(template, answer, accounts),
      },
      {
        onSuccess: (board) => {
          saveSettings.mutate(
            { ...settings, onboardingCompleted: true },
            {
              onSuccess: () => {
                void navigate({
                  to: '/boards/$boardId',
                  params: { boardId: board.id },
                  replace: true,
                });
              },
            },
          );
        },
        onError: (error) => {
          toast({ message: toIpcError(error).message, tone: 'danger' });
        },
      },
    );
  };

  const position = STEPS.indexOf(step) + 1;

  return (
    <main className="chrome:pt-0 flex min-h-full flex-col items-center overflow-y-auto px-5 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <TitleBarSpace className="-mx-5 self-stretch" />
      <div className="flex w-full max-w-xl flex-1 flex-col justify-center">
        <p className="text-fg-subtle mb-6 text-center text-xs" aria-live="polite">
          {t('onboarding.step', { step: position, total: STEPS.length })}
        </p>

        {step === 'welcome' && (
          <section className="animate-fade-in text-center">
            <Logo className="mx-auto mb-6 size-16" />
            <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              {t('onboarding.welcome')}
            </h1>
            <p className="text-fg-muted mx-auto mt-3 max-w-md">{t('onboarding.intro')}</p>
            <div className="my-8">
              <Preview />
            </div>
            <Button
              size="lg"
              variant="primary"
              onClick={() => {
                setStep('template');
              }}
            >
              {t('onboarding.start')}
            </Button>
            <p className="text-fg-subtle mt-6 flex items-center justify-center gap-1.5 text-xs">
              <ShieldCheck className="size-4" aria-hidden />
              {t('onboarding.privacy')}
            </p>
          </section>
        )}

        {step === 'template' && template && (
          <section className="animate-fade-in">
            <h1 className="font-display text-2xl font-semibold">{t('onboarding.pickTitle')}</h1>
            <p className="text-fg-muted mt-1">{t('onboarding.pickBody')}</p>
            <div role="radiogroup" className="mt-6 grid gap-3 sm:grid-cols-2">
              {TEMPLATES.map((candidate) => (
                <TemplateCard
                  key={candidate.id}
                  template={candidate}
                  selected={candidate.id === templateId}
                  onSelect={() => {
                    setTemplateId(candidate.id);
                    setAnswer(candidate.prompt?.initial ?? '');
                  }}
                />
              ))}
            </div>
            {template.prompt && (
              <label
                htmlFor={`${id}-answer`}
                className="mt-5 flex flex-col gap-1.5 text-sm font-medium"
              >
                {template.prompt.kind === 'hashtag'
                  ? t('onboarding.hashtagPrompt')
                  : t('onboarding.searchPrompt')}
                <Input
                  id={`${id}-answer`}
                  value={answer}
                  placeholder={template.prompt.initial}
                  onChange={(event) => {
                    setAnswer(event.target.value);
                  }}
                />
              </label>
            )}
            <div className="mt-8 flex justify-between">
              <Button
                variant="ghost"
                onClick={() => {
                  setStep('welcome');
                }}
              >
                {t('common.back')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setStep('accounts');
                }}
              >
                {t('common.next')}
              </Button>
            </div>
          </section>
        )}

        {step === 'accounts' && (
          <section className="animate-fade-in">
            <h1 className="font-display text-2xl font-semibold">{t('onboarding.accountsTitle')}</h1>
            <p className="text-fg-muted mt-1">{t('onboarding.accountsBody')}</p>
            <ul className="border-border divide-border mt-6 divide-y rounded-xl border">
              {providers.map((provider) => {
                const account = accounts.find((candidate) => candidate.provider === provider.id);
                return (
                  <li key={provider.id} className="flex items-center gap-3 px-4 py-3">
                    <ProviderBadge provider={provider.id} className="flex-1 text-sm" />
                    {account ? (
                      <span className="text-success flex items-center gap-1.5 text-sm">
                        <Check className="size-4" aria-hidden />
                        {t('onboarding.signedIn')}
                      </span>
                    ) : (
                      <Button
                        size="sm"
                        disabled={signIn.isPending}
                        onClick={() => {
                          signIn.mutate(provider.id);
                        }}
                      >
                        <LogIn className="size-4" />
                        {t('feed.signInAction', { provider: providerName(t, provider.id) })}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            {signIn.isPending && (
              <p className="text-fg-muted mt-2 text-xs">{t('feed.signingIn')}</p>
            )}
            <div className="mt-8 flex justify-between">
              <Button
                variant="ghost"
                onClick={() => {
                  setStep('template');
                }}
              >
                {t('common.back')}
              </Button>
              <Button variant="primary" disabled={busy} onClick={finish}>
                {accounts.length === 0 ? t('onboarding.skip') : t('onboarding.finish')}
              </Button>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
