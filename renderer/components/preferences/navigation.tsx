import {clsx} from 'clsx';
import React from 'react';

import {connect, PreferencesContainer} from '../../containers';
import type {PreferencesState} from '../../containers/preferences';
import {handleKeyboardActivation} from '../../utils/inputs';
import {SettingsIcon, PluginsIcon} from '../../vectors';

import styles from './navigation.module.css';

const CATEGORIES = [
  {
    name: 'general',
    icon: SettingsIcon,
  },
  {
    name: 'plugins',
    icon: PluginsIcon,
  },
];

type PreferencesNavigationProps = Pick<PreferencesState, 'category'> & Pick<PreferencesContainer, 'selectCategory'>;

class PreferencesNavigation extends React.Component<PreferencesNavigationProps> {
  static defaultProps = {
    category: 'general',
  };

  override render() {
    const {selectCategory, category} = this.props;

    return (
      <nav className={styles.prefsNav}>
        {CATEGORIES.map(({name, icon: Icon}) => (
          <div
            key={name}
            tabIndex={0}
            className={clsx(styles.navItem, {[styles.active]: category === name})}
            onClick={() => selectCategory(name)}
            onKeyDown={handleKeyboardActivation(() => selectCategory(name))}
          >
            <Icon size="2.4rem" active={category === name} />
            <span className={styles.label}>{name}</span>
          </div>
        ))}
      </nav>
    );
  }
}

export default connect(
  [PreferencesContainer],
  ({category}: PreferencesState) => ({category}),
  ({selectCategory}: PreferencesContainer) => ({selectCategory}),
)(PreferencesNavigation);
