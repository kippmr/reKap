import type {CropperApp, CropperDisplay} from 'common/bridge';

import {nearestNormalAspectRatio} from '../utils/aspect-ratio';
import {minHeight, minWidth, resizeTo, setScreenSize} from '../utils/inputs';
import {Store} from '../utils/store';
import type ActionBarContainer from './action-bar';
import type CursorContainer from './cursor';
import type {CursorPosition} from './cursor';

export const findRatioForSize = (width: number, height: number): number[] => nearestNormalAspectRatio(width, height);

export type Handle = {
  top?: boolean;
  bottom?: boolean;
  left?: boolean;
  right?: boolean;
};

export type CropperState = {
  isRecording: boolean;
  isResizing: boolean;
  isMoving: boolean;
  isPicking: boolean;
  resizeFromCenter: boolean;
  showHandles: boolean;
  selectedApp: string;
  screenWidth: number;
  screenHeight: number;
  isActive: boolean;
  isReady: boolean;
  ratio: number[];
  recordAudio: boolean;
  audioInputDeviceId?: string;
  displayId?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  isFullscreen?: boolean;
  willStartRecording?: boolean;
  currentHandle?: Handle | undefined;
  original?: any;
  offsetX?: number;
  offsetY?: number;
};

type Updates = Record<string, any>;

export default class CropperContainer extends Store<CropperState> {
  private cursorContainer!: CursorContainer;
  private actionBarContainer!: ActionBarContainer;

  constructor() {
    const hasBridge = typeof window !== 'undefined' && Boolean(globalThis.rekap);

    super({
      isRecording: false,
      isResizing: false,
      isMoving: false,
      isPicking: false,
      resizeFromCenter: false,
      showHandles: true,
      selectedApp: '',
      screenWidth: 0,
      screenHeight: 0,
      isActive: false,
      isReady: false,
      ratio: [1, 1],
      recordAudio: hasBridge ? globalThis.rekap.settings.get('recordAudio') : false,
      audioInputDeviceId: undefined,
    });

    if (!hasBridge) {
      return;
    }

    const updateInputDevice = async () => {
      this.setState({audioInputDeviceId: await globalThis.rekap.devices.getSelectedInputDeviceId()});
    };

    updateInputDevice();

    globalThis.rekap.settings.onChange('recordAudio', recordAudio => {
      this.setState({recordAudio});
    });

    globalThis.rekap.settings.onChange('audioInputDeviceId', updateInputDevice);
  }

  setDisplay = (display: CropperDisplay) => {
    const {width: screenWidth, height: screenHeight, isActive, id, cropper = {}} = display;
    const {
      x,
      y,
      width,
      height,
      ratio = [4, 3],
    } = cropper as {x?: number; y?: number; width?: number; height?: number; ratio?: number[]};

    setScreenSize(screenWidth, screenHeight);
    this.setState({
      screenWidth,
      screenHeight,
      isActive,
      isReady: true,
      displayId: id,
      // `??`: 0 is a position (a selection against the left or top edge)
      x: x ?? screenWidth / 2,
      y: y ?? screenHeight / 2,
      width,
      height,
      ratio,
    });
    this.actionBarContainer.setInputValues({width, height});
  };

  willStartRecording = () => {
    this.setState({willStartRecording: true});
  };

  setRecording = () => {
    this.setState({isRecording: true});
  };

  setActive = (isActive: boolean) => {
    const updates: Updates = {isActive};

    if (!isActive) {
      updates.x = 0;
      updates.y = 0;
      updates.width = 0;
      updates.height = 0;
      updates.isFullscreen = false;
      updates.showHandles = true;
      updates.selectedApp = '';
    }

    this.setState(updates);
  };

  updateSettings = (updates: Updates) => {
    const {x, y, width, height, ratio, displayId} = this.state;

    globalThis.rekap.settings.set('cropper', {
      x,
      y,
      width,
      height,
      ratio,
      ...updates,
      displayId,
    });
    this.setState(updates);
  };

  setSize = ({width: defaultWidth, height: defaultHeight}: {width: number; height: number}) => {
    let {width, height} = this.state;
    width ||= defaultWidth;
    height ||= defaultHeight;
    const updates = {width, height};
    this.updateSettings(updates);
    this.actionBarContainer.setInputValues(updates);
  };

  bindCursor = (cursorContainer: CursorContainer) => {
    this.cursorContainer = cursorContainer;
  };

