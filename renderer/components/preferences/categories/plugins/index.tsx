import {clsx} from 'clsx';
import React from 'react';

import {connect, PreferencesContainer} from '../../../../containers';
import type {PreferencesState} from '../../../../containers/preferences';
import {handleKeyboardActivation} from '../../../../utils/inputs';
import Category from '../category';
import Tab, {EmptyTab} from './tab';

import styles from './index.module.css';

type PluginsProps = Pick<
  PreferencesState,
  'pluginBeingInstalled' | 'pluginBeingUninstalled' | 'onTransitionEnd' | 'tab' | 'npmError' | 'category'
> &
  Required<Pick<PreferencesState, 'pluginsInstalled' | 'pluginsFromNpm'>> &
  Pick<PreferencesContainer, 'togglePlugin' | 'selectTab' | 'fetchFromNpm' | 'openPluginsConfig'>;

class Plugins extends React.Component<PluginsProps> {
  static defaultProps = {
    pluginsInstalled: [],
    pluginsFromNpm: [],
    category: 'general',
  };

  override render() {
    const {
      pluginsInstalled,
      pluginsFromNpm,
      pluginBeingInstalled,
      pluginBeingUninstalled,
      togglePlugin,
      onTransitionEnd,
      tab,
      selectTab,
      npmError,
      fetchFromNpm,
      openPluginsConfig,
      category,
    } = this.props;

    const tabIndex = category === 'plugins' ? 0 : -1;
    const allPlugins = [...pluginsInstalled, ...pluginsFromNpm].toSorted((a, b) =>
      a.isCompatible === b.isCompatible
        ? a.prettyName.localeCompare(b.prettyName)
        : Number(b.isCompatible) - Number(a.isCompatible),
    );

    return (
      <Category>
        <div className={styles.container}>
          <nav className={styles.pluginsNav}>
            <div
              tabIndex={tabIndex}
              className={clsx(styles.navTab, {[styles.selected]: tab === 'discover'})}
              onClick={() => selectTab('discover')}
              onKeyDown={handleKeyboardActivation(() => selectTab('discover'))}
            >
              Discover
            </div>
            <div
              tabIndex={tabIndex}
              className={clsx(styles.navTab, {[styles.selected]: tab === 'installed'})}
              onClick={() => selectTab('installed')}
              onKeyDown={handleKeyboardActivation(() => selectTab('installed'))}
            >
              Installed
            </div>
          </nav>
          <div className={styles.tabContainer}>
            <div className={styles.switcher} style={{marginLeft: `${tab === 'discover' ? 0 : -100}%`}} />
            <div className={styles.tab} id="discover">
              {npmError ? (
                <EmptyTab
                  showIcon
                  title="Oops!"
                  subtitle="Something went wrong…"
                  link="Refresh"
                  onClick={fetchFromNpm}
                />
              ) : (
                <Tab
                  tabIndex={tabIndex === 0 && tab === 'discover' ? 0 : -1}
                  current={pluginBeingInstalled || pluginBeingUninstalled}
                  plugins={allPlugins}
                  openConfig={openPluginsConfig}
                  disabled={Boolean(pluginBeingInstalled || pluginBeingUninstalled)}
                  onTransitionEnd={onTransitionEnd}
                  onClick={togglePlugin}
                />
              )}
            </div>
            <div className={styles.tab} id="installed">
              {pluginsInstalled.length === 0 ? (
                <EmptyTab
                  showIcon
                  title="No plugins yet"
                  subtitle="Customize reKap to your liking with plugins."
                  link="Browse"
                  onClick={() => selectTab('discover')}
                />
              ) : (
                <Tab
                  tabIndex={tabIndex === 0 && tab === 'installed' ? 0 : -1}
                  disabled={Boolean(pluginBeingInstalled)}
                  current={pluginBeingUninstalled}
                  plugins={pluginsInstalled}
                  openConfig={openPluginsConfig}
                  onClick={togglePlugin}
                  onTransitionEnd={onTransitionEnd}
                />
              )}
            </div>
          </div>
        </div>
      </Category>
    );
  }
}

export default connect(
  [PreferencesContainer],
  ({
    pluginsInstalled,
    pluginsFromNpm,
    pluginBeingInstalled,
    pluginBeingUninstalled,
    onTransitionEnd,
    tab,
    npmError,
    category,
  }: PreferencesState) => ({
    pluginsInstalled,
    pluginsFromNpm,
    pluginBeingInstalled,
    pluginBeingUninstalled,
    onTransitionEnd,
    tab,
    npmError,
    category,
  }),
  ({togglePlugin, selectTab, fetchFromNpm, openPluginsConfig}: PreferencesContainer) => ({
    togglePlugin,
    selectTab,
    fetchFromNpm,
    openPluginsConfig,
  }),
)(Plugins);
