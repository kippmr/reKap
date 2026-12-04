import {defaultInputDeviceId} from '../common/constants';
import {settings} from '../common/settings';
import {hasMicrophoneAccess} from '../common/system-permissions';
import {showError} from './errors';
import {runJson} from './helper';

export type AudioDevice = {
  id: string;
  name: string;
};

const listInputDevices = async () => {
  type HelperAudioDevice = {
    isDefault: boolean;
    manufacturer: string;
    transportType: string;
  } & AudioDevice;
  const {devices} = await runJson<{devices: HelperAudioDevice[]}>(['audio-devices']);
  return devices;
};

export const getAudioDevices = async (): Promise<AudioDevice[]> => {
  if (!hasMicrophoneAccess()) {
    return [];
  }

  try {
    const devices = await listInputDevices();

    return devices
      .toSorted((a, b) => {
        if (a.transportType === b.transportType) {
          return a.name.localeCompare(b.name);
        }

        if (a.transportType === 'builtin') {
          return -1;
        }

        if (b.transportType === 'builtin') {
          return 1;
        }

        return 0;
      })
      .map(({id, name}) => ({id, name}));
  } catch (error) {
    showError(error as Error);
    return [];
  }
};

export const getDefaultInputDevice = async (): Promise<AudioDevice | undefined> => {
  try {
    const device = (await listInputDevices()).find(device => device.isDefault);
    return device && {id: device.id, name: device.name};
  } catch {
    return undefined;
  }
};

export const getSelectedInputDeviceId = async () => {
  const audioInputDeviceId = settings.get('audioInputDeviceId', defaultInputDeviceId);

  if (audioInputDeviceId === defaultInputDeviceId) {
    const device = await getDefaultInputDevice();
    return device?.id;
  }

  return audioInputDeviceId;
};

export const initializeDevices = async () => {
  const audioInputDeviceId = settings.get('audioInputDeviceId');

  if (audioInputDeviceId !== defaultInputDeviceId && hasMicrophoneAccess()) {
    const devices = await getAudioDevices();

    // An empty list is a failed listing, not a missing device
    if (devices.length > 0 && devices.every(device => device.id !== audioInputDeviceId)) {
      settings.set('audioInputDeviceId', defaultInputDeviceId);
    }
  }
};