  bindActionBar = (actionBarContainer: ActionBarContainer) => {
    this.actionBarContainer = actionBarContainer;
  };

  setBounds = (
    bounds?: Updates,
    {save = true, ignoreRatioLocked = false}: {save?: boolean; ignoreRatioLocked?: boolean} = {},
  ) => {
    if (bounds) {
      const updates = bounds;

      if ((!this.actionBarContainer.state.ratioLocked || ignoreRatioLocked) && (bounds.width || bounds.height)) {
        const {width, height} = this.state;
        updates.ratio = findRatioForSize(bounds.width || width || 0, bounds.height || height || 0);
      }

      if (save) {
        this.updateSettings(updates);
        this.actionBarContainer.setInputValues(updates);
      } else {
        // Dragging: runs on every pointer event. Nothing is published to React until the
        // gesture ends, components/cropper/overlay draws the rectangle from `state` directly.
        this.setTransient(updates);
        this.actionBarContainer.setInputValues(updates, {transient: true});
      }
    } else if (this.state.width || this.state.height) {
      this.actionBarContainer.setInputValues(this.state);
    } else {
      this.actionBarContainer.setInputValues({});
    }
  };

  setRatio = (ratio: number[]) => {
    const {x = 0, y = 0, width = 0, screenHeight} = this.state;
    const target: {width: number; height: number} = {width, height: 0};

    this.unselectApp();
    const computedHeight = Math.ceil((width * ratio[1]) / ratio[0]);
    target.height = Math.max(minHeight, Math.min(screenHeight, computedHeight));

    if (target.height !== computedHeight) {
      target.width = Math.ceil((target.height * ratio[0]) / ratio[1]);
    }

    const updates = {ratio, ...resizeTo({x, y}, target)};

    this.updateSettings(updates);
    this.actionBarContainer.setInputValues(updates);
    this.actionBarContainer.toggleRatioLock(true);
  };

  swapDimensions = () => {
    const {x = 0, y = 0, width = 0, height = 0, ratio, screenHeight} = this.state;
    const target = {
      width: height,
      height: Math.min(width, screenHeight),
    };

    this.unselectApp();

    if (target.height !== width) {
      target.width = Math.ceil((target.height * ratio[1]) / ratio[0]);
    }

    const updates = {ratio: ratio.toReversed(), ...resizeTo({x, y}, target)};

    this.updateSettings(updates);
    this.actionBarContainer.setInputValues(updates);
  };

  selectApp = (app: CropperApp) => {
    const {ownerName} = app;
    const {screenWidth, screenHeight} = this.state;
    // The part of the window that is on this display
    const x = Math.max(0, app.x);
    const y = Math.max(0, app.y);
    const width = Math.max(0, Math.min(screenWidth, app.x + app.width) - x);
    const height = Math.max(0, Math.min(screenHeight, app.y + app.height) - y);

    this.setState({selectedApp: ownerName});
    this.setBounds(
      {
        x,
        y,
        width,
        height,
      },
      {ignoreRatioLocked: true},
    );
  };

  unselectApp = () => {
    if (this.state.selectedApp) {
      this.setState({selectedApp: ''});
    }
  };

  toggleResizeFromCenter = (resizeFromCenter: boolean) => {
    this.setState({resizeFromCenter});
  };

  enterFullscreen = () => {
    const {x, y, width, height, screenWidth, screenHeight} = this.state;
    this.unselectApp();
    this.setState({
      isFullscreen: true,
      x: 0,
      y: 0,
      width: screenWidth,
      height: screenHeight,
      showHandles: false,
      original: {
        x,
        y,
        width,
        height,
      },
    });
  };

  exitFullscreen = () => {
    const {original} = this.state;
    this.setState({isFullscreen: false, showHandles: true, ...original});
  };

  startPicking = ({pageX, pageY}: CursorPosition) => {
    this.unselectApp();
    this.setState({isPicking: true, original: {pageX, pageY}});
    this.cursorContainer.addCursorObserver(this.pick);
  };

  // The pointer is captured during a gesture, so it is also reported outside of the window (on
  // another display): the selection ends at the edge of this one
  clampToScreen = ({pageX, pageY}: CursorPosition): CursorPosition => {
    const {screenWidth, screenHeight} = this.state;

    return {
      pageX: Math.max(0, Math.min(screenWidth, pageX)),
      pageY: Math.max(0, Math.min(screenHeight, pageY)),
    };
  };

