import path from 'node:path';
import process from 'node:process';

import {app, type BrowserWindow} from 'electron';

export const isDevelopment = !app.isPackaged;

// Set by scripts/develop.mjs to the Vite dev server. Without it, the build in renderer/out
// is served through the `rekap://app/` protocol (see ./protocol.ts).
// Ignored by a packaged app: whoever launches it must not be able to point the windows (and with
// them the bridge) at pages of their own.
const rendererDevelopmentUrl = isDevelopment ? process.env.REKAP_RENDERER_URL?.replace(/\/+$/, '') : undefined;

export const RENDERER_SCHEME = 'rekap';
export const RENDERER_HOST = 'app';

export const rendererOrigin = rendererDevelopmentUrl
  ? new URL(rendererDevelopmentUrl).origin
  : `${RENDERER_SCHEME}://${RENDERER_HOST}`;

export const getRouteUrl = (routeName: string) => `${rendererDevelopmentUrl ?? rendererOrigin}/${routeName}/`;

export const isRendererUrl = (url: string | undefined) => {
  if (!url) {
    return false;
  }

  try {
    const {protocol, host, origin} = new URL(url);

    // Custom schemes report an opaque origin, so compare scheme and host for the `rekap:` case
    return rendererDevelopmentUrl
      ? origin === rendererOrigin
      : protocol === `${RENDERER_SCHEME}:` && host === RENDERER_HOST;
  } catch {
    return false;
  }
};

// `__dirname` is not usable here: it points to dist-js/ in the bundle and to the source
// directory under test, while `app.getAppPath()` is the app root (or app.asar) in both.
export const getAppPath = (...segments: string[]) => path.join(app.getAppPath(), ...segments);

export const preloadPath = () => getAppPath('dist-js', 'preload.cjs');

export const staticPath = (...segments: string[]) => getAppPath('static', ...segments);

export const loadRoute = (window: BrowserWindow, routeName: string) => {
  // Failures (dev server not running, renderer not built) are reported through `did-fail-load`
  window.loadURL(getRouteUrl(routeName)).catch(() => {});

  if (isDevelopment && process.env.REKAP_DEVTOOLS) {
    window.webContents.openDevTools({mode: 'detach'});
  }
};
