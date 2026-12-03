import React from 'react';

import {connect, PreferencesContainer} from '../../../containers';
import type {PreferencesState} from '../../../containers/preferences';
import General from './general';
import Plugins from './plugins';

import styles from './index.module.css';

const CATEGORIES = [
  {
    name: 'general',
    Component: General,
  },
  {
    name: 'plugins',
    Component: Plugins,
  },
];

type CategoriesProps = Pick<PreferencesState, 'category' | 'isMounted'>;

class Categories extends React.Component<CategoriesProps> {
  override componentDidMount() {
    this.showWhenMounted({});
  }

  override componentDidUpdate(previousProps: CategoriesProps) {
    this.showWhenMounted(previousProps);
  }

  showWhenMounted(previousProps: Partial<CategoriesProps>) {
    if (!previousProps.isMounted && this.props.isMounted) {
      // The settings are available synchronously: show the window as soon as they are painted
      requestAnimationFrame(() => {
        globalThis.rekap.window.ready();
      });
    }
  }

  override render() {
    const {category} = this.props;

    const index = CATEGORIES.findIndex(({name}) => name === category);

    return (
      <div className={styles.categoriesContainer}>
        <div className={styles.switcher} style={{marginLeft: `-${index * 100}%`}} />
        {CATEGORIES.map(({name, Component}) => (
          <Component key={name} />
        ))}
      </div>
    );
  }
}

export default connect([PreferencesContainer], ({category, isMounted}: PreferencesState) => ({category, isMounted}))(
  Categories,
);