  pick = (position: CursorPosition) => {
    const {pageX, pageY} = this.clampToScreen(position);
    const {original, isPicking} = this.state;
    const width = Math.abs(original.pageX - pageX);
    const height = Math.abs(original.pageY - pageY);
    if ((width > 0 || height > 0) && isPicking) {
      this.cursorContainer.removeCursorObserver(this.pick);
      const isTop = pageY < original.pageY;
      const isLeft = pageX < original.pageX;
      this.setState({
        x: Math.min(pageX, original.pageX),
        y: Math.min(pageY, original.pageY),
        width,
        height,
        isResizing: true,
        isPicking: false,
        currentHandle: {
          top: isTop,
          bottom: !isTop,
          left: isLeft,
          right: !isLeft,
        },
      });

      this.setOriginal();
      this.cursorContainer.addCursorObserver(this.resize);
    }
  };

  stopPicking = () => {
    if (this.state.isPicking) {
      globalThis.rekap.window.close();
    } else {
      this.cursorContainer.removeCursorObserver(this.pick);
    }
  };

  setOriginal = () => {
    const {x, y, width, height} = this.state;
    this.setState({
      original: {
        x,
        y,
        width,
        height,
      },
    });
  };

  startResizing = (currentHandle: Handle) => {
    if (this.state.isFullscreen) {
      return;
    }

    this.unselectApp();
    this.setOriginal();
    this.setState({currentHandle, isResizing: true});
    this.cursorContainer.addCursorObserver(this.resize);
  };

  stopResizing = () => {
    if (this.state.isFullscreen || !this.state.isResizing) {
      return;
    }

    const {x = 0, y = 0, width = 0, height = 0, ratio, screenWidth, screenHeight} = this.state;
    this.setState({
      currentHandle: undefined,
      isResizing: false,
      showHandles: true,
      isPicking: false,
    });
    this.cursorContainer.removeCursorObserver(this.resize);
    // What is saved (and recorded) is always inside the display
    this.setBounds({
      ...resizeTo(
        {x, y},
        {
          width: Math.min(screenWidth, Math.max(minWidth, width)),
          height: Math.min(screenHeight, Math.max(minHeight, height)),
        },
      ),
      ratio,
    });
  };

  startMoving = ({pageX, pageY}: CursorPosition) => {
    if (this.state.isFullscreen) {
      return;
    }

    this.unselectApp();
    this.setState({
      isMoving: true,
      showHandles: false,
      offsetX: pageX,
      offsetY: pageY,
    });
    this.cursorContainer.addCursorObserver(this.move);
  };

  stopMoving = () => {
    if (this.state.isFullscreen || !this.state.isMoving) {
      return;
    }

    const {x, y, width, height} = this.state;
    this.setBounds({
      x,
      y,
      width,
      height,
    });
    this.setState({isMoving: false, showHandles: true});
    this.cursorContainer.removeCursorObserver(this.move);
    this.updateSettings({x, y});
  };

  move = ({pageX, pageY}: CursorPosition) => {
    const {x = 0, y = 0, offsetX = 0, offsetY = 0, width = 0, height = 0, screenWidth, screenHeight} = this.state;

    const updates: Updates = {
      offsetY: pageY,
      offsetX: pageX,
    };

    if (y + pageY - offsetY + height <= screenHeight && y + pageY - offsetY >= 0) {
      updates.y = y + pageY - offsetY;
    }

    if (x + pageX - offsetX + width <= screenWidth && x + pageX - offsetX >= 0) {
      updates.x = x + pageX - offsetX;
    }

    this.setBounds(updates, {save: false});
  };

