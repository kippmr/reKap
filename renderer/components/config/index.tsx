import {clsx} from 'clsx';
import React from 'react';

import {connect, ConfigContainer} from '../../containers';
import type {ConfigState} from '../../containers/config';
import Tab from './tab';

import styles from './index.module.css';

type ConfigProps = Pick<ConfigState, 'validators' | 'values' | 'selectedTab' | 'serviceTitle'> &
  Pick<ConfigContainer, 'onChange' | 'selectTab' | 'closeWindow' | 'openConfig' | 'viewOnGithub'>;

class Config extends React.Component<ConfigProps> {
  override render() {
    const {validators, values, onChange, selectedTab, selectTab, closeWindow, openConfig, viewOnGithub, serviceTitle} =
      this.props;

    if (!validators) {
      return null;
    }

    return (
      <div className={styles.container}>
        {validators.length > 1 && (
          <nav className={styles.serviceNav}>
            {validators.map((validator, index) => (
              <div
                key={validator.title}
                className={clsx(styles.navTab, {[styles.selected]: selectedTab === index})}
                onClick={() => selectTab(index)}
              >
                {validator.title}
              </div>
            ))}
          </nav>
        )}
        <div className={styles.tabContainer}>
          <div className={styles.switcher} style={{marginLeft: `${-selectedTab * 100}%`}} />
          {validators.map(validator => (
            <div key={validator.title} className={styles.tab}>
              <Tab
                validator={validator}
                values={values ?? {}}
                openConfig={openConfig}
                viewOnGithub={viewOnGithub}
                serviceTitle={serviceTitle}
                onChange={onChange}
              />
            </div>
          ))}
        </div>
        <footer className={styles.footer}>
          <div className={styles.fade} />
          <button type="button" className={styles.done} onClick={closeWindow}>
            Done
          </button>
        </footer>
      </div>
    );
  }
}

export default connect(
  [ConfigContainer],
  ({validators, values, selectedTab, serviceTitle}: ConfigState) => ({
    validators,
    values,
    selectedTab,
    serviceTitle,
  }),
  ({onChange, selectTab, closeWindow, openConfig, viewOnGithub}: ConfigContainer) => ({
    onChange,
    selectTab,
    closeWindow,
    openConfig,
    viewOnGithub,
  }),
)(Config);
