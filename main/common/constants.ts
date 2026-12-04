import {Format} from './types';

// reKap 1.0.0 continues from Kap 3.6.0. Plugins declare the Kap versions they support (`kap.version`
// or `kapVersion` in their package.json), so those ranges are checked against this version and not
// against the version of reKap. Raise it only when the plugin API gains something a plugin can require.
export const KAP_PLUGIN_API_VERSION = '3.6.0';

export const REPO_URL = 'https://github.com/kippmr/reKap';

export const supportedVideoExtensions = ['mp4', 'mov', 'm4v'];

const formatExtensions = new Map([
  ['av1', 'mp4'],
  ['hevc', 'mp4'],
]);

export const formats = [Format.mp4, Format.hevc, Format.av1, Format.gif, Format.apng, Format.webm];

export const getFormatExtension = (format: Format) => formatExtensions.get(format) ?? format;

export const defaultInputDeviceId = 'SYSTEM_DEFAULT';
