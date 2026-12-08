import { useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type SyntheticEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import type { Board } from '@/lib/bindings/Board';
import { toIpcError } from '@/lib/ipc';
import { boardsQuery } from '@/lib/queries';
import { toast } from '@/stores/toasts';
import { useUi } from '@/stores/ui';

import { useCreateBoard, useUpdateBoard } from './mutations';

/** A small curated set; boards without one show their initial. */
const ICONS = ['☕', '🌙', '🔥', '🍜', '🎧', '🎮', '🏃', '🧠', '🌿', '😂', '🐾', '✈️'] as const;

function IconPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (icon: string | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="radiogroup" aria-label="Icon" className="flex flex-wrap gap-1.5">
      <button
        type="button"
        role="radio"
        aria-checked={value === null}
        aria-label={t('common.none')}
        onClick={() => {
          onChange(null);
        }}
        className={cn(
          'border-border text-fg-subtle grid size-9 place-items-center rounded-md border text-xs',
          value === null && 'border-accent text-fg',
        )}
      >
        –
      </button>
      {ICONS.map((icon) => (
        <button
          key={icon}
          type="button"
          role="radio"
          aria-checked={value === icon}
          aria-label={icon}
          onClick={() => {
            onChange(icon);
          }}
          className={cn(
            'hover:bg-surface-hover grid size-9 place-items-center rounded-md border border-transparent text-lg',
            value === icon && 'border-accent bg-accent-muted',
          )}
        >
          {icon}
        </button>
      ))}
    </div>
  );
}

function BoardForm({
  initial,
  submitLabel,
  pending,
  onSubmit,
  onCancel,
}: {
  initial: Pick<Board, 'name' | 'icon'>;
  submitLabel: string;
  pending: boolean;
  onSubmit: (name: string, icon: string | null) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial.name);
  const [icon, setIcon] = useState<string | null>(initial.icon ?? null);
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (name.trim()) onSubmit(name.trim(), icon);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {t('board.name')}
        <Input
          required
          maxLength={60}
          value={name}
          placeholder={t('board.namePlaceholder')}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      <IconPicker value={icon} onChange={setIcon} />
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={pending || !name.trim()}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export function CreateBoardDialog() {
  const { t } = useTranslation();
  const closeDialog = useUi((state) => state.closeDialog);
  const openDialog = useUi((state) => state.openDialog);
  const navigate = useNavigate();
  const create = useCreateBoard();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeDialog();
      }}
      title={t('nav.newBoard')}
      size="sm"
    >
      <BoardForm
        initial={{ name: '' }}
        submitLabel={t('common.create')}
        pending={create.isPending}
        onCancel={closeDialog}
        onSubmit={(name, icon) => {
          create.mutate(
            { name, icon, feeds: [] },
            {
              onSuccess: (board) => {
                void navigate({ to: '/boards/$boardId', params: { boardId: board.id } });
                // A new board is empty; go straight on to adding a feed.
                openDialog({ kind: 'addFeed', boardId: board.id });
              },
              onError: (error) => {
                toast({ message: toIpcError(error).message, tone: 'danger' });
              },
            },
          );
        }}
      />
    </Dialog>
  );
}

export function RenameBoardDialog({ boardId }: { boardId: string }) {
  const { t } = useTranslation();
  const closeDialog = useUi((state) => state.closeDialog);
  const { data: boards } = useSuspenseQuery(boardsQuery);
  const update = useUpdateBoard();
  const board = boards.find((candidate) => candidate.id === boardId);
  if (!board) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeDialog();
      }}
      title={t('board.rename')}
      size="sm"
    >
      <BoardForm
        initial={board}
        submitLabel={t('common.save')}
        pending={update.isPending}
        onCancel={closeDialog}
        onSubmit={(name, icon) => {
          update.mutate(
            { id: board.id, name, icon },
            {
              onSuccess: closeDialog,
              onError: (error) => {
                toast({ message: toIpcError(error).message, tone: 'danger' });
              },
            },
          );
        }}
      />
    </Dialog>
  );
}
