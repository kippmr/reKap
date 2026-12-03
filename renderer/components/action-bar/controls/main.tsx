import type {MenuPosition} from 'common/bridge';

import {connect, ActionBarContainer, CropperContainer} from '../../../containers';
import type {ActionBarState} from '../../../containers/action-bar';
import type {CropperState} from '../../../containers/cropper';
import {MoreIcon, CropIcon, ApplicationsIcon as AppsIcon, FullscreenIcon, ExitFullscreenIcon} from '../../../vectors';
import IconMenu from '../../icon-menu';

import styles from './main.module.css';

type LeftProps = {
  toggleAdvanced: () => void;
  selectedApp?: string;
  advanced?: boolean;
};

const Left = ({toggleAdvanced, selectedApp, advanced}: LeftProps) => {
  // The list of applications is built by main when the menu opens. Picking one arrives as `rekap.cropper.onSelectApp`.
  const openAppsMenu = (position: MenuPosition) => {
    globalThis.rekap.menu.popupApps(selectedApp, position);
  };

  return (
    <div className={styles.main}>
      <div className={styles.crop}>
        <CropIcon tabIndex={advanced ? -1 : 0} onClick={toggleAdvanced} />
      </div>
      <IconMenu
        isMenu
        icon={AppsIcon}
        tabIndex={advanced ? -1 : 0}
        active={Boolean(selectedApp)}
        onOpen={openAppsMenu}
      />
    </div>
  );
};

type RightProps = {
  enterFullscreen: () => void;
  exitFullscreen: () => void;
  isFullscreen?: boolean;
  advanced?: boolean;
};

const onCogMenuClick = () => {
  globalThis.rekap.menu.popupCog();
};

const Right = ({enterFullscreen, exitFullscreen, isFullscreen, advanced}: RightProps) => (
  <div className={styles.main}>
    <div className={styles.fullscreen}>
      {isFullscreen ? (
        <ExitFullscreenIcon active tabIndex={advanced ? -1 : 0} onClick={exitFullscreen} />
      ) : (
        <FullscreenIcon tabIndex={advanced ? -1 : 0} onClick={enterFullscreen} />
      )}
    </div>
    <IconMenu isMenu icon={MoreIcon} tabIndex={advanced ? -1 : 0} onOpen={onCogMenuClick} />
  </div>
);

const MainControls = {
  Left: connect(
    [CropperContainer, ActionBarContainer],
    ({selectedApp}: CropperState, {advanced}: ActionBarState) => ({selectedApp, advanced}),
    (_, {toggleAdvanced}: ActionBarContainer) => ({toggleAdvanced}),
  )(Left),
  Right: connect(
    [CropperContainer, ActionBarContainer],
    ({isFullscreen}: CropperState, {advanced}: ActionBarState) => ({isFullscreen, advanced}),
    ({enterFullscreen, exitFullscreen}: CropperContainer) => ({enterFullscreen, exitFullscreen}),
  )(Right),
};

export default MainControls;
