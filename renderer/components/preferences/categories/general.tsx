import type {ShortcutName} from 'common/bridge';
import React from 'react';

import {connect, PreferencesContainer} from '../../../containers';
import type {PreferencesState} from '../../../containers/preferences';
import Item from '../item';
import Button from '../item/button';
import Select from '../item/select';
import Switch from '../item/switch';
import ShortcutInput from '../shortcut-input';
import Category from './category';

type GeneralProps = Pick<
  PreferencesState,
  | 'showCursor'
  | 'highlightClicks'
  | 'record60fps'
  | 'recordAudio'
  | 'enableShortcuts'
  | 'audioInputDeviceId'
  | 'openOnStartup'
  | 'loopExports'
  | 'category'
  | 'lossyCompression'
  | 'shortcuts'
  | 'shortcutMap'
> &
  Required<Pick<PreferencesState, 'audioDevices' | 'kapturesDir'>> &
  Pick<
    PreferencesContainer,
    | 'toggleSetting'
    | 'toggleRecordAudio'
    | 'setAudioInputDeviceId'
    | 'pickKapturesDir'
    | 'setOpenOnStartup'
    | 'updateShortcut'
    | 'toggleShortcuts'
  >;

class General extends React.Component<GeneralProps> {
  static defaultProps = {
    audioDevices: [],
    kapturesDir: '',
    category: 'general',
  };
  openKapturesDir = () => {
    globalThis.kap.shell.openKapturesDir();
  };

  override render() {
    const {
      kapturesDir,
      openOnStartup,
      showCursor,
      highlightClicks,
      record60fps,
      enableShortcuts,
      loopExports,
      toggleSetting,
      toggleRecordAudio,
      audioInputDeviceId,
      setAudioInputDeviceId,
      audioDevices,
      recordAudio,
      pickKapturesDir,
      setOpenOnStartup,
      updateShortcut,
      toggleShortcuts,
      category,
      lossyCompression,
      shortcuts,
      shortcutMap,
    } = this.props;

    const devices = audioDevices.map(device => ({
      label: device.name,
      value: device.id,
    }));

    const kapturesDirPath = kapturesDir.replace(/^\/Users\/[^/]+(?=\/|$)/, '~');
    const tabIndex = category === 'general' ? 0 : -1;
    const fpsOptions = [
      {label: '30 FPS', value: false},
      {label: '60 FPS', value: true},
    ];

    return (
      <Category>
        {
          <Item key="showCursor" parentItem title="Show cursor" subtitle="Display the mouse cursor in your Kaptures">
            <Switch
              tabIndex={tabIndex}
              checked={showCursor}
              onClick={() => {
                if (showCursor) {
                  toggleSetting('highlightClicks', false);
                }

                toggleSetting('showCursor');
              }}
            />
          </Item>
        }
        {
          <Item key="highlightClicks" subtitle="Highlight clicks">
            <Switch
              tabIndex={tabIndex}
              checked={highlightClicks}
              disabled={!showCursor}
              onClick={() => toggleSetting('highlightClicks')}
            />
          </Item>
        }
        <Item
          key="enableShortcuts"
          parentItem
          title="Keyboard shortcuts"
          subtitle="Toggle and customise keyboard shortcuts"
          help="You can paste any valid Electron accelerator string like Command+Shift+5"
        >
          <Switch tabIndex={tabIndex} checked={enableShortcuts} onClick={toggleShortcuts} />
        </Item>
        {enableShortcuts &&
          shortcutMap &&
          (Object.entries(shortcutMap) as Array<[ShortcutName, string]>).map(([key, title]) => (
            <Item key={key} subtitle={title}>
              <ShortcutInput
                shortcut={shortcuts?.[key]}
                tabIndex={tabIndex}
                onChange={shortcut => updateShortcut(key, shortcut)}
              />
            </Item>
          ))}
        <Item key="loopExports" title="Loop exports" subtitle="Infinitely loop exports when supported">
          <Switch tabIndex={tabIndex} checked={loopExports} onClick={() => toggleSetting('loopExports')} />
        </Item>
        <Item key="recordAudio" parentItem title="Audio recording" subtitle="Record audio from input device">
          <Switch tabIndex={tabIndex} checked={recordAudio} onClick={toggleRecordAudio} />
        </Item>
        {recordAudio && (
          <Item key="audioInputDeviceId" subtitle="Select input device">
            <Select
              tabIndex={tabIndex}
              options={devices}
              selected={audioInputDeviceId}
              placeholder="Select Device"
              noOptionsMessage="No input devices"
              onSelect={setAudioInputDeviceId}
            />
          </Item>
        )}
        <Item key="record60fps" title="Capture frame rate" subtitle="Increased FPS impacts performance and file size">
          <Select
            tabIndex={tabIndex}
            options={fpsOptions}
            selected={record60fps}
            onSelect={value => toggleSetting('record60fps', value)}
          />
        </Item>
        <Item key="openOnStartup" title="Start automatically" subtitle="Launch Kap on system startup">
          <Switch tabIndex={tabIndex} checked={openOnStartup} onClick={setOpenOnStartup} />
        </Item>
        <Item
          key="pickKapturesDir"
          title="Save to…"
          subtitle={kapturesDirPath}
          tooltip={kapturesDir}
          onSubtitleClick={this.openKapturesDir}
        >
          <Button tabIndex={tabIndex} title="Choose" onClick={pickKapturesDir} />
        </Item>
        <Item
          key="lossyCompression"
          parentItem
          title="Lossy GIF compression"
          subtitle="Smaller file size for a minor quality degradation."
        >
          <Switch tabIndex={tabIndex} checked={lossyCompression} onClick={() => toggleSetting('lossyCompression')} />
        </Item>
      </Category>
    );
  }
}

export default connect(
  [PreferencesContainer],
  ({
    showCursor,
    highlightClicks,
    record60fps,
    recordAudio,
    enableShortcuts,
    audioInputDeviceId,
    audioDevices,
    kapturesDir,
    openOnStartup,
    loopExports,
    category,
    lossyCompression,
    shortcuts,
    shortcutMap,
  }: PreferencesState) => ({
    showCursor,
    highlightClicks,
    record60fps,
    recordAudio,
    enableShortcuts,
    audioInputDeviceId,
    audioDevices,
    kapturesDir,
    openOnStartup,
    loopExports,
    category,
    lossyCompression,
    shortcuts,
    shortcutMap,
  }),
  ({
    toggleSetting,
    toggleRecordAudio,
    setAudioInputDeviceId,
    pickKapturesDir,
    setOpenOnStartup,
    updateShortcut,
    toggleShortcuts,
  }: PreferencesContainer) => ({
    toggleSetting,
    toggleRecordAudio,
    setAudioInputDeviceId,
    pickKapturesDir,
    setOpenOnStartup,
    updateShortcut,
    toggleShortcuts,
  }),
)(General);
