import {useState, useEffect, startTransition, type ChangeEvent, type KeyboardEvent, type SyntheticEvent} from 'react';

import {shake} from '../../../utils/inputs';
import {TooltipIcon} from '../../../vectors';

import styles from './slider.module.css';

type Props = {
  value: number;
  onChange: (newValue: number) => void;
  min: number;
  max: number;
};

const Slider = (props: Props) => {
  const [isOpen, setIsOpen] = useState(false);
  const [valueText, setValueText] = useState(props.value?.toString());
  // The thumb follows the pointer at once, the rest of the editor catches up in a transition
  const [sliderValue, setSliderValue] = useState(props.value);

  useEffect(() => {
    setValueText(props.value?.toString());
    setSliderValue(props.value);
  }, [props.value]);

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    setValueText(event.currentTarget.value);
  };

  const onBlur = (event: SyntheticEvent<HTMLInputElement>) => {
    const {currentTarget} = event;
    const value = Number.parseInt(currentTarget.value, 10);

    if (value && value >= props.min && value <= props.max) {
      // Leaving the field without a new value is not a change (a change is remembered by the editor)
      if (value !== props.value) {
        props.onChange(value);
      }

      setValueText(value.toString());
    } else if (value) {
      const newValue = Math.min(Math.max(value, props.min), props.max);
      props.onChange(newValue);
      setValueText(newValue.toString());
      shake(currentTarget);
    } else {
      setValueText(props.value.toString());
      shake(currentTarget);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      onBlur(event);
    }
  };

  const onSliderChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = Number.parseInt(event.currentTarget.value, 10);
    setSliderValue(value);
    setValueText(value.toString());
    startTransition(() => {
      props.onChange(value);
    });
  };

  return (
    <div className={styles.container}>
      {isOpen && (
        <div
          className={styles.overlay}
          onClick={() => {
            setIsOpen(false);
          }}
        />
      )}
      <input
        type="text"
        className={styles.value}
        value={valueText || ''}
        onChange={onChange}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        onFocus={() => {
          setIsOpen(true);
        }}
      />
      {isOpen && (
        <div
          className={styles.popup}
          onClick={event => {
            event.stopPropagation();
          }}
        >
          <input
            type="range"
            className={styles.slider}
            min={props.min}
            max={props.max}
            step={1}
            value={sliderValue || props.min}
            onChange={onSliderChange}
            onBlur={() => {
              setIsOpen(false);
            }}
          />
          <div className={styles.arrow}>
            <TooltipIcon fill="var(--slider-popup-background)" hoverFill="var(--slider-popup-background)" />
          </div>
        </div>
      )}
    </div>
  );
};

export default Slider;
