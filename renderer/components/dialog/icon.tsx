import iconUrl from '../../assets/kap-icon.png';

import styles from './icon.module.css';

const Icon = () => (
  <div className={styles.icon}>
    <img className={styles.image} src={iconUrl} />
  </div>
);

export default Icon;
