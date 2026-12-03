import useEditorWindowState from 'hooks/editor/use-editor-window-state';
import {useRef, useEffect, memo} from 'react';

import formatTime from '../../../utils/format-time';

import styles from './preview.module.css';

type Props = {
  time: number;
  labelTime: number;
  duration?: number;
  hidePreview: boolean;
};

// The thumbnail shown above the play bar while hovering it
const Preview = ({time, labelTime, duration, hidePreview}: Props) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const {filePath, previewFilePath} = useEditorWindowState();
  const source = globalThis.rekap.media.url(previewFilePath ?? filePath);

  useEffect(() => {
    if (!hidePreview && videoRef.current && Number.isFinite(time)) {
      videoRef.current.currentTime = time;
    }
  }, [time, hidePreview]);

  return (
    <div
      className={styles.container}
      onMouseMove={event => {
        event.stopPropagation();
      }}
    >
      <video
        ref={videoRef}
        muted
        className={styles.video}
        preload="auto"
        src={source}
        style={hidePreview ? {display: 'none'} : undefined}
      />
      <div className={styles.time}>{formatTime(labelTime, {extra: duration})}</div>
    </div>
  );
};

export default memo(Preview);
