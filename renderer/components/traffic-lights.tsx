import {clsx} from 'clsx';
import type {FunctionComponent} from 'react';

import useTheme from '../hooks/use-theme';

import styles from './traffic-lights.module.css';

type TrafficLightsProps = {
  shouldClose?: () => PromiseLike<boolean>;
};

const TrafficLights: FunctionComponent<TrafficLightsProps> = props => {
  const rekapWindow = globalThis.rekap.window;
  const {tint} = useTheme();
  const {closable, minimizable, maximizable} = rekapWindow.getInfo();

  const enabled: Record<string, boolean> = {
    close: closable,
    minimize: minimizable,
    maximize: maximizable,
  };

  const getClassName = (name: string) => clsx(styles.trafficLight, styles[name], {[styles.disabled]: !enabled[name]});

  const close = async () => {
    if (!props.shouldClose || (await props.shouldClose())) {
      rekapWindow.close();
    }
  };

  const minimize = () => {
    rekapWindow.minimize();
  };

  const maximize = () => {
    rekapWindow.toggleFullScreen();
  };

  return (
    <div className={clsx(styles.trafficLights, styles[tint])}>
      <div role="button" className={getClassName('close')} onClick={close}>
        <svg width="12" height="12">
          <circle cx="6" cy="6" r="5.75" strokeWidth="0.5" />
          <line x1="3.17" y1="3.17" x2="8.83" y2="8.83" stroke="black" />
          <line x1="3.17" y1="8.83" x2="8.83" y2="3.17" stroke="#760e0e" />
        </svg>
      </div>
      <div role="button" className={getClassName('minimize')} onClick={minimize}>
        <svg width="12" height="12">
          <circle cx="6" cy="6" r="5.75" strokeWidth="0.5" />
          <line x1="2" y1="6" x2="10" y2="6" />
        </svg>
      </div>
      <div role="button" className={getClassName('maximize')} onClick={maximize}>
        <svg width="12" height="12">
          <circle cx="6" cy="6" r="5.75" strokeWidth="0.5" />
          <rect x="3.5" y="3.5" width="5" height="5" rx="1" ry="1" />
          <rect className={styles.backgroundRect} x="5.5" y="1.5" width="1" height="9" transform="rotate(-45 6 6)" />
        </svg>
      </div>
    </div>
  );
};

export default TrafficLights;
