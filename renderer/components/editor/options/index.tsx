import LeftOptions from './left';
import RightOptions from './right';

import styles from './index.module.css';

const Options = () => (
  <div className={styles.container}>
    <LeftOptions />
    <RightOptions />
  </div>
);

export default Options;
