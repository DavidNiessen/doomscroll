import { CreateBoardDialog, RenameBoardDialog } from '@/features/board/BoardDialog';
import { DeleteBoardDialog } from '@/features/board/DeleteBoardDialog';
import { FeedDialog } from '@/features/board/FeedDialog';
import { CommandPalette } from '@/features/palette/CommandPalette';
import { ShortcutsDialog } from '@/features/shortcuts/ShortcutsDialog';
import { useUi } from '@/stores/ui';

/** Renders the one dialog that is open, if any. */
export function Dialogs() {
  const dialog = useUi((state) => state.dialog);
  switch (dialog?.kind) {
    case undefined:
      return null;
    case 'createBoard':
      return <CreateBoardDialog />;
    case 'renameBoard':
      return <RenameBoardDialog boardId={dialog.boardId} />;
    case 'deleteBoard':
      return <DeleteBoardDialog boardId={dialog.boardId} />;
    case 'addFeed':
      return <FeedDialog boardId={dialog.boardId} />;
    case 'editFeed':
      return <FeedDialog boardId={dialog.boardId} feedId={dialog.feedId} />;
    case 'shortcuts':
      return <ShortcutsDialog />;
    case 'palette':
      return <CommandPalette />;
  }
}
