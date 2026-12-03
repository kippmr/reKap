import {useCallback} from 'react';

type UseConfirmationOptions = {
  message: string;
  detail?: string;
  confirmButtonText: string;
  cancelButtonText?: string;
};

export const useConfirmation = (callback: () => void, options: UseConfirmationOptions) =>
  useCallback(async () => {
    const {response} = await globalThis.rekap.dialog.showMessageBox({
      type: 'question',
      buttons: [options.confirmButtonText, options.cancelButtonText ?? 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      message: options.message,
      detail: options.detail,
    });

    if (response === 0) {
      callback();
    }
  }, [callback]);
