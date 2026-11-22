import {clsx} from 'clsx';

import LeftControls from './controls/left';
import PlayBar from './controls/play-bar';
import RightControls from './controls/right';
import Video from './video';

import styles from './video-player.module.css';

const VideoPlayer = () => (
  <div className={styles.container}>
    <Video />
    <div className={clsx(styles.videoControls, 'video-controls')}>
      <div className={clsx(styles.controls, styles.left)}>
        <LeftControls />
      </div>
      <div className={clsx(styles.controls, styles.center)}>
        <PlayBar />
      </div>
      <div className={clsx(styles.controls, styles.right)}>
        <RightControls />
      </div>
    </div>
  </div>
);

export default VideoPlayer;
