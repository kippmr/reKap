import {useRef, useState, useEffect} from 'react';

import {createContainer} from '../../utils/create-container';

const hasAudioTrack = (video: HTMLVideoElement) => {
  const {webkitAudioDecodedByteCount, audioTracks} = video as HTMLVideoElement & {
    webkitAudioDecodedByteCount?: number;
    audioTracks?: {length: number};
  };

  return (webkitAudioDecodedByteCount ?? 0) > 0 || Boolean(audioTracks && audioTracks.length > 0);
};

const useVideoControls = () => {
  const videoRef = useRef<HTMLVideoElement | undefined>(undefined);
  const wasPaused = useRef(true);
  const transitioningPauseState = useRef<Promise<void> | undefined>(undefined);

  const [hasStarted, setHasStarted] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isPaused, setIsPaused] = useState(true);

  const play = async () => {
    if (!videoRef.current?.paused) {
      return;
    }

    transitioningPauseState.current = videoRef.current.play();
    try {
      await transitioningPauseState.current;
      setIsPaused(false);
    } catch {}
  };

  const pause = async () => {
    if (videoRef.current && !videoRef.current.paused) {
      try {
        await transitioningPauseState.current;
      } catch {
      } finally {
        videoRef.current.pause();
        setIsPaused(true);
      }
    }
  };

  const mute = () => {
    setIsMuted(true);

    if (videoRef.current) {
      videoRef.current.muted = true;
    }
  };

  const unmute = () => {
    setIsMuted(false);

    if (videoRef.current) {
      videoRef.current.muted = false;
    }
  };

  const setVideoRef = (video: HTMLVideoElement | undefined) => {
    videoRef.current = video;

    if (!video) {
      return;
    }

    // A new element (back from the conversion view) starts unmuted, whatever was chosen before
    video.muted = isMuted;
    setIsPaused(video.paused);

    if (video.paused) {
      play();
    }
  };

  const videoProps = {
    onCanPlayThrough: hasStarted
      ? undefined
      : () => {
          setHasStarted(true);
          if (globalThis.rekap.window.isFocused()) {
            play();
          }
        },
    onLoadedData() {
      if (videoRef.current && !hasAudioTrack(videoRef.current)) {
        mute();
      }
    },
    onEnded() {
      play();
    },
  };

  useEffect(() => {
    const offBlur = globalThis.rekap.window.onBlur(() => {
      wasPaused.current = videoRef.current?.paused ?? true;
      if (!wasPaused.current) {
        pause();
      }
    });

    const offFocus = globalThis.rekap.window.onFocus(() => {
      if (!wasPaused.current) {
        play();
      }
    });

    return () => {
      offBlur();
      offFocus();
    };
  }, []);

  return {
    isPaused,
    isMuted,
    setVideoRef,
    pause,
    play,
    mute,
    unmute,
    videoProps,
  };
};

const VideoControlsContainer = createContainer(useVideoControls);

export {hasAudioTrack};
export default VideoControlsContainer;
