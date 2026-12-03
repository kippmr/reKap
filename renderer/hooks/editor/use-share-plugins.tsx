import OptionsContainer from 'components/editor/options-container';
import type {Option, Separator} from 'components/editor/options/select';
import {useMemo} from 'react';

type SharePlugin = NonNullable<ReturnType<typeof OptionsContainer.useContainer>['sharePlugin']>;

const useSharePlugins = () => {
  type MenuOption = Option<SharePlugin> | Separator;
  const {formats, format, sharePlugin, updateSharePlugin} = OptionsContainer.useContainer();

  const menuOptions = useMemo((): MenuOption[] => {
    const selectedFormat = formats.find(f => f.format === format);

    // "Open With" (the plugin that lists apps) and the plugins prefixed with `_` ship with reKap
    const isOnlyBuiltIn =
      selectedFormat?.plugins?.every(
        plugin => (plugin.apps && plugin.apps.length > 0) || plugin.pluginName.startsWith('_'),
      ) ?? true;

    const options = selectedFormat?.plugins?.map((plugin): MenuOption => {
      if (plugin.apps && plugin.apps.length > 0) {
        const subMenu = plugin.apps.map((app): Option<SharePlugin> => ({
          label: app.isDefault ? `${app.name} (default)` : app.name,
          type: 'radio',
          checked: sharePlugin?.app?.url === app.url,
          value: {
            pluginName: plugin.pluginName,
            serviceTitle: plugin.title,
            app,
          },
          icon: app.icon,
        }));

        if (plugin.apps[0].isDefault) {
          subMenu.splice(1, 0, {type: 'separator'} as any);
        }

        return {
          subMenu,
          value: {
            pluginName: plugin.pluginName,
            serviceTitle: plugin.title,
            app: plugin.apps[0],
          },
          checked: sharePlugin?.pluginName === plugin.pluginName,
          label: 'Open With…',
        };
      }

      return {
        value: {
          pluginName: plugin.pluginName,
          serviceTitle: plugin.title,
        },
        checked: sharePlugin?.pluginName === plugin.pluginName,
        label: plugin.title,
      };
    });

    if (isOnlyBuiltIn) {
      options?.push(
        {
          separator: true,
        } as any,
        {
          label: 'Get Plugins…',
          checked: false,
          click() {
            globalThis.rekap.preferences.open({category: 'plugins', tab: 'discover'});
          },
        } as any,
      );
    }

    return options ?? [];
  }, [formats, format, sharePlugin]);

  const label = sharePlugin?.app ? sharePlugin.app.name : sharePlugin?.serviceTitle;

  return {menuOptions, label, onChange: updateSharePlugin};
};

export default useSharePlugins;
