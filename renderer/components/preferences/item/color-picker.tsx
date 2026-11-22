import {clsx} from 'clsx';
import type {ChangeEvent} from 'react';

import styles from './color-picker.module.css';

type ColorPickerProps = {
  hasErrors?: boolean;
  value: string;
  onChange: (value: string) => void;
};

const ColorPicker = ({hasErrors, value, onChange}: ColorPickerProps) => {
  const className = clsx(styles.container, {[styles.hasErrors]: hasErrors});
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.currentTarget.value.toUpperCase();
    onChange(value.startsWith('#') ? value : `#${value}`);
  };

  return (
    <div className={className}>
      <div className={styles.preview} style={{backgroundColor: value}}>
        <input className={styles.color} type="color" value={value} onChange={handleChange} />
      </div>
      <input
        className={styles.text}
        type="text"
        value={value.startsWith('#') ? value.slice(1) : value}
        size={7}
        onChange={handleChange}
        onMouseUp={event => {
          event.currentTarget.select();
        }}
      />
    </div>
  );
};

export default ColorPicker;
