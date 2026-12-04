import type {CropperDisplay} from 'common/bridge';

import {Store} from '../utils/store';
import type CropperContainer from './cropper';
import type CursorContainer from './cursor';
import type {CursorPosition} from './cursor';

const barWidth = 464;
const barHeight = 64;

export type ActionBarState = {
  cropperWidth: string;
  cropperHeight: string;
  screenWidth?: number;
  screenHeight?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  ratioLocked?: boolean;
  advanced?: boolean;
  isMoving?: boolean;
  offsetX?: number;
  offsetY?: number;
};

export default class ActionBarContainer extends Store<ActionBarState> {
  private cursorContainer!: CursorContainer;
  private cropperContainer!: CropperContainer;

  constructor() {
    super({
      cropperWidth: '',
      cropperHeight: '',
    });
  }

  // `transient` is used while the cropper is being dragged: the inputs are not visible then
  setInputValues = ({width, height}: {width?: number; height?: number}, {transient = false} = {}) => {
    const updates = {
      cropperWidth: width ? width.toString() : '',
      cropperHeight: height ? height.toString() : '',
    };

    if (transient) {
      this.setTransient(updates);
    } else {
      this.setState(updates);
    }
  };

  setWidth = (cropperWidth: string) => {
    this.setState({cropperWidth});
  };

  setHeight = (cropperHeight: string) => {
    this.setState({cropperHeight});
  };

  setDisplay = (display: CropperDisplay) => {
    const {width, height, cropper} = display;
    const {x, y, ratioLocked} = (cropper ? globalThis.rekap.settings.get('actionBar') : {}) as {
      x?: number;
      y?: number;
      ratioLocked?: boolean;
    };

    this.setState({
      screenWidth: width,
      screenHeight: height,
      x: x ? x : (width - barWidth) / 2,
      y: y ? y : Math.ceil(height * 0.8),
      width: barWidth,
      height: barHeight,
      ratioLocked,
    });
  };

  resetPosition = () => {
    const {screenWidth = 0, screenHeight = 0} = this.state;

    this.setState({
      x: (screenWidth - barWidth) / 2,
      y: Math.ceil(screenHeight * 0.8),
      width: barWidth,
      height: barHeight,
    });
  };

  bindCursor = (cursorContainer: CursorContainer) => {
    this.cursorContainer = cursorContainer;
  };

  bindCropper = (cropperContainer: CropperContainer) => {
    this.cropperContainer = cropperContainer;
  };

  updateSettings = (updates: Partial<ActionBarState>) => {
    const {x, y, ratioLocked} = this.state;

    globalThis.rekap.settings.set('actionBar', {
      x,
      y,
      ratioLocked,
      ...updates,
    });
    this.setState(updates);
  };

  toggleRatioLock = (ratioLocked?: boolean) => {
    const {ratioLocked: isLocked} = this.state;
    this.updateSettings(ratioLocked ? {ratioLocked} : {ratioLocked: !isLocked});

    this.cropperContainer.setOriginal();
  };

  toggleAdvanced = () => {
    if (this.cropperContainer.state.isFullscreen) {
      return;
    }

    const {advanced, screenWidth = 0} = this.state;
    this.updateSettings({advanced: !advanced});

    if (!advanced) {
      const width = Math.round(screenWidth * 0.2);
      const height = Math.round(width * 0.75); // 4:3
      this.cropperContainer.setSize({
        width,
        height,
      });
    }
  };

  startMoving = ({pageX, pageY}: CursorPosition) => {
    this.setState({isMoving: true, offsetX: pageX, offsetY: pageY});
    this.cursorContainer.addCursorObserver(this.move);
  };

  stopMoving = () => {
    if (!this.state.isMoving) {
      return;
    }

    const {x, y} = this.state;
    this.cursorContainer.removeCursorObserver(this.move);
    this.setState({isMoving: false});
    this.updateSettings({x, y});
  };

  // Runs on every pointer event: transient, the bar is positioned by components/action-bar
  move = ({pageX, pageY}: CursorPosition) => {
    const {
      x = 0,
      y = 0,
      offsetX = 0,
      offsetY = 0,
      height = 0,
      width = 0,
      screenWidth = 0,
      screenHeight = 0,
    } = this.state;

    const updates: Partial<ActionBarState> = {
      offsetX: pageX,
      offsetY: pageY,
    };

    if (y + pageY - offsetY + height <= screenHeight && y + pageY - offsetY >= 0) {
      updates.y = y + pageY - offsetY;
    }

    if (x + pageX - offsetX + width <= screenWidth && x + pageX - offsetX >= 0) {
      updates.x = x + pageX - offsetX;
    }

    this.setTransient(updates);
  };
}
