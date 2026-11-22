import {useRef, useState} from 'react';

import {useShowWindow} from '../../hooks/use-show-window';
import {createContainer} from '../../utils/create-container';
import {hasAudioTrack} from './video-controls-container';

const useVideoMetadata = () => {
  const videoRef = useRef<HTMLVideoElement | undefined>(undefined);

  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [hasAudio, setHasAudio] = useState(false);
  const [duration, setDuration] = useState(0);
  // The editor window is shown once the video is known
  useShowWindow(duration !== 0);

  const setVideoRef = (video: HTMLVideoElement | undefined) => {
    videoRef.current = video;
  };

  const videoProps = {
    onLoadedMetadata() {
      const video = videoRef.current;

      if (!video) {
        return;
      }

      setWidth(video.videoWidth);
      setHeight(video.videoHeight);
      setDuration(video.duration);
    },
    onLoadedData() {
      const video = videoRef.current;

      if (!video) {
        return;
      }

      const hasAudio = hasAudioTrack(video);

      if (!hasAudio) {
        video.muted = true;
      }

      setHasAudio(hasAudio);
    },
  };

  return {
    width,
    height,
    hasAudio,
    duration,
    setVideoRef,
    videoProps,
  };
};

const VideoMetadataContainer = createContainer(useVideoMetadata);

export default VideoMetadataContainer;
