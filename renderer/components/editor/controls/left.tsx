import formatTime from '../../../utils/format-time';
import {PlayIcon, PauseIcon} from '../../../vectors';
import VideoControlsContainer from '../video-controls-container';
import {useCurrentTime} from '../video-time-container';

import styles from './left.module.css';

// Its own component: the clock is the only thing here that follows the playback position,
// and it only renders when the second changes.
const CurrentTime = () => {
  const seconds = useCurrentTime(Math.floor);
  return <>{formatTime(seconds, {showMilliseconds: false})}</>;
};

const LeftControls = () => {
  const {isPaused, play, pause} = VideoControlsContainer.useContainer();

  return (
    <div className={styles.container}>
      <div className={styles.play}>
        {isPaused ? (
          <PlayIcon shadow size="26px" fill="#fff" hoverFill="#fff" onClick={play} />
        ) : (
          <PauseIcon shadow size="26px" fill="#fff" hoverFill="#fff" onClick={pause} />
        )}
      </div>
      <div className={styles.time}>
        <CurrentTime />
      </div>
    </div>
  );
};

export default LeftControls;
