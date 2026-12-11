import {PushButton} from './controls';
import Symbol, {type SymbolName} from './symbol';

import styles from './empty-state.module.css';

type EmptyStateProps = {
  symbol: SymbolName;
  title: string;
  message?: string;
  action?: {label: string; onClick: () => void};
};

/**
Fills the content of a window that has nothing to list, and says why.
*/
const EmptyState = ({symbol, title, message, action}: EmptyStateProps) => (
  <div className={styles.emptyState}>
    <Symbol name={symbol} size={44} className={styles.symbol} />
    <div className={styles.title}>{title}</div>
    {message && <div className={styles.message}>{message}</div>}
    {action && (
      <div className={styles.action}>
        <PushButton onClick={action.onClick}>{action.label}</PushButton>
      </div>
    )}
  </div>
);

export default EmptyState;
