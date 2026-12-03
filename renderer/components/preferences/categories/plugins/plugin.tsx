import type {PluginInfo} from 'common/bridge';
import type {TransitionEventHandler} from 'react';

import {EditIcon, ErrorIcon} from '../../../../vectors';
import Item from '../../item';
import Switch from '../../item/switch';

import styles from './plugin.module.css';

type PluginTitleProps = {
  title: string;
  label?: string;
  onClick: () => void;
};

const PluginTitle = ({title, label, onClick}: PluginTitleProps) => (
  <div>
    <div className={styles.pluginTitle} onClick={onClick}>
      {title}
    </div>
    <span className={styles.label}>{label}</span>
  </div>
);

type PluginProps = {
  // `macosVersion` is not part of the snapshot main sends, the check is kept for plugins that carry it
  plugin: PluginInfo & {macosVersion?: string};
  checked?: boolean;
  disabled?: boolean;
  onTransitionEnd?: TransitionEventHandler<HTMLDivElement>;
  onClick: () => void;
  loading?: boolean;
  openConfig?: () => void;
  tabIndex?: number;
};

const Plugin = ({plugin, checked, disabled, onTransitionEnd, onClick, loading, openConfig, tabIndex}: PluginProps) => {
  const requiredVersion =
    !plugin.isCompatible &&
    ((plugin.kapVersion && `Requires Kap version ${plugin.kapVersion}.`) ||
      (plugin.macosVersion && `Requires macOS version ${plugin.macosVersion}`));

  const error = !plugin.isCompatible && (
    <div className={styles.invalid} title={`This plugin is not supported. ${requiredVersion}`}>
      <ErrorIcon fill="#ff6059" hoverFill="#ff6059" onClick={openConfig} />
    </div>
  );

  const warning = plugin.hasConfig && !plugin.isValid && (
    <div className={styles.invalid} title="This plugin requires configuration">
      <ErrorIcon fill="#ff6059" hoverFill="#ff6059" onClick={openConfig} />
    </div>
  );

  const onTitleClick = () => {
    if (plugin.link) {
      globalThis.rekap.shell.openExternal(plugin.link);
    }
  };

  return (
    <Item
      key={plugin.name}
      warning={error || warning}
      id={plugin.name}
      title={<PluginTitle title={plugin.prettyName} label={plugin.version} onClick={onTitleClick} />}
      subtitle={[plugin.description, requiredVersion].filter((s): s is string => Boolean(s))}
    >
      {openConfig && plugin.isCompatible && (
        <div className={styles.configIcon}>
          <EditIcon size="18px" tabIndex={tabIndex} onClick={openConfig} />
        </div>
      )}
      <Switch
        tabIndex={tabIndex}
        checked={checked}
        disabled={disabled || (!plugin.isCompatible && !plugin.isInstalled) || plugin.isSymLink}
        loading={loading}
        onTransitionEnd={onTransitionEnd}
        onClick={onClick}
      />
    </Item>
  );
};

export default Plugin;
