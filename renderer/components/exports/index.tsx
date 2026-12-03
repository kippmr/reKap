import React, {useEffect, useMemo} from 'react';

import useExportsList from '../../hooks/exports/use-exports-list';
import Export from './export';

import styles from './index.module.css';

const Exports = () => {
  // oxlint-disable-next-line typescript/no-useless-default-assignment -- the hook has no initial state: `state` is undefined until main answers, whatever its type says
  const {state = [], isLoading} = useExportsList();

  const exportList = useMemo(() => state.toReversed(), [state]);

  // The rows show the window when they have loaded. Without any there is nothing to wait for.
  useEffect(() => {
    if (!isLoading && state.length === 0) {
      globalThis.rekap.window.ready();
    }
  }, [isLoading, state.length]);

  return (
    <div className={styles.exports}>
      {exportList.map(id => (
        <Export key={id} id={id} />
      ))}
    </div>
  );
};

export default Exports;
