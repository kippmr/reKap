import {ExportStatus} from 'common/types';
import useConversion from 'hooks/editor/use-conversion';
import useConversionIdContext from 'hooks/editor/use-conversion-id';
import {useConfirmation} from 'hooks/use-confirmation';
import {useMemo} from 'react';

import {useKeyboardAction} from '../../../hooks/use-keyboard-action';
import ConversionDetails from './conversion-details';
import TitleBar from './title-bar';
import VideoPreview from './video-preview';

import styles from './index.module.css';

const dialogOptions = {
  message: 'Are you sure you want to discard this conversion?',
  detail: 'Any progress will be lost.',
  confirmButtonText: 'Discard',
};

const EditorConversionView = ({conversionId}: {conversionId: string}) => {
  const {setConversionId} = useConversionIdContext();
  const conversion = useConversion(conversionId);

  const isInProgress = conversion.state?.status === ExportStatus.inProgress;

  const cancel = () => {
    if (isInProgress) {
      conversion.cancel();
    }
  };

  const safeCancel = useConfirmation(cancel, dialogOptions);

  const cancelAndGoBack = () => {
    cancel();
    setConversionId('');
  };

  const finalCancel = useMemo(
    () =>
      isInProgress
        ? safeCancel
        : () => {
            /* do nothing */
          },
    [isInProgress],
  );

  useKeyboardAction('Escape', finalCancel);

  const showInFolder = () => conversion.showInFolder();

  return (
    <div className={styles.editorConversionView}>
      <TitleBar
        conversion={conversion.state}
        cancel={cancelAndGoBack}
        copy={() => {
          conversion.copy();
        }}
        retry={() => {
          conversion.retry();
        }}
        showInFolder={showInFolder}
      />
      <VideoPreview conversion={conversion.state} cancel={finalCancel} showInFolder={showInFolder} />
      <ConversionDetails conversion={conversion.state} showInFolder={showInFolder} />
    </div>
  );
};

export default EditorConversionView;