  resize = (position: CursorPosition) => {
    const {pageX, pageY} = this.clampToScreen(position);
    const {
      currentHandle,
      x = 0,
      y = 0,
      width = 0,
      height = 0,
      original,
      ratio,
      screenWidth,
      screenHeight,
      resizeFromCenter,
    } = this.state;
    const {top, bottom, left, right} = currentHandle ?? {};
    const {ratioLocked} = this.actionBarContainer.state;
    const updates: Updates = {
      currentHandle: {
        top,
        bottom,
        right,
        left,
      },
    };

    if (top) {
      updates.y = pageY;
      updates.height = height + y - pageY;

      if (resizeFromCenter) {
        updates.height = Math.min(2 * (screenHeight - y) - height, updates.height + y - pageY);
        updates.y = y - (updates.height - height) / 2;
      }
    } else if (bottom) {
      updates.height = pageY - y;
      updates.y = y;

      if (resizeFromCenter) {
        updates.y = Math.max(0, y + height - updates.height);
        updates.height = height + 2 * (y - updates.y);
      }
    }

    if (updates.height !== undefined && updates.height < 0 && !ratioLocked) {
      updates.y += updates.height;
      updates.height = -updates.height;
      updates.currentHandle.bottom = !bottom;
      updates.currentHandle.top = !top;
    }

    if (left) {
      updates.x = pageX;
      updates.width = width + x - pageX;

      if (resizeFromCenter) {
        updates.width = Math.min(2 * (screenWidth - x) - width, updates.width + x - pageX);
        updates.x = x - (updates.width - width) / 2;
      }
    } else if (right) {
      updates.width = pageX - x;
      updates.x = x;

      if (resizeFromCenter) {
        updates.x = Math.max(0, x + width - updates.width);
        updates.width = width + 2 * (x - updates.x);
      }
    }

    if (updates.width !== undefined && updates.width < 0 && !ratioLocked) {
      updates.x += updates.width;
      updates.width = -updates.width;
      updates.currentHandle.left = !left;
      updates.currentHandle.right = !right;
    }

    if (ratioLocked) {
      if (updates.width < 0 && updates.height < 0) {
        updates.currentHandle = {
          bottom: !bottom,
          top: !top,
          left: !left,
          right: !right,
        };
      }

      // Check which dimension has changed the most
      if ((updates.width - original.width) * ratio[1] > (updates.height - original.height) * ratio[0]) {
        let lockedHeight = Math.ceil((updates.width * ratio[1]) / ratio[0]);

        if (resizeFromCenter) {
          updates.y += (updates.height - lockedHeight) / 2;

          if (updates.y < 0 || updates.y + lockedHeight > screenHeight) {
            if (updates.y < 0) {
              lockedHeight += updates.y * 2;
              updates.y = 0;
            } else {
              lockedHeight -= (lockedHeight - (screenHeight - updates.y)) * 2;
              updates.y = screenHeight - lockedHeight;
            }

            const lockedWidth = Math.ceil((lockedHeight * ratio[0]) / ratio[1]);

            updates.x += (updates.width - lockedWidth) / 2;
            updates.width = lockedWidth;
          }
        } else if (top) {
          updates.y += updates.height - lockedHeight;

          if (updates.y < 0) {
            lockedHeight += updates.y;
            const lockedWidth = Math.ceil((lockedHeight * ratio[0]) / ratio[1]);

            updates.y = 0;

            if (left) {
              updates.x += updates.width - lockedWidth;
            }

            updates.width = lockedWidth;
          }
        } else if (updates.y + lockedHeight > screenHeight) {
          lockedHeight = screenHeight - updates.y;
          const lockedWidth = Math.ceil((lockedHeight * ratio[0]) / ratio[1]);

          if (left) {
            updates.x += updates.width - lockedWidth;
          }

          updates.width = lockedWidth;
        }

        updates.height = lockedHeight;
      } else {
        let lockedWidth = Math.ceil((updates.height * ratio[0]) / ratio[1]);

        if (resizeFromCenter) {
          updates.x += (updates.width - lockedWidth) / 2;

          if (updates.x < 0 || updates.x + lockedWidth > screenWidth) {
            if (updates.x < 0) {
              lockedWidth += updates.x * 2;
              updates.x = 0;
            } else {
              lockedWidth -= (lockedWidth - (screenWidth - updates.x)) * 2;
              updates.x = screenWidth - lockedWidth;
            }

            const lockedHeight = Math.ceil((lockedWidth * ratio[1]) / ratio[0]);

            updates.y += (updates.height - lockedHeight) / 2;
            updates.height = lockedHeight;
          }
        } else if (left) {
          updates.x += updates.width - lockedWidth;

          if (updates.x < 0) {
            lockedWidth += updates.x;
            const lockedHeight = Math.ceil((lockedWidth * ratio[1]) / ratio[0]);

            updates.x = 0;

            if (top) {
              updates.y += updates.height - lockedHeight;
            }

            updates.height = lockedHeight;
          }
        } else if (updates.x + lockedWidth > screenWidth) {
          lockedWidth = screenWidth - updates.x;
          const lockedHeight = Math.ceil((lockedWidth * ratio[1]) / ratio[0]);

          if (top) {
            updates.y += updates.height - lockedHeight;
          }

          updates.height = lockedHeight;
        }

        updates.width = lockedWidth;
      }
    }

    this.setBounds(updates, {save: false});
  };
}
