import type {ReactNode} from 'react';

import styles from './window-header.module.css';

const WindowHeader = ({title, children}: {title?: ReactNode; children?: ReactNode}) => (
  <header className={styles.windowHeader}>
    <span className={styles.title}>{title}</span>
    {children}
  </header>
);

export default WindowHeader;
