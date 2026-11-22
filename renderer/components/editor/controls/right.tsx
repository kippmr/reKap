import formatTime from '../../../utils/format-time';
import {VolumeHighIcon, VolumeOffIcon} from '../../../vectors';
import VideoControlsContainer from '../video-controls-container';
import VideoMetadataContainer from '../video-metadata-container';

import styles from './right.module.css';

const RightControls = () => {
  const {isMuted, mute, unmute} = VideoControlsContainer.useContainer();
  const {hasAudio, duration} = VideoMetadataContainer.useContainer();

  // FIXME
  const format = 'mp4';

  const canUnmute = !['gif', 'apng'].includes(format) && hasAudio;
  const unmuteColor = canUnmute ? '#fff' : 'rgba(255, 255, 255, 0.40)';

  return (
    <div className={styles.container}>
      <div className={styles.time}>{formatTime(duration)}</div>
      <div className={styles.mute}>
        {isMuted || !hasAudio ? (
          <VolumeOffIcon
            shadow
            fill={unmuteColor}
            hoverFill={unmuteColor}
            tabIndex={canUnmute ? undefined : -1}
            onClick={canUnmute ? unmute : undefined}
          />
        ) : (
          <VolumeHighIcon shadow fill="#fff" hoverFill="#fff" onClick={mute} />
        )}
      </div>
    </div>
  );
};

export default RightControls;
