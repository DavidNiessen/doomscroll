import { useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { toIpcError } from '@/lib/ipc';
import { boardsQuery } from '@/lib/queries';
import { toast } from '@/stores/toasts';
import { useUi } from '@/stores/ui';

import { useFeeds } from '../feed/store';
import { useDeleteBoard } from './mutations';

export function DeleteBoardDialog({ boardId }: { boardId: string }) {
  const { t } = useTranslation();
  const closeDialog = useUi((state) => state.closeDialog);
  const { data: boards } = useSuspenseQuery(boardsQuery);
  const remove = useDeleteBoard();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const board = boards.find((candidate) => candidate.id === boardId);
  if (!board) return null;
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) closeDialog();
      }}
      title={t('board.delete')}
      body={t('board.deleteConfirm', { name: board.name })}
      confirmLabel={t('common.delete')}
      pending={remove.isPending}
      onConfirm={() => {
        remove.mutate(board.id, {
          onSuccess: () => {
            closeDialog();
            for (const feed of board.feeds) useFeeds.getState().reset(feed.id);
            if (useUi.getState().lastBoardId === board.id) useUi.getState().setLastBoard(null);
            toast(t('board.deleted'));
            if (pathname === `/boards/${board.id}`) void navigate({ to: '/', replace: true });
          },
          onError: (error) => {
            toast({ message: toIpcError(error).message, tone: 'danger' });
          },
        });
      }}
    />
  );
}
