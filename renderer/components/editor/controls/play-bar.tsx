import {clsx} from 'clsx';
import {useEffect, useRef, useState, type ChangeEvent, type MouseEvent} from 'react';

import VideoControlsContainer from '../video-controls-container';
import VideoTimeContainer, {useCurrentTime} from '../video-time-container';
import Preview from './preview';

import styles from './play-bar.module.css';

const PlayBar = () => {
  const [resizing, setResizing] = useState(false);
  const [hoverTime, setHoverTime] = useState(0);
  const progress = useRef<HTMLProgressElement>(null);
  const hoverFrame = useRef(0);

  const {play, pause} = VideoControlsContainer.useContainer();
  const {timeStore, duration, startTime, endTime, updateTime, updateStartTime, updateEndTime} =
    VideoTimeContainer.useContainer();

  const total = endTime - startTime;

  // The progress follows the video frame by frame (`requestVideoFrameCallback` feeds the time
  // store): it is written straight to the element, the play bar does not render for it.
  useEffect(() => {
    const update = () => {
      if (progress.current) {
        progress.current.value = Math.max(0, Math.min(total, timeStore.get() - startTime));
      }
    };

    update();
    return timeStore.subscribe(update);
  }, [timeStore, startTime, total]);

  useEffect(
    () => () => {
      cancelAnimationFrame(hoverFrame.current);
    },
    [],
  );

  // Only while a trim handle is dragged: the preview label shows the position of the handle
  const resizingTime = useCurrentTime(time => (resizing ? time : 0));

  const getTimeFromEvent = (event: MouseEvent) => {
    const cursorX = event.clientX;
    const {x, width} = progress.current!.getBoundingClientRect();

    const percent = (cursorX - x) / width;
    const time = startTime + (endTime - startTime) * percent;

    return Math.max(0, time);
  };

  const seek = (event: MouseEvent) => {
    const time = getTimeFromEvent(event);

    if (startTime <= time && time <= endTime) {
      updateTime(time);
    }
  };

  const updatePreview = (event: MouseEvent) => {
    const time = getTimeFromEvent(event);

    // At most one preview update (a render and a seek of the preview video) per frame
    cancelAnimationFrame(hoverFrame.current);
    hoverFrame.current = requestAnimationFrame(() => {
      setHoverTime(time);
    });
  };

  const startResizing = () => {
    setResizing(true);
    pause();
  };

  const stopResizing = () => {
    setResizing(false);
    play();
  };

  const setStartTime = (event: ChangeEvent<HTMLInputElement>) => {
    updateStartTime(Number.parseFloat(event.target.value));
  };

  const setEndTime = (event: ChangeEvent<HTMLInputElement>) => {
    updateEndTime(Number.parseFloat(event.target.value));
  };

  const isHoverInRange = startTime <= hoverTime && hoverTime <= endTime;
  const previewTime = resizing ? resizingTime : hoverTime;
  const previewLabelTime = resizing ? resizingTime : isHoverInRange ? hoverTime - startTime : hoverTime;
  const previewDuration = resizing || isHoverInRange ? total : undefined;
  const percent = (time: number) => `${duration ? (time * 100) / duration : 0}%`;

  return (
    <div className={styles.container} onMouseUp={seek} onMouseMove={updatePreview}>
      <div className={clsx(styles.progressBarContainer, 'progress-bar-container')}>
        <div className={clsx(styles.progressBar, 'progress-bar')}>
          <progress
            ref={progress}
            className={styles.progress}
            max={total || 1}
            style={{width: percent(total), left: percent(startTime)}}
          />
          <div className={styles.preview} style={{left: percent(hoverTime)}}>
            <Preview
              time={previewTime}
              labelTime={previewLabelTime}
              duration={previewDuration}
              hidePreview={resizing}
            />
          </div>
          <input
            type="range"
            className={clsx(styles.slider, 'slider', 'start')}
            value={startTime}
            min={0}
            max={duration}
            step={0.00001}
            onChange={setStartTime}
            onMouseDown={startResizing}
            onMouseUp={stopResizing}
          />
          <input
            type="range"
            className={clsx(styles.slider, 'slider', 'end')}
            value={endTime}
            min={0}
            max={duration}
            step={0.00001}
            onChange={setEndTime}
            onMouseDown={startResizing}
            onMouseUp={stopResizing}
          />
        </div>
      </div>
    </div>
  );
};

export default PlayBar;
