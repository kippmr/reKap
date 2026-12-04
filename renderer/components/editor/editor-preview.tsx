import {clsx} from 'clsx';
import useEditorWindowState from 'hooks/editor/use-editor-window-state';
import {useCallback, useEffect, useRef, useState} from 'react';

import TrafficLights from '../traffic-lights';
import Options from './options';
import VideoPlayer from './video-player';

import styles from './editor-preview.module.css';

const EditorPreview = () => {
  const {title} = useEditorWindowState();
  // Whether the title bar and the video controls are shown: while the pointer is over the preview.
  // `:hover` and `mouseleave` cannot decide that, because the title bar is a window drag region
  // and drag regions get no mouse events: moving onto it looks the same as leaving the window.
  // So mouse events only show the bars, and the pointer's real position hides them.
  const [controlsVisible, setControlsVisible] = useState(false);
  const container = useRef<HTMLDivElement>(null);

  const hideIfPointerLeft = useCallback(async () => {
    const element = container.current;
    if (!element) {
      return;
    }

    const {x, y} = await globalThis.rekap.window.getCursorPosition();
    const bounds = element.getBoundingClientRect();
    if (x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom) {
      setControlsVisible(false);
    }
  }, []);

  useEffect(() => {
    // Leaving the window across the title bar fires no event at all
    const interval = controlsVisible ? setInterval(hideIfPointerLeft, 200) : undefined;
    return () => {
      clearInterval(interval);
    };
  }, [controlsVisible, hideIfPointerLeft]);

  const show = () => {
    setControlsVisible(true);
  };

  return (
    <div className={styles.previewContainer}>
      <div
        ref={container}
        className={clsx(styles.previewHoverContainer, 'preview-hover-container', controlsVisible && 'controls-visible')}
        onMouseEnter={show}
        onMouseMove={controlsVisible ? undefined : show}
        onMouseLeave={hideIfPointerLeft}
      >
        <VideoPlayer />
        {/* After the video in the document: drag regions are applied in document order, so a
            no-drag element that comes later and overlaps the title bar would cancel it */}
        <div className={clsx(styles.titleBar, controlsVisible && styles.titleBarVisible)}>
          <div className={styles.titleBarContainer}>
            <TrafficLights />
            <div className={styles.title}>{title}</div>
          </div>
        </div>
      </div>
      <Options />
    </div>
  );
};

export default EditorPreview;
