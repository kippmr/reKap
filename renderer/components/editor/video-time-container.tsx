import {useMemo, useRef, useState, useSyncExternalStore} from 'react';

import {createContainer} from '../../utils/create-container';

// The playback position changes on every video frame. It lives outside React state so that only
// the components that show it update, as often as they choose (see `useCurrentTime`).
const createTimeStore = () => {
  let time = 0;
  const listeners = new Set<() => void>();

  return {
    get: () => time,
    set: (newTime: number) => {
      if (newTime === time) {
        return;
      }

      time = newTime;

      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

const useVideoTime = () => {
  const videoRef = useRef<HTMLVideoElement | undefined>(undefined);
  const timeStore = useMemo(() => createTimeStore(), []);

  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // For the callbacks that run outside of a render (video frames, media events)
  const range = useRef({startTime, endTime, duration});
  // oxlint-disable-next-line react/refs -- "latest value" ref read only by callbacks; moving the write to an effect would let media events see a stale range
  range.current = {startTime, endTime, duration};

  const stable = useMemo(() => {
    const updateTime = (time: number, ignoreElement = false) => {
      const video = videoRef.current;

      if (!video) {
        return;
      }

      const {startTime, endTime} = range.current;

      if (time >= endTime && !video.paused) {
        // Loop the trimmed part
        video.currentTime = startTime;
        timeStore.set(startTime);
      } else {
        if (!ignoreElement) {
          video.currentTime = time;
        }

        timeStore.set(time);
      }
    };

    return {
      updateTime,
      setVideoRef(video: HTMLVideoElement | undefined) {
        videoRef.current = video;
      },
      // Called on every display frame while the video plays (see video.tsx)
      onVideoFrame(mediaTime: number) {
        updateTime(mediaTime, true);
      },
    };
  }, []);

  const videoProps = {
    onLoadedMetadata() {
      const video = videoRef.current;

      if (!video) {
        return;
      }

      if (range.current.duration !== 0) {
        // A new element for a video that was already trimmed (back from the conversion view):
        // it starts at 0, which can be before the trimmed part
        stable.updateTime(range.current.startTime);
        return;
      }

      setDuration(video.duration);
      setEndTime(video.duration);
    },
    onSeeked() {
      // A paused video only presents a frame when it can: keep the position exact
      if (videoRef.current?.paused) {
        timeStore.set(videoRef.current.currentTime);
      }
    },
    onEnded() {
      stable.updateTime(range.current.startTime);
    },
  };

  const updateStartTime = (time: number) => {
    if (!(time < endTime && videoRef.current)) {
      return;
    }

    videoRef.current.currentTime = time;
    setStartTime(time);
    timeStore.set(time);
  };

  const updateEndTime = (time: number) => {
    if (!(time > startTime && videoRef.current)) {
      return;
    }

    videoRef.current.currentTime = time;
    setEndTime(time);
    timeStore.set(time);
  };

  return {
    startTime,
    endTime,
    duration,
    timeStore,
    updateStartTime,
    updateEndTime,
    videoProps,
    ...stable,
  };
};

const VideoTimeContainer = createContainer(useVideoTime);

/**
Subscribes to the playback position. `select` decides how often the component renders: it only
does when the selected value changes (`Math.floor` for a clock that shows seconds, for example).
*/
export const useCurrentTime = <Selected extends number | string | boolean>(
  select: (time: number) => Selected,
): Selected => {
  const {timeStore} = VideoTimeContainer.useContainer();
  return useSyncExternalStore(timeStore.subscribe, () => select(timeStore.get()));
};

export default VideoTimeContainer;
