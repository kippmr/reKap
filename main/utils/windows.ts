import process from 'node:process';

import {Menu, nativeImage} from 'electron';
import Store from 'electron-store';

import {windowManager} from '../windows/manager';
import {runJson} from './helper';

// Another application's window, as reported by `rekap-helper windows`.
// Bounds are global points with a top-left origin, like Electron's `screen` module uses.
export type MacWindow = {
  windowId: number;
  pid: number;
  ownerName: string;
  bundleId?: string;
  title: string;
  bounds: {x: number; y: number; width: number; height: number};
  // Base64 PNG of the owning application's icon
  icon?: string;
};

const APP_BLACKLIST = new Set(['reKap', 'reKap Beta']);

type AppUsage = {
  count: number;
  lastUsed: number;
};

const store = new Store<{
  // Keyed by bundle identifier (or application name when there is none)
  appUsage: Record<string, AppUsage | undefined>;
}>({
  name: 'usage-history',
  // Bundle identifiers contain dots
  accessPropertiesByDotNotation: false,
  defaults: {
    appUsage: {},
  },
});

// The helper reports an empty bundle identifier for applications without one
const getUsageKey = (window: MacWindow) => window.bundleId || window.ownerName;

const getWindowList = async () => {
  // 32 px icons: 16 pt at 2x
  const {windows} = await runJson<{windows: MacWindow[]}>(['windows', '--icon-size', '32']);
  const usageHistory = store.get('appUsage');
  const seenApps = new Set<number>();
  let maxLastUsed = 0;

  return windows
    .filter(window => {
      // One entry per application: its frontmost window (the list is ordered front to back)
      if (window.pid === process.pid || APP_BLACKLIST.has(window.ownerName) || seenApps.has(window.pid)) {
        return false;
      }

      seenApps.add(window.pid);
      return true;
    })
    .map(window => {
      const usage = {count: 0, lastUsed: 0, ...usageHistory[getUsageKey(window)]};
      maxLastUsed = Math.max(maxLastUsed, usage.lastUsed);
      return {window, count: usage.count, lastUsed: usage.lastUsed};
    })
    .toSorted((a, b) => {
      if (a.lastUsed === maxLastUsed) {
        return -1;
      }

      if (b.lastUsed === maxLastUsed) {
        return 1;
      }

      return b.count - a.count;
    })
    .map(({window}) => window);
};

export const buildWindowsMenu = async (selected?: string) => {
  const windows = await getWindowList();

  return Menu.buildFromTemplate(
    windows.map(window => ({
      label: window.ownerName,
      icon: window.icon
        ? nativeImage.createFromBuffer(Buffer.from(window.icon, 'base64'), {scaleFactor: 2})
        : undefined,
      type: 'checkbox' as const,
      checked: window.ownerName === selected,
      click() {
        activateApp(window);
      },
    })),
  );
};

const updateAppUsageHistory = (window: MacWindow) => {
  const usageHistory = store.get('appUsage');
  const key = getUsageKey(window);

  store.set('appUsage', {
    ...usageHistory,
    [key]: {
      count: (usageHistory[key]?.count ?? 0) + 1,
      lastUsed: Date.now(),
    },
  });
};

export const activateWindow = async (window: MacWindow) => {
  await runJson(['activate', '--window', String(window.windowId)]);
};

export const activateApp = (window: MacWindow) => {
  updateAppUsageHistory(window);
  windowManager.cropper?.selectApp(window);
};
