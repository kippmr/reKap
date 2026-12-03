import useEditorWindowState from 'hooks/editor/use-editor-window-state';
import {useRef, useEffect, useState, type VideoHTMLAttributes} from 'react';

import VideoControlsContainer from './video-controls-container';
import VideoMetadataContainer from './video-metadata-container';
import VideoTimeContainer from './video-time-container';

import styles from './video.module.css';

type VideoProps = VideoHTMLAttributes<HTMLVideoElement>;
type Handler = (() => void) | undefined;

// Every container listens to some media events: call them all
const getVideoProps = (propsArray: Array<Record<string, Handler>>): VideoProps => {
  const handlers = new Map<string, Handler[]>();

  for (const props of propsArray) {
    for (const [key, handler] of Object.entries(props)) {
      handlers.set(key, [...(handlers.get(key) ?? []), handler]);
    }
  }

  return Object.fromEntries(
    [...handlers].map(([key, handlerList]) => [
      key,
      () => {
        for (const handler of handlerList) {
          handler?.();
        }
      },
    ]),
  );
};

const Video = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const {filePath, previewFilePath} = useEditorWindowState();
  // H264 and HEVC play as they are, anything else was transcoded by main for the preview
  const source = globalThis.rekap.media.url(previewFilePath ?? filePath);
  const [poster, setPoster] = useState<string>();

  const videoTimeContainer = VideoTimeContainer.useContainer();
  const videoMetadataContainer = VideoMetadataContainer.useContainer();
  const videoControlsContainer = VideoControlsContainer.useContainer();

  useEffect(() => {
    const video = videoRef.current!;

    videoTimeContainer.setVideoRef(video);
    videoMetadataContainer.setVideoRef(video);
    videoControlsContainer.setVideoRef(video);

    // The playbar follows the frames the video really presents, not a timer
    let frameCallback = 0;
    const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
      videoTimeContainer.onVideoFrame(metadata.mediaTime);
      frameCallback = video.requestVideoFrameCallback(onFrame);
    };

    frameCallback = video.requestVideoFrameCallback(onFrame);

    // Something to look at until the first frame is decoded
    let isMounted = true;
    (async () => {
      try {
        const image = await globalThis.rekap.editor.getPoster();

        if (isMounted && image && video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
          setPoster(image);
        }
      } catch {}
    })();

    return () => {
      isMounted = false;
      video.cancelVideoFrameCallback(frameCallback);
      videoTimeContainer.setVideoRef(undefined);
      videoMetadataContainer.setVideoRef(undefined);
      videoControlsContainer.setVideoRef(undefined);
    };
  }, []);

  const videoProps = getVideoProps([
    videoTimeContainer.videoProps,
    videoMetadataContainer.videoProps,
    videoControlsContainer.videoProps,
  ]);

  const onContextMenu = async () => {
    const video = videoRef.current;

    if (!video) {
      return;
    }

    const wasPaused = video.paused;

    if (!wasPaused) {
      await videoControlsContainer.pause();
    }

    // Resolves when the menu has closed
    await globalThis.rekap.menu.popup([
      {
        label: 'Snapshot',
        click() {
          globalThis.rekap.editor.saveSnapshot(video.currentTime);
        },
      },
    ]);

    if (!wasPaused) {
      videoControlsContainer.play();
    }
  };

  return (
    <div onContextMenu={onContextMenu}>
      <video ref={videoRef} className={styles.video} preload="auto" poster={poster} src={source} {...videoProps} />
    </div>
  );
};

export default Video;
