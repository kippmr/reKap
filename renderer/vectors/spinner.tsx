import type {CSSProperties} from 'react';

import styles from './spinner.module.css';

const SpinnerIcon = ({stroke = 'var(--rekap)'}: {stroke?: string}) => (
  <svg viewBox="0 0 16 16">
    <circle
      className={styles.circle}
      cx="8"
      cy="8"
      r="7"
      strokeWidth="1"
      fill="none"
      style={{'--spinner-stroke': stroke} as CSSProperties}
    />
  </svg>
);

export default SpinnerIcon;
