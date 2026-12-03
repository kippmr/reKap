import {clsx} from 'clsx';
import {useState, useEffect, type SyntheticEvent} from 'react';

import {connect, CropperContainer} from '../../containers';
import type {CropperState} from '../../containers/cropper';
import {handleKeyboardActivation} from '../../utils/inputs';

import styles from './record-button.module.css';

type RecordButtonProps = {
  cropperExists: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  screenWidth: number;
  screenHeight: number;
  displayId?: number;
  willStartRecording: () => void;
  recordAudio: boolean;
  audioInputDeviceId?: string;
};

const RecordButton = ({
  cropperExists,
  x,
  y,
  width,
  height,
  screenWidth,
  screenHeight,
  displayId,
  willStartRecording,
  recordAudio,
  audioInputDeviceId,
}: RecordButtonProps) => {
  const [showFirstRipple, setShowFirstRipple] = useState(false);
  const [showSecondRipple, setShowSecondRipple] = useState(false);
  const [shouldStop, setShouldStop] = useState(false);

  // Ripples around the button while the microphone picks something up
  useEffect(() => {
    if (!recordAudio || !audioInputDeviceId) {
      return undefined;
    }

    let isActive = true;
    let cleanup = () => {};

    const connectToDevice = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({audio: {deviceId: audioInputDeviceId}});
        const audioContext = new AudioContext();
        const analyser = audioContext.createAnalyser();
        const microphone = audioContext.createMediaStreamSource(stream);

        analyser.smoothingTimeConstant = 0.8;
        analyser.fftSize = 1024;
        microphone.connect(analyser);

        const levels = new Uint8Array(analyser.frequencyBinCount);
        let wasLoud: boolean | undefined;

        // Polling the analyser is enough for a level meter and keeps audio processing off the main thread
        const interval = setInterval(() => {
          analyser.getByteFrequencyData(levels);

          let sum = 0;
          for (const level of levels) {
            sum += level;
          }

          const isLoud = sum / levels.length >= 36;

          if (isLoud === wasLoud) {
            return;
          }

          wasLoud = isLoud;

          if (isLoud) {
            setShowFirstRipple(true);
            setShowSecondRipple(true);
          }

          setShouldStop(!isLoud);
        }, 50);

        cleanup = () => {
          clearInterval(interval);
          microphone.disconnect();
          audioContext.close();

          for (const track of stream.getTracks()) {
            track.stop();
          }
        };

        if (!isActive) {
          cleanup();
        }
      } catch (error) {
        console.error('An error occurred when trying to get audio levels:', error);
      }
    };

    connectToDevice();

    return () => {
      isActive = false;
      cleanup();
    };
  }, [recordAudio, audioInputDeviceId]);

  const shouldFirstStop = () => {
    if (shouldStop) {
      setShowFirstRipple(false);
    }
  };

  const shouldSecondStop = () => {
    if (shouldStop) {
      setShowSecondRipple(false);
    }
  };

  const startRecording = (event: SyntheticEvent) => {
    event.stopPropagation();

    if (!cropperExists) {
      return;
    }

    willStartRecording();

    globalThis.rekap.recording.start({
      cropperBounds: {
        x: x!,
        y: y!,
        width: width!,
        height: height!,
      },
      screenBounds: {
        width: screenWidth,
        height: screenHeight,
      },
      displayId: displayId!,
    });
  };

  return (
    <div
      className={clsx(styles.container, {[styles.cropperExists]: cropperExists})}
      tabIndex={cropperExists ? 0 : -1}
      onKeyDown={handleKeyboardActivation(startRecording)}
    >
      <div className={styles.outer} onPointerDown={startRecording}>
        <div className={styles.inner}>{!cropperExists && <div className={styles.fill} />}</div>
        {showFirstRipple && (
          <div className={clsx(styles.ripple, styles.first)} onAnimationIteration={shouldFirstStop} />
        )}
        {showSecondRipple && (
          <div className={clsx(styles.ripple, styles.second)} onAnimationIteration={shouldSecondStop} />
        )}
      </div>
    </div>
  );
};

export default connect(
  [CropperContainer],
  ({x, y, width, height, screenWidth, screenHeight, displayId, recordAudio, audioInputDeviceId}: CropperState) => ({
    x,
    y,
    width,
    height,
    screenWidth,
    screenHeight,
    displayId,
    recordAudio,
    audioInputDeviceId,
  }),
  ({willStartRecording}: CropperContainer) => ({willStartRecording}),
)(RecordButton);
