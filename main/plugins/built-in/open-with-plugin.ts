import {EventEmitter} from 'node:events';

import log from 'electron-log/main';

import {getFormatExtension} from '../../common/constants';
import {Format, type App} from '../../common/types';
import {runJson} from '../../utils/helper';
import type {ShareServiceContext} from '../service-context';

const action = async (context: ShareServiceContext & {appUrl: string}) => {
  const filePath = await context.filePath();
  await runJson(['open-with', filePath, '--app', context.appUrl]);
};

const openWithFormats = [Format.mp4, Format.gif, Format.apng, Format.webm, Format.av1, Format.hevc];

// Format -> applications that can open it. Filled in the background by `loadOpenWithApps()`.
export const apps = new Map<Format, App[]>();

// Emits `updated` when `apps` has been (re)loaded
export const openWithEvents = new EventEmitter<{updated: []}>();

const getAppsForExtension = async (extension: string): Promise<App[]> => {
  type HelperApp = {
    bundleId?: string;
    isDefault: boolean;
    name: string;
    path: string;
    url: string;
    icon?: string;
  };
  const result = await runJson<{apps: HelperApp[]}>(['open-with', '--extension', extension, '--icon-size', '32']);

  return result.apps
    .filter(app => !['reKap', 'reKap Beta'].includes(app.name))
    .map(({url, isDefault, name, icon}) => ({
      url,
      isDefault,
      name,
      icon: icon ? `data:image/png;base64,${icon}` : '',
    }))
    .toSorted((a, b) =>
      a.isDefault === b.isDefault
        ? Number(b.name === 'Gifski') - Number(a.name === 'Gifski')
        : Number(b.isDefault) - Number(a.isDefault),
    );
};

export const loadOpenWithApps = async () => {
  // Several formats share an extension (mp4, hevc and av1 are all `.mp4`): ask once per extension
  const extensions = [...new Set(openWithFormats.map(format => getFormatExtension(format)))];

  const results = new Map(
    await Promise.all(
      extensions.map(async extension => {
        try {
          return [extension, await getAppsForExtension(extension)] as const;
        } catch (error) {
          log.warn(`Could not list the applications that open .${extension}`, error);
          return [extension, [] as App[]] as const;
        }
      }),
    ),
  );

  apps.clear();

  for (const format of openWithFormats) {
    const formatApps = results.get(getFormatExtension(format)) ?? [];

    if (formatApps.length > 0) {
      apps.set(format, formatApps);
    }
  }

  openWithEvents.emit('updated');
};

// The service is listed for a format only once an application is known for it (see remote-states/editor-options.ts)
export const shareServices = [
  {
    title: 'Open With',
    formats: openWithFormats,
    action,
  },
] as any[];
