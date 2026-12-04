import {Format} from 'common/types';
import {useState, useEffect, useMemo, type SyntheticEvent} from 'react';

import {evaluateMath} from '../../../utils/evaluate-math';
import {shake} from '../../../utils/inputs';
import KeyboardNumberInput from '../../keyboard-number-input';
import OptionsContainer from '../options-container';
import VideoMetadataContainer from '../video-metadata-container';
import Select from './select';
import Slider from './slider';

import styles from './left.module.css';

const percentValues = [100, 75, 50, 33, 25, 20, 10];

const LeftOptions = () => {
  const {width = 0, height = 0, setDimensions, fps, updateFps, originalFps, format} = OptionsContainer.useContainer();
  const metadata = VideoMetadataContainer.useContainer();

  const [widthValue, setWidthValue] = useState<string>();
  const [heightValue, setHeightValue] = useState<string>();

  const onChange = (event: SyntheticEvent<HTMLInputElement>, {ignoreEmpty = true}: {ignoreEmpty?: boolean} = {}) => {
    if (!ignoreEmpty) {
      onBlur(event);
      return;
    }

    const {
      currentTarget: {name, value},
    } = event;
    if (name === 'width') {
      setWidthValue(value);
    } else {
      setHeightValue(value);
    }
  };

  const onBlur = (event: SyntheticEvent<HTMLInputElement>) => {
    const {currentTarget} = event;
    const {name} = currentTarget;

    let value: number | undefined;
    try {
      value = evaluateMath(currentTarget.value);
    } catch {}

    // Fallback to last valid
    const updates = {width, height};

    if (value) {
      value = Math.round(value);
      const ratio = metadata.width / metadata.height;

      if (name === 'width') {
        const min = Math.max(1, Math.ceil(ratio));

        if (value < min) {
          shake(currentTarget, {className: 'shake-left'});
          updates.width = min;
        } else if (value > metadata.width) {
          shake(currentTarget, {className: 'shake-left'});
          updates.width = metadata.width;
        } else {
          updates.width = value;
        }

        updates.height = Math[ratio > 1 ? 'ceil' : 'floor'](updates.width / ratio);
      } else {
        const min = Math.max(1, Math.ceil(1 / ratio));

        if (value < min) {
          shake(currentTarget, {className: 'shake-right'});
          updates.height = min;
        } else if (value > metadata.height) {
          shake(currentTarget, {className: 'shake-right'});
          updates.height = metadata.height;
        } else {
          updates.height = value;
        }

        updates.width = Math[ratio > 1 ? 'floor' : 'ceil'](updates.height * ratio);
      }
    } else if (name === 'width') {
      shake(currentTarget, {className: 'shake-left'});
    } else {
      shake(currentTarget, {className: 'shake-right'});
    }

    setDimensions(updates);
    setWidthValue(updates.width.toString());
    setHeightValue(updates.height.toString());
  };

  useEffect(() => {
    if (!(width && height)) {
      return;
    }

    setWidthValue(width.toString());
    setHeightValue(height.toString());
  }, [width, height]);

  const percentOptions = useMemo(() => {
    const ratio = metadata.width / metadata.height;

    const options = percentValues.map(percent => {
      const adjustedWidth = Math.round(metadata.width * (percent / 100));
      const adjustedHeight = Math[ratio > 1 ? 'ceil' : 'floor'](adjustedWidth / ratio);

      return {
        label: `${adjustedWidth} x ${adjustedHeight} (${percent === 100 ? 'Original' : `${percent}%`})`,
        value: {width: adjustedWidth, height: adjustedHeight},
        checked: width === adjustedWidth,
      };
    });

    if (options.every(opt => !opt.checked)) {
      return [
        {
          label: 'Custom',
          value: {width, height},
          checked: true,
        },
        {
          separator: true,
        },
        ...options,
      ];
    }

    return options;
  }, [metadata, width, height]);

  const selectPercentage = (updates?: {width: number; height: number}) => {
    if (!updates) {
      return;
    }

    setDimensions(updates);
    setWidthValue(updates.width.toString());
    setHeightValue(updates.height.toString());
  };

  // Same limit as `maxGifFps` in main/converters/utils.ts: a GIF cannot play faster than 50 FPS
  const maxFps = format === Format.gif ? Math.min(originalFps, 50) : originalFps;

  const percentLabel = `${Math.round((width / metadata.width) * 100)}%`;

  return (
    <div className={styles.container}>
      <div className={styles.label}>Size</div>
      <KeyboardNumberInput
        className={styles.keyboardInput}
        value={widthValue || ''}
        size={5}
        name="width"
        min={1}
        max={metadata.width}
        onChange={onChange}
        onBlur={onBlur}
      />
      <KeyboardNumberInput
        className={styles.keyboardInput}
        value={heightValue || ''}
        size={5}
        name="height"
        min={1}
        max={metadata.height}
        onChange={onChange}
        onBlur={onBlur}
      />
      <div className={styles.percent}>
        <Select options={percentOptions as any} customLabel={percentLabel} onChange={selectPercentage} />
      </div>
      <div className={styles.label}>FPS</div>
      <div className={styles.fps}>
        <Slider value={Math.min(fps ?? maxFps, maxFps)} min={5} max={maxFps} onChange={updateFps} />
      </div>
    </div>
  );
};

export default LeftOptions;
