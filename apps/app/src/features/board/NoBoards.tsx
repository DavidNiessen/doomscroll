import { LayoutGrid } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { useUi } from '@/stores/ui';

export function NoBoards() {
  const { t } = useTranslation();
  const openDialog = useUi((state) => state.openDialog);
  return (
    <div className="grid flex-1 place-items-center">
      <EmptyState
        icon={<LayoutGrid />}
        title={t('board.none.title')}
        body={t('board.none.body')}
        action={
          <Button
            variant="primary"
            onClick={() => {
              openDialog({ kind: 'createBoard' });
            }}
          >
            {t('board.none.action')}
          </Button>
        }
      />
    </div>
  );
}
