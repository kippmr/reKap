import {clsx} from 'clsx';
import {ExportStatus} from 'common/types';
import type {UseConversionState} from 'hooks/editor/use-conversion';
import useConversionIdContext from 'hooks/editor/use-conversion-id';
import useEditorWindowState from 'hooks/editor/use-editor-window-state';
import {useState, type CSSProperties, type DragEvent, type MouseEvent} from 'react';
import {CancelIcon, SpinnerIcon} from 'vectors';

import styles from './video-preview.module.css';

const VideoPreview = ({
  conversion,
  cancel,
  showInFolder,
}: {
  conversion: UseConversionState;
  cancel: () => any;
  showInFolder: () => any;
}) => {
  const {conversionId} = useConversionIdContext();
  const {filePath, previewFilePath} = useEditorWindowState();
  // Shown once, until it is dismissed
  const [tooltipShowing, setTooltipShowing] = useState(() => !globalThis.rekap.flags.get('editorDragTooltip'));
  const source = globalThis.rekap.media.url(previewFilePath ?? filePath);

  const percentage = conversion?.progress ?? 0;
  const isDone = Boolean(conversion) && conversion?.status !== ExportStatus.inProgress;

  const onDragStart = (event: DragEvent) => {
    event.preventDefault();

    if (conversionId) {
      globalThis.rekap.exports.startDrag(conversionId);
    }
  };

  const onTooltipClick = (event: MouseEvent) => {
    event.stopPropagation();
    setTooltipShowing(false);
    globalThis.rekap.flags.set('editorDragTooltip', true);
  };

  return (
    <div draggable={isDone} className={styles.videoPreview} onDragStart={onDragStart} onClick={showInFolder}>
      {isDone && conversion?.canPreviewExport && conversion.filePath ? (
        <img className={styles.image} src={globalThis.rekap.media.url(conversion.filePath)} />
      ) : (
        <video muted className={styles.video} preload="metadata" src={source} />
      )}
      <div className={styles.overlay} style={{display: isDone ? 'none' : 'flex'}}>
        <div className={styles.progressIndicator}>
          {percentage === 0 ? <IndeterminateSpinner /> : <ProgressCircle percent={percentage} />}
        </div>
        <div className={styles.cancel} title="Cancel" onClick={cancel}>
          <CancelIcon fill="white" hoverFill="white" activeFill="white" size="100%" />
        </div>
      </div>
      {isDone && tooltipShowing && (
        <div className={styles.tooltip} onClick={onTooltipClick}>
          Drag and drop to copy the recording to your desktop or an application. Click to open its parent directory
        </div>
      )}
    </div>
  );
};

const IndeterminateSpinner = () => (
  <div className={styles.container}>
    <SpinnerIcon stroke="#fff" />
  </div>
);

const ProgressCircle = ({percent}: {percent: number}) => {
  const circumference = 12 * 2 * Math.PI;
  const offset = circumference * (1 - percent);

  return (
    <svg
      viewBox="0 0 24 24"
      className={styles.progressCircle}
      style={{'--circumference': circumference, '--offset': offset} as CSSProperties}
    >
      <circle
        className={clsx(styles.circle, percent !== 0 && styles.animated)}
        stroke="white"
        strokeWidth="2"
        fill="transparent"
        cx="12"
        cy="12"
        r="12"
      />
    </svg>
  );
};

export default VideoPreview;
