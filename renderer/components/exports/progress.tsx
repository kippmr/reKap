import {clsx} from 'clsx';
import React, {type CSSProperties} from 'react';

import {SpinnerIcon} from '../../vectors';

import styles from './progress.module.css';

export const ProgressSpinner = () => (
  <div className={styles.container}>
    <SpinnerIcon stroke="#fff" />
  </div>
);

export const Progress = ({percent}: {percent: number}) => {
  const circumference = 12 * 2 * Math.PI;
  const offset = circumference - percent * circumference;

  return (
    <svg
      viewBox="0 0 24 24"
      className={styles.progress}
      style={{'--circumference': circumference, '--offset': offset} as CSSProperties}
    >
      <circle
        className={clsx(styles.circle, percent !== 0 && styles.animated)}
        stroke="white"
        strokeWidth="2"
        fill="transparent"
        cx="12"
        cy="12"
        r="12"
      />
    </svg>
  );
};
