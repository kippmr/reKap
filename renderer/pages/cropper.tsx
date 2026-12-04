import {useEffect, useState} from 'react';

import ActionBar from '../components/action-bar';
import Overlay from '../components/cropper/overlay';
import ActionBarContainer from '../containers/action-bar';
import CropperContainer from '../containers/cropper';
import CursorContainer from '../containers/cursor';
import {Provider} from '../utils/store';

import './cropper.css';

const cursorContainer = new CursorContainer();
const cropperContainer = new CropperContainer();
const actionBarContainer = new ActionBarContainer();

cropperContainer.bindCursor(cursorContainer);
cropperContainer.bindActionBar(actionBarContainer);
actionBarContainer.bindCursor(cursorContainer);
actionBarContainer.bindCropper(cropperContainer);

const containers = [cursorContainer, cropperContainer, actionBarContainer];

let lastRatioLockState: boolean | undefined;
let hasDisplay = false;

// The display is known before the first render (was the `display` message)
const setDisplay = () => {
  const display = globalThis.rekap.cropper.getDisplay();

  if (display && !hasDisplay) {
    hasDisplay = true;
    cropperContainer.setDisplay(display);
    actionBarContainer.setDisplay(display);
  }

  return hasDisplay;
};

const handleKeyEvent = (event: KeyboardEvent) => {
  switch (event.key) {
    case 'Escape': {
      // The window stays focused after the record button is clicked: it is the recording overlay then
      if (!cropperContainer.state.willStartRecording && !cropperContainer.state.isRecording) {
        globalThis.rekap.window.close();
      }

      break;
    }

    case 'Shift': {
      if (event.type === 'keydown' && !event.defaultPrevented) {
        if (lastRatioLockState === undefined) {
          lastRatioLockState = Boolean(actionBarContainer.state.ratioLocked);
        }

        actionBarContainer.toggleRatioLock(true);
      } else if (event.type === 'keyup' && lastRatioLockState !== undefined) {
        actionBarContainer.toggleRatioLock(lastRatioLockState);
        lastRatioLockState = undefined;
      }

      break;
    }

    case 'Alt': {
      cropperContainer.toggleResizeFromCenter(event.type === 'keydown');
      break;
    }

    default: {
      break;
    }
  }
};

const CropperPage = () => {
  const [isReady] = useState(setDisplay);

  useEffect(() => {
    const {cropper} = globalThis.rekap;

    const unsubscribers = [
      cropper.onSelectApp(app => {
        cropperContainer.selectApp(app);
        cropperContainer.setActive(true);
      }),
      cropper.onActiveChange(isActive => {
        cropperContainer.setActive(isActive);
      }),
      cropper.onStartRecording(() => {
        cropperContainer.setRecording();
      }),
    ];

    document.addEventListener('keydown', handleKeyEvent);
    document.addEventListener('keyup', handleKeyEvent);

    return () => {
      for (const unsubscribe of unsubscribers) {
        unsubscribe();
      }

      document.removeEventListener('keydown', handleKeyEvent);
      document.removeEventListener('keyup', handleKeyEvent);
    };
  }, []);

  return (
    <div className="cover-screen">
      {isReady && (
        <Provider inject={containers}>
          <Overlay>
            <ActionBar />
          </Overlay>
        </Provider>
      )}
    </div>
  );
};

export default CropperPage;
