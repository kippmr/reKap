import {useEffect, useState} from 'react';

import Config from '../components/config';
import WindowHeader from '../components/window-header';
import {ConfigContainer, Provider} from '../containers';

import './config.css';

const configContainer = new ConfigContainer();
const containers = [configContainer];

const ConfigPage = () => {
  // What this window was opened for (was the `plugin` / `edit-service` messages)
  const [target] = useState(() => globalThis.rekap.pluginConfig.getTarget());
  const title = target?.serviceTitle ?? target?.pluginName.replace(/^rekap-/, '') ?? '';

  useEffect(() => {
    if (target) {
      configContainer.load(target).then(async () => globalThis.rekap.window.ready());
    }
  }, [target]);

  return (
    <div className="root">
      <div className="cover-window">
        <Provider inject={containers}>
          <WindowHeader title={title} />
          <Config />
        </Provider>
      </div>
    </div>
  );
};

export default ConfigPage;
