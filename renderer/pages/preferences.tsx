import {clsx} from 'clsx';
import {useEffect, useState} from 'react';

import {NativeWindow, SegmentedControl} from '../components/native';
import General from '../components/preferences/general';
import Plugins from '../components/preferences/plugins';
import PreferencesContainer, {preferencesCategories} from '../containers/preferences';
import {Provider, useSelector} from '../utils/store';

import './preferences.css';

const preferencesContainer = new PreferencesContainer();
const containers = [preferencesContainer];

const PreferencesPage = () => {
  const [overlay, setOverlay] = useState(false);
  const {category, isMounted} = useSelector(preferencesContainer, state => ({
    category: state.category,
    isMounted: state.isMounted,
  }));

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

  useEffect(() => {
    if (isMounted) {
      // The settings are available synchronously: show the window as soon as they are painted
      requestAnimationFrame(() => {
        globalThis.rekap.window.ready();
      });
    }
  }, [isMounted]);

  return (
    <Provider inject={containers}>
      <NativeWindow
        center={
          <SegmentedControl
            label="Preferences"
            appearance="glass"
            segments={preferencesCategories}
            value={category}
            onChange={preferencesContainer.selectCategory}
          />
        }
      >
        {isMounted && (category === 'plugins' ? <Plugins /> : <General />)}
      </NativeWindow>
      {/* Dims the window while a plugin's configuration is open as a sheet */}
      <div className={clsx('overlay', {active: overlay})} />
    </Provider>
  );
};

export default PreferencesPage;
