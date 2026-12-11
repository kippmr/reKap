import type {PluginInfo} from 'common/bridge';
import type {TransitionEventHandler} from 'react';

import {PreferencesContainer, useSelector, useStore} from '../../containers';
import {pluginsTabs} from '../../containers/preferences';
import {EmptyState, Form, IconButton, LinkButton, Row, Section, SegmentedControl, Switch, Symbol} from '../native';

import styles from './plugins.module.css';

type PluginRowProps = {
  plugin: PluginInfo;
  checked: boolean;
  disabled: boolean;
  loading: boolean;
  onToggle: () => void;
  onTransitionEnd?: TransitionEventHandler<HTMLSpanElement>;
  openConfig?: () => void;
};

const PluginRow = ({plugin, checked, disabled, loading, onToggle, onTransitionEnd, openConfig}: PluginRowProps) => {
  const requirement = plugin.isCompatible
    ? undefined
    : (plugin.kapVersion && `Requires Kap version ${plugin.kapVersion}`) ||
      (plugin.macosVersion && `Requires macOS version ${plugin.macosVersion}`) ||
      'This plugin is not supported';

  const needsConfiguration = Boolean(plugin.hasConfig && !plugin.isValid);
  const {link} = plugin;

  return (
    <Row
      name={plugin.name}
      label={
        <span className={styles.title}>
          {link ? (
            <LinkButton onClick={() => globalThis.rekap.shell.openExternal(link)}>{plugin.prettyName}</LinkButton>
          ) : (
            plugin.prettyName
          )}
          {plugin.version && <span className={styles.version}>{plugin.version}</span>}
        </span>
      }
      description={plugin.description}
      error={requirement}
    >
      {!plugin.isCompatible && (
        <span className={styles.unsupported} title={requirement}>
          <Symbol name="warning" />
        </span>
      )}
      {openConfig && plugin.isCompatible && (
        <IconButton
          symbol={needsConfiguration ? 'warning' : 'sliders'}
          tone={needsConfiguration ? 'warning' : 'neutral'}
          label={needsConfiguration ? 'This plugin requires configuration' : 'Configure'}
          onClick={openConfig}
        />
      )}
      <Switch
        label={plugin.prettyName}
        checked={checked}
        disabled={disabled || (!plugin.isCompatible && !plugin.isInstalled) || Boolean(plugin.isSymLink)}
        loading={loading}
        onChange={onToggle}
        onTransitionEnd={onTransitionEnd}
      />
    </Row>
  );
};

const byCompatibilityAndName = (a: PluginInfo, b: PluginInfo) =>
  a.isCompatible === b.isCompatible
    ? a.prettyName.localeCompare(b.prettyName)
    : Number(b.isCompatible) - Number(a.isCompatible);

const Plugins = () => {
  const preferences = useStore(PreferencesContainer);
  const {
    pluginsInstalled = [],
    pluginsFromNpm,
    pluginBeingInstalled,
    pluginBeingUninstalled,
    onTransitionEnd,
    tab,
    npmError,
  } = useSelector(preferences, state => ({
    pluginsInstalled: state.pluginsInstalled,
    pluginsFromNpm: state.pluginsFromNpm,
    pluginBeingInstalled: state.pluginBeingInstalled,
    pluginBeingUninstalled: state.pluginBeingUninstalled,
    onTransitionEnd: state.onTransitionEnd,
    tab: state.tab,
    npmError: state.npmError,
  }));

  const isDiscover = tab === 'discover';
  const plugins = isDiscover
    ? [...pluginsInstalled, ...(pluginsFromNpm ?? [])].toSorted(byCompatibilityAndName)
    : pluginsInstalled;

  // The plugin whose switch shows progress, and whether the others have to wait for it
  const current = isDiscover ? pluginBeingInstalled || pluginBeingUninstalled : pluginBeingUninstalled;
  const isBusy = Boolean(isDiscover ? pluginBeingInstalled || pluginBeingUninstalled : pluginBeingInstalled);

  const content =
    isDiscover && npmError ? (
      <EmptyState
        symbol="warning"
        title="Could Not Load the Plugins"
        message="Something went wrong while looking for plugins."
        action={{label: 'Try Again', onClick: preferences.fetchFromNpm}}
      />
    ) : plugins.length === 0 ? (
      isDiscover ? (
        <EmptyState symbol="package" title="Looking for Plugins…" />
      ) : (
        <EmptyState
          symbol="package"
          title="No Plugins Yet"
          message="Customize reKap to your liking with plugins."
          action={{
            label: 'Browse Plugins',
            onClick() {
              preferences.selectTab('discover');
            },
          }}
        />
      )
    ) : (
      <Section footer={<LinkButton onClick={preferences.openPluginsFolder}>Open the plugins folder</LinkButton>}>
        {plugins.map(plugin => (
          <PluginRow
            key={plugin.name}
            plugin={plugin}
            disabled={isBusy}
            loading={current === plugin.name}
            checked={plugin.isInstalled ? current !== plugin.name : current === plugin.name}
            openConfig={plugin.hasConfig ? () => preferences.openPluginsConfig(plugin.name) : undefined}
            onToggle={() => {
              preferences.togglePlugin(plugin);
            }}
            onTransitionEnd={onTransitionEnd}
          />
        ))}
      </Section>
    );

  return (
    <Form>
      <div className={styles.tabs}>
        <SegmentedControl label="Plugins" segments={pluginsTabs} value={tab} onChange={preferences.selectTab} />
      </div>
      {content}
    </Form>
  );
};

export default Plugins;
