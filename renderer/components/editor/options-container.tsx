import type {Format, App} from 'common/types';
import useEditorOptions, {type EditorOptionsState} from 'hooks/editor/use-editor-options';
import useEditorWindowState from 'hooks/editor/use-editor-window-state';
import {useState, useEffect, useMemo} from 'react';
import {debounce} from 'utils/debounce';

import {createContainer} from '../../utils/create-container';
import VideoControlsContainer from './video-controls-container';
import VideoMetadataContainer from './video-metadata-container';

const isFormatMuted = (format: Format | undefined) => format !== undefined && ['gif', 'apng'].includes(format);

const useOptions = () => {
  type SharePlugin = {
    pluginName: string;
    serviceTitle: string;
    app?: App;
  };
  type EditService = EditorOptionsState['editServices'][0];
  const {fps: originalFps} = useEditorWindowState();
  const {
    state: {formats, fpsHistory, editServices},
    updateFpsUsage,
    isLoading,
  } = useEditorOptions();

  const metadata = VideoMetadataContainer.useContainer();
  const {isMuted, mute, unmute} = VideoControlsContainer.useContainer();

  const [format, setFormat] = useState<Format>();
  const [fps, setFps] = useState<number>();
  const [width, setWidth] = useState<number>();
  const [height, setHeight] = useState<number>();
  const [editPlugin, setEditPlugin] = useState<EditService>();
  const [sharePlugin, setSharePlugin] = useState<SharePlugin>();

  const [wasMuted, setWasMuted] = useState(false);

  const debouncedUpdateFpsUsage = useMemo(() => {
    if (!updateFpsUsage) {
      return undefined;
    }

    return debounce(updateFpsUsage, 1000);
  }, [updateFpsUsage]);

  // The user picked a frame rate: it is remembered for the format. The default of a format (the
  // remembered rate, at most the rate of this recording) is not, or a 30 FPS recording would
  // lower what is remembered for the next 60 FPS one.
  const updateFps = (newFps: number) => {
    setFps(newFps);
    if (format) {
      debouncedUpdateFpsUsage?.({format, fps: newFps});
    }
  };

  const updateSharePlugin = (plugin: SharePlugin) => {
    setSharePlugin(plugin);
  };

  const updateFormat = (formatName: Format) => {
    debouncedUpdateFpsUsage?.flush();

    if (metadata.hasAudio) {
      if (isFormatMuted(formatName) && !isFormatMuted(format)) {
        setWasMuted(isMuted);
        mute();
      } else if (!isFormatMuted(formatName) && isFormatMuted(format) && !wasMuted) {
        unmute();
      }
    }

    const formatOption = formats.find(f => f.format === formatName);
    const selectedSharePlugin =
      formatOption?.plugins.find(
        plugin =>
          plugin.pluginName === sharePlugin?.pluginName &&
          plugin.title === sharePlugin?.serviceTitle &&
          (plugin.apps?.some(app => app.url === sharePlugin?.app?.url) ?? true),
      ) ?? formatOption?.plugins.find(plugin => plugin.pluginName !== '_openWith');

    setFormat(formatName);
    setSharePlugin(
      selectedSharePlugin && {
        pluginName: selectedSharePlugin.pluginName,
        serviceTitle: selectedSharePlugin.title,
        app: selectedSharePlugin.apps ? sharePlugin?.app : undefined,
      },
    );
    setFps(Math.min(originalFps, fpsHistory[formatName]));
  };

  useEffect(() => {
    if (isLoading) {
      return;
    }

    const firstFormat = formats[0];

    if (!firstFormat) {
      return;
    }

    const formatName = firstFormat.format;

    setFormat(formatName);

    const firstPlugin = firstFormat.plugins.find(plugin => plugin.pluginName !== '_openWith');

    setSharePlugin(
      firstPlugin && {
        pluginName: firstPlugin.pluginName,
        serviceTitle: firstPlugin.title,
      },
    );

    setFps(Math.min(originalFps, fpsHistory[formatName]));
  }, [isLoading]);

  useEffect(() => {
    setWidth(metadata.width);
    setHeight(metadata.height);
  }, [metadata.width, metadata.height]);

  useEffect(() => {
    if (!editPlugin) {
      return;
    }

    const newPlugin = editServices.find(
      service => service.pluginName === editPlugin.pluginName && service.title === editPlugin.title,
    );
    setEditPlugin(newPlugin);
  }, [editServices]);

  const setDimensions = (dimensions: {width: number; height: number}) => {
    setWidth(dimensions.width);
    setHeight(dimensions.height);
  };

  return {
    width,
    height,
    format,
    fps,
    originalFps,
    editPlugin,
    formats,
    editServices,
    sharePlugin,
    updateSharePlugin,
    updateFps,
    updateFormat,
    setEditPlugin,
    setDimensions,
  };
};

const OptionsContainer = createContainer(useOptions);

export default OptionsContainer;
