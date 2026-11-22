import {clsx} from 'clsx';
import useEditorWindowState from 'hooks/editor/use-editor-window-state';

import TrafficLights from '../traffic-lights';
import Options from './options';
import VideoPlayer from './video-player';

import styles from './editor-preview.module.css';

const EditorPreview = () => {
  const {title} = useEditorWindowState();

  return (
    <div className={styles.previewContainer}>
      <div className={clsx(styles.previewHoverContainer, 'preview-hover-container')}>
        <div className={styles.titleBar}>
          <div className={styles.titleBarContainer}>
            <TrafficLights />
            <div className={styles.title}>{title}</div>
          </div>
        </div>
        <VideoPlayer />
      </div>
      <Options />
    </div>
  );
};

export default EditorPreview;
