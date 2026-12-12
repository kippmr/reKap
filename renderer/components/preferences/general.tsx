import type {ShortcutName} from 'common/bridge';

import {PreferencesContainer, useSelector, useStore} from '../../containers';
import {abbreviateHome} from '../../utils/paths';
import {Form, LinkButton, PopUpButton, PushButton, Row, Section, Switch} from '../native';
import ShortcutInput from './shortcut-input';

const frameRates = [
  {label: '30 FPS', value: false},
  {label: '60 FPS', value: true},
] as const;

const openRekapturesDir = () => {
  // Rejects when the folder is gone
  globalThis.rekap.shell.openRekapturesDir().catch((error: unknown) => {
    globalThis.rekap.errors.show(error);
  });
};

const General = () => {
  const preferences = useStore(PreferencesContainer);
  const {
    showCursor = false,
    highlightClicks = false,
    record60fps = false,
    recordAudio = false,
    enableShortcuts = false,
    allowAgents = false,
    loopExports = false,
    lossyCompression = false,
    openOnStartup = false,
    audioInputDeviceId,
    audioDevices,
    rekapturesDir = '',
    shortcuts,
    shortcutMap,
  } = useSelector(preferences, state => ({
    showCursor: state.showCursor,
    highlightClicks: state.highlightClicks,
    record60fps: state.record60fps,
    recordAudio: state.recordAudio,
    enableShortcuts: state.enableShortcuts,
    allowAgents: state.allowAgents,
    loopExports: state.loopExports,
    lossyCompression: state.lossyCompression,
    openOnStartup: state.openOnStartup,
    audioInputDeviceId: state.audioInputDeviceId,
    audioDevices: state.audioDevices,
    rekapturesDir: state.rekapturesDir,
    shortcuts: state.shortcuts,
    shortcutMap: state.shortcutMap,
  }));

  const devices = (audioDevices ?? []).map(device => ({label: device.name, value: device.id}));

  return (
    <Form>
      <Section title="Recording">
        <Row label="Show cursor" description="Display the mouse cursor in your reKaptures">
          <Switch
            checked={showCursor}
            onChange={() => {
              if (showCursor) {
                preferences.toggleSetting('highlightClicks', false);
              }

              preferences.toggleSetting('showCursor');
            }}
          />
        </Row>
        <Row indented label="Highlight clicks" disabled={!showCursor}>
          <Switch
            checked={highlightClicks}
            disabled={!showCursor}
            onChange={() => {
              preferences.toggleSetting('highlightClicks');
            }}
          />
        </Row>
        <Row label="Capture frame rate" description="A higher frame rate impacts performance and file size">
          <PopUpButton
            label="Capture frame rate"
            options={frameRates}
            value={record60fps}
            onChange={value => {
              preferences.toggleSetting('record60fps', value);
            }}
          />
        </Row>
        <Row label="Audio recording" description="Record audio from an input device">
          <Switch checked={recordAudio} onChange={preferences.toggleRecordAudio} />
        </Row>
        {recordAudio && (
          <Row indented label="Input device">
            <PopUpButton
              label="Input device"
              options={devices}
              value={audioInputDeviceId}
              placeholder="Select Device"
              emptyLabel="No input devices"
              onChange={preferences.setAudioInputDeviceId}
            />
          </Row>
        )}
      </Section>

      <Section
        title="Shortcuts"
        footer={
          enableShortcuts ? 'Click a shortcut and press the new keys, or paste one like Command+Shift+5.' : undefined
        }
      >
        <Row label="Keyboard shortcuts" description="Control reKap from anywhere">
          <Switch checked={enableShortcuts} onChange={preferences.toggleShortcuts} />
        </Row>
        {enableShortcuts &&
          shortcutMap &&
          (Object.entries(shortcutMap) as Array<[ShortcutName, string]>).map(([name, title]) => (
            <Row key={name} indented label={title}>
              <ShortcutInput
                tabIndex={0}
                shortcut={shortcuts?.[name]}
                onChange={shortcut => preferences.updateShortcut(name, shortcut)}
              />
            </Row>
          ))}
      </Section>

      <Section title="Exports">
        <Row
          label="Save to"
          description={
            <LinkButton title={`Open ${rekapturesDir}`} onClick={openRekapturesDir}>
              {abbreviateHome(rekapturesDir)}
            </LinkButton>
          }
        >
          <PushButton onClick={preferences.pickRekapturesDir}>Choose…</PushButton>
        </Row>
        <Row label="Loop exports" description="Infinitely loop exports when supported">
          <Switch
            checked={loopExports}
            onChange={() => {
              preferences.toggleSetting('loopExports');
            }}
          />
        </Row>
        <Row label="Lossy GIF compression" description="Smaller file size for a minor quality degradation">
          <Switch
            checked={lossyCompression}
            onChange={() => {
              preferences.toggleSetting('lossyCompression');
            }}
          />
        </Row>
      </Section>

      <Section title="Agents">
        <Row
          label="Let agents record"
          description="Coding agents can record the screen with the rekap command and its MCP server"
        >
          <Switch
            checked={allowAgents}
            onChange={() => {
              preferences.toggleSetting('allowAgents');
            }}
          />
        </Row>
      </Section>

      <Section title="Startup">
        <Row label="Start automatically" description="Launch reKap when you log in">
          <Switch checked={openOnStartup} onChange={preferences.setOpenOnStartup} />
        </Row>
      </Section>
    </Form>
  );
};

export default General;
