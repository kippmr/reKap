import {clsx} from 'clsx';
import useConversionIdContext from 'hooks/editor/use-conversion-id';
import useEditorOptions from 'hooks/editor/use-editor-options';
import useEditorWindowState from 'hooks/editor/use-editor-window-state';
import useSharePlugins from 'hooks/editor/use-share-plugins';

import {GearIcon} from '../../../vectors';
import OptionsContainer from '../options-container';
import VideoControlsContainer from '../video-controls-container';
import VideoTimeContainer from '../video-time-container';
import Select from './select';

import styles from './right.module.css';

const FormatSelect = () => {
  const {formats, format, updateFormat} = OptionsContainer.useContainer();
  const options = formats.map(format => ({label: format.prettyFormat, value: format.format}));

  return (
    <Select
      options={options}
      value={format}
      onChange={newFormat => {
        if (newFormat) {
          updateFormat(newFormat);
        }
      }}
    />
  );
};

const PluginsSelect = () => {
  const {menuOptions, label, onChange} = useSharePlugins();
  return (
    <Select
      options={menuOptions}
      customLabel={label}
      onChange={plugin => {
        if (plugin) {
          onChange(plugin);
        }
      }}
    />
  );
};

const EditPluginsControl = () => {
  const {editServices, editPlugin, setEditPlugin} = OptionsContainer.useContainer();

  if (editServices?.length === 0) {
    return null;
  }

  if (!editPlugin) {
    return (
      <button
        type="button"
        className={clsx(styles.button, styles.addEditPlugin)}
        onClick={() => {
          setEditPlugin(editServices[0]);
        }}
      >
        +
      </button>
    );
  }

  const openEditPluginConfig = () => {
    globalThis.rekap.editor.openEditConfig({
      pluginName: editPlugin.pluginName,
      serviceTitle: editPlugin.title,
    });
  };

  const options = editServices.map(service => ({label: service.title, value: service}));

  return (
    <>
      {editPlugin.hasConfig && (
        <button type="button" className={clsx(styles.button, styles.addEditPlugin)} onClick={openEditPluginConfig}>
          <GearIcon fill="#fff" hoverFill="#fff" size="12px" />
        </button>
      )}
      <div className={styles.editPlugin}>
        <Select clearable options={options} value={editPlugin} onChange={setEditPlugin} />
      </div>
    </>
  );
};

const ConvertButton = () => {
  const {startConversion} = useConversionIdContext();
  const options = OptionsContainer.useContainer();
  const {filePath} = useEditorWindowState();
  const {startTime, endTime} = VideoTimeContainer.useContainer();
  const {isMuted} = VideoControlsContainer.useContainer();
  const {updatePluginUsage} = useEditorOptions();

  const onClick = () => {
    const {width, height, fps, format, sharePlugin} = options;

    // The options are filled in once the video and the export formats have loaded
    if (!width || !height || !fps || !format || !sharePlugin) {
      return;
    }

    const shouldCrop = true;
    startConversion({
      filePath,
      conversionOptions: {
        width,
        height,
        startTime,
        endTime,
        fps,
        shouldMute: isMuted,
        shouldCrop,
        editService: options.editPlugin
          ? {
              pluginName: options.editPlugin.pluginName,
              serviceTitle: options.editPlugin.title,
            }
          : undefined,
      },
      format,
      plugins: {
        share: sharePlugin,
      },
    });

    updatePluginUsage({
      format,
      plugin: sharePlugin.pluginName,
    });
  };

  return (
    <button type="button" className={clsx(styles.button, styles.startExport)} onClick={onClick}>
      Convert
    </button>
  );
};

const RightOptions = () => (
  <div className={styles.container}>
    <EditPluginsControl />
    <div className={styles.format}>
      <FormatSelect />
    </div>
    <div className={styles.plugin}>
      <PluginsSelect />
    </div>
    <ConvertButton />
  </div>
);

export default RightOptions;
