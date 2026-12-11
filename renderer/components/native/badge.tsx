import type {ReactNode} from 'react';

import styles from './badge.module.css';

export type BadgeTone = 'neutral' | 'blue' | 'purple' | 'pink' | 'orange' | 'green' | 'teal';

type BadgeProps = {
  // The colour is part of the message: the same kind of thing always gets the same tone
  tone?: BadgeTone;
  children: ReactNode;
};

/**
A short tinted label that can be told apart at a glance.
*/
const Badge = ({tone = 'neutral', children}: BadgeProps) => (
  <span className={styles.badge} data-tone={tone}>
    {children}
  </span>
);

export default Badge;
