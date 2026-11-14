import {shell} from 'electron';

import {type ExportsRemoteState, type RemoteStateHandler} from '../common/types';
import Export from '../export';

const getState = (exportId: string) => Export.fromId(exportId)?.data;

const exportsRemoteState: RemoteStateHandler<ExportsRemoteState> = sendUpdate => {
  const subscribe = (exportId: string) => {
    const exportInstance = Export.fromId(exportId);

    if (!exportInstance) {
      return undefined;
    }

    const callback = () => {
      sendUpdate(exportInstance.data, exportId);
    };

    exportInstance.on('updated', callback);
    return () => {
      exportInstance.off('updated', callback);
    };
  };

  const actions = {
    cancel(exportId: string) {
      Export.fromId(exportId)?.cancel();
    },
    copy(exportId: string) {
      Export.fromId(exportId)?.conversion?.copy();
    },
    retry(exportId: string) {
      Export.fromId(exportId)?.retry();
    },
    openInEditor(exportId: string) {
      Export.fromId(exportId)?.video?.openEditorWindow?.();
    },
    showInFolder(exportId: string) {
      const exportInstance = Export.fromId(exportId);

      if (!exportInstance) {
        return;
      }

      if (exportInstance.finalFilePath && !exportInstance.data.disableOutputActions) {
        shell.showItemInFolder(exportInstance.finalFilePath);
      }
    },
  } as any;

  return {
    subscribe,
    getState,
    actions,
  };
};

export default exportsRemoteState;
export const name = 'exports';
