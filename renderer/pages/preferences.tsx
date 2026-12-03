import {clsx} from 'clsx';
import {useEffect, useState} from 'react';

import Categories from '../components/preferences/categories';
import PreferencesNavigation from '../components/preferences/navigation';
import WindowHeader from '../components/window-header';
import PreferencesContainer from '../containers/preferences';
import {Provider} from '../utils/store';

import './preferences.css';

const preferencesContainer = new PreferencesContainer();
const containers = [preferencesContainer];

const PreferencesPage = () => {
  const [overlay, setOverlay] = useState(false);

  useEffect(() => {
    const {preferences} = globalThis.rekap;
    const initialOptions = preferences.getInitialOptions();

    if (initialOptions) {
      preferencesContainer.setNavigation(initialOptions);
    }

    preferencesContainer.mount(setOverlay);

    // The window was already open and is asked to navigate
    return preferences.onOptions(preferencesContainer.setNavigation);
  }, []);

  return (
    <div className="cover-window">
      <div className={clsx('overlay', {active: overlay})} />
      <Provider inject={containers}>
        <WindowHeader title="Preferences">
          <PreferencesNavigation />
        </WindowHeader>
        <Categories />
      </Provider>
    </div>
  );
};

export default PreferencesPage;
