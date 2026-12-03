import {clsx} from 'clsx';
import type {MenuItemTemplate} from 'common/bridge';
import React, {useCallback, useMemo, type DragEvent, type SyntheticEvent} from 'react';

import {ExportStatus} from '../../common/types';
import useConversion from '../../hooks/editor/use-conversion';
import {useShowWindow} from '../../hooks/use-show-window';
import {CancelIcon, MoreIcon} from '../../vectors';
import IconMenu from '../icon-menu';
import {Progress, ProgressSpinner} from './progress';

import styles from './export.module.css';

const stopPropagation = (event: SyntheticEvent) => {
  event.stopPropagation();
};

const Export = ({id}: {id: string}) => {
  const {state, isLoading, cancel, openInEditor, showInFolder, retry, copy} = useConversion(id);
  useShowWindow(state?.id !== undefined);

  const isCancelable = state?.status === ExportStatus.inProgress;
  const isActionable = state?.filePath && !state?.disableOutputActions;
  const canRetry = state?.status === ExportStatus.canceled || state?.status === ExportStatus.failed;

  const onCancel = () => {
    cancel();
  };

  const onClick = () => {
    showInFolder();
  };

  const fileNameClassName = clsx(styles.title, !isActionable && styles.disabled);

  const exportId = state?.id;

  const onDragStart = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      if (isActionable && exportId) {
        globalThis.rekap.exports.startDrag(exportId);
      }
    },
    [isActionable, exportId],
  );

  const template = useMemo(() => {
    const menuTemplate: MenuItemTemplate[] = [
      {
        label: 'Open Original',
        click: () => openInEditor(),
      },
    ];

    if (state?.canCopy) {
      menuTemplate.unshift(
        {
          label: 'Copy',
          click: () => copy(),
        },
        {
          type: 'separator',
        },
      );
    }

    if (canRetry) {
      menuTemplate.unshift(
        {
          label: 'Retry',
          click: () => retry(),
        },
        {
          type: 'separator',
        },
      );
    }

    return menuTemplate;
  }, [canRetry, retry, openInEditor, state?.canCopy, copy]);

  if (isLoading || !state) {
    return null;
  }

  return (
    <div draggable className={styles.exportContainer} onClick={onClick} onDragStart={onDragStart}>
      <div
        className={styles.thumbnail}
        style={state.image ? {backgroundImage: `url(${JSON.stringify(state.image)})`} : undefined}
      >
        <div className={styles.overlay} />
        <div className={styles.icon} onClick={stopPropagation}>
          {isCancelable ? (
            <div className={styles.icon} onClick={onCancel}>
              <CancelIcon fill="white" hoverFill="white" activeFill="white" />
            </div>
          ) : (
            <IconMenu
              fillParent
              icon={MoreIcon}
              fill="white"
              hoverFill="white"
              activeFill="white"
              template={template}
            />
          )}
        </div>
        <div className={styles.progress}>
          {state.status === ExportStatus.inProgress &&
            (state.progress ? <Progress percent={Math.min(state.progress ?? 0, 1)} /> : <ProgressSpinner />)}
        </div>
      </div>
      <div className={styles.details}>
        <div className={fileNameClassName} title={state.titleWithFormat}>
          {state.titleWithFormat}
        </div>
        <div className={styles.subtitle} title={state.error?.message}>
          {state.message}
          {state.error && ` - ${state.error.message}`}
        </div>
      </div>
    </div>
  );
};

export default Export;
