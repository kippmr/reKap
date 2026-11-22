import type {PluginInfo} from 'common/bridge';
import type {TransitionEventHandler} from 'react';

import Plugin from './plugin';

import styles from './tab.module.css';

type EmptyTabProps = {
  title: string;
  subtitle: string;
  link: string;
  onClick: () => void;
  showIcon?: boolean;
  image?: string;
};

export const EmptyTab = ({title, subtitle, link, onClick, showIcon, image}: EmptyTabProps) => (
  <div className={styles.container}>
    <div className={styles.content}>
      {showIcon && <div className={styles.icon}>📦</div>}
      <div className={styles.title}>{title}</div>
      <div className={styles.subtitle}>{subtitle}</div>
      <div className={styles.link} onClick={onClick}>
        {link}
      </div>
    </div>
    <footer className={styles.footer} style={image ? {backgroundImage: `url(${image})`} : undefined} />
  </div>
);

type TabProps = {
  current?: string;
  plugins: PluginInfo[];
  disabled?: boolean;
  onClick: (plugin: PluginInfo) => void;
  onTransitionEnd?: TransitionEventHandler<HTMLDivElement>;
  openConfig: (name: string) => void;
  tabIndex?: number;
};

const Tab = ({current, plugins, disabled, onClick, onTransitionEnd, openConfig, tabIndex}: TabProps) =>
  plugins.map(plugin => (
    <Plugin
      key={plugin.name}
      tabIndex={tabIndex}
      plugin={plugin}
      disabled={disabled}
      loading={current === plugin.name}
      checked={plugin.isInstalled ? current !== plugin.name : current === plugin.name}
      openConfig={plugin.hasConfig ? () => openConfig(plugin.name) : undefined}
      onClick={() => onClick(plugin)}
      onTransitionEnd={onTransitionEnd}
    />
  ));

export default Tab;
