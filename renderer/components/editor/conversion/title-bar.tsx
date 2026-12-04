import type {MenuItemTemplate} from 'common/bridge';
import TrafficLights from 'components/traffic-lights';
import {type UseConversionState} from 'hooks/editor/use-conversion';
import {useMemo} from 'react';
import {BackPlainIcon, MoreIcon} from 'vectors';

import {ExportStatus} from '../../../common/types';
import IconMenu from '../../icon-menu';

import styles from './title-bar.module.css';

const TitleBar = ({
  conversion,
  cancel,
  copy,
  retry,
  showInFolder,
}: {
  conversion: UseConversionState;
  cancel: () => any;
  copy: () => any;
  retry: () => any;
  showInFolder: () => void;
}) => {
  const shouldClose = async () => {
    if (conversion?.status === ExportStatus.inProgress && !globalThis.rekap.flags.get('backgroundEditorConversion')) {
      await globalThis.rekap.dialog.showMessageBox({
        type: 'info',
        message: 'Your export will continue in the background. You can access it through the Export History window.',
        buttons: ['Ok'],
        defaultId: 0,
      });
      globalThis.rekap.flags.set('backgroundEditorConversion', true);
    }

    return true;
  };

  const menuTemplate = useMemo(() => {
    const template: MenuItemTemplate[] = [];

    if (conversion?.canCopy) {
      template.push(
        {
          label: 'Copy',
          click: () => copy(),
        },
        {
          type: 'separator',
        },
      );
    }

    if (conversion?.status === ExportStatus.completed) {
      template.push({
        label: 'Show in Finder',
        click: () => showInFolder(),
      });
    }

    return template;
  }, [conversion?.canCopy, conversion?.status]);

  const canRetry = conversion?.status === ExportStatus.canceled || conversion?.status === ExportStatus.failed;

  return (
    <div className={styles.titleBar}>
      <div className={styles.left}>
        <TrafficLights shouldClose={shouldClose} />
        <div role="button" className={styles.icon} onClick={cancel}>
          <BackPlainIcon fill="white" hoverFill="white" size="100%" />
        </div>
      </div>
      <div className={styles.dragArea} />
      <div className={styles.right}>
        {canRetry && (
          <div role="button" className={styles.button} onClick={retry}>
            Retry
          </div>
        )}
        {menuTemplate.length > 0 && (
          <div className={styles.icon}>
            <IconMenu
              icon={MoreIcon}
              fill="white"
              hoverFill="white"
              activeFill="white"
              size="20px"
              template={menuTemplate}
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default TitleBar;
