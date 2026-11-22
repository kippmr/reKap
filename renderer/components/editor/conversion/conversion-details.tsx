import {type UseConversionState} from 'hooks/editor/use-conversion';

import styles from './conversion-details.module.css';

const ConversionDetails = ({conversion, showInFolder}: {conversion: UseConversionState; showInFolder: () => void}) => {
  const message = conversion?.message;
  const title = conversion?.titleWithFormat;
  const description = conversion?.description;
  const size = conversion?.fileSize;

  return (
    <div className={styles.conversionDetails}>
      <div className={styles.message}>{message}</div>
      <div className={styles.details}>
        <div className={styles.left}>
          <div className={styles.title} title={title} onClick={showInFolder}>
            {title}
          </div>
          <div className={styles.description}>{description}</div>
        </div>
        <div className={styles.size}>{size}</div>
      </div>
    </div>
  );
};

export default ConversionDetails;
