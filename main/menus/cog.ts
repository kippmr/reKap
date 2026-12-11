import {Menu} from 'electron';

import {defaultInputDeviceId} from '../common/constants';
import {settings} from '../common/settings';
import {hasMicrophoneAccess} from '../common/system-permissions';
import {plugins} from '../plugins';
import {getAudioDevices, getDefaultInputDevice} from '../utils/devices';
import {
  getAboutMenuItem,
  getExportHistoryMenuItem,
  getOpenFileMenuItem,
  getPreferencesMenuItem,
  getSendFeedbackMenuItem,
  getVideoHistoryMenuItem,
} from './common';
import {MenuItemId, type MenuOptions} from './utils';

const getCogMenuTemplate = async (): Promise<MenuOptions> => [
  getAboutMenuItem(),
  {
    type: 'separator',
  },
  getPreferencesMenuItem(),
  {
    type: 'separator',
  },
  getPluginsItem(),
  await getMicrophoneItem(),
  {
    type: 'separator',
  },
  getOpenFileMenuItem(),
  getVideoHistoryMenuItem(),
  getExportHistoryMenuItem(),
  {
    type: 'separator',
  },
  getSendFeedbackMenuItem(),
  {
    type: 'separator',
  },
  {
    role: 'quit',
    accelerator: 'Command+Q',
  },
];

const getPluginsItem = (): MenuOptions[number] => {
  const items = plugins.recordingPlugins
    .filter(plugin => plugin.isCompatible)
    .flatMap(plugin =>
      plugin.recordServicesWithStatus.map(service => ({
        label: service.title,
        type: 'checkbox' as const,
        checked: service.isEnabled,
        click: async () => service.setEnabled(!service.isEnabled),
      })),
    );

  return {
    id: MenuItemId.plugins,
    label: 'Plugins',
    submenu: items,
    visible: items.length > 0,
  };
};

const getMicrophoneItem = async (): Promise<MenuOptions[number]> => {
  const devices = await getAudioDevices();
  const isRecordAudioEnabled = settings.get('recordAudio');
  const currentDefaultDevice = await getDefaultInputDevice();

  let audioInputDeviceId = settings.get('audioInputDeviceId');
  // An empty list means the devices could not be listed (no permission, helper error): that says
  // nothing about the selected one
  if (
    audioInputDeviceId !== defaultInputDeviceId &&
    devices.length > 0 &&
    devices.every(device => device.id !== audioInputDeviceId)
  ) {
    settings.set('audioInputDeviceId', defaultInputDeviceId);
    audioInputDeviceId = defaultInputDeviceId;
  }

  return {
    id: MenuItemId.audioDevices,
    label: 'Microphone',
    submenu: [
      {
        label: 'None',
        type: 'checkbox',
        checked: !isRecordAudioEnabled,
        click() {
          settings.set('recordAudio', false);
        },
      },
      ...[
        {
          name: `System Default${currentDefaultDevice ? ` (${currentDefaultDevice.name})` : ''}`,
          id: defaultInputDeviceId,
        },
        ...devices,
      ].map(device => ({
        label: device.name,
        type: 'checkbox' as const,
        checked: isRecordAudioEnabled && audioInputDeviceId === device.id,
        click() {
          settings.set('recordAudio', true);
          settings.set('audioInputDeviceId', device.id);
        },
      })),
    ],
    visible: hasMicrophoneAccess(),
  };
};

export const getCogMenu = async () => Menu.buildFromTemplate(await getCogMenuTemplate());
