import {clsx} from 'clsx';
import type {CSSProperties, KeyboardEvent} from 'react';

import styles from './segmented-control.module.css';

export type Segment<Value extends string> = {
  value: Value;
  label: string;
};

type SegmentedControlProps<Value extends string> = {
  // What the segments choose between: the accessible name of the group
  label: string;
  segments: ReadonlyArray<Segment<Value>>;
  value: Value;
  onChange: (value: Value) => void;
  // `glass` floats in a toolbar, `plain` sits on the content
  appearance?: 'glass' | 'plain';
};

/**
Switches between a few views. The selected segment slides under its label.
*/
const SegmentedControl = <Value extends string>({
  label,
  segments,
  value,
  onChange,
  appearance = 'plain',
}: SegmentedControlProps<Value>) => {
  const selectedIndex = Math.max(
    0,
    segments.findIndex(segment => segment.value === value),
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const next = segments[selectedIndex + step];

    if (step !== 0 && next) {
      event.preventDefault();
      onChange(next.value);
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={clsx(styles.control, styles[appearance])}
      style={{'--segments': segments.length, '--selected': selectedIndex} as CSSProperties}
      onKeyDown={onKeyDown}
    >
      <div className={styles.thumb} />
      {segments.map(segment => (
        <button
          key={segment.value}
          type="button"
          role="radio"
          aria-checked={segment.value === value}
          // One tab stop for the group, arrow keys within it
          tabIndex={segment.value === value ? 0 : -1}
          className={styles.segment}
          onClick={() => {
            onChange(segment.value);
          }}
        >
          {segment.label}
        </button>
      ))}
    </div>
  );
};

export default SegmentedControl;
