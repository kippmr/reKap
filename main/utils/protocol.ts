import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pathToFileURL} from 'node:url';

import {net, protocol} from 'electron';

import {getAppPath, RENDERER_HOST, RENDERER_SCHEME} from './routes';

// `rekap://app/<window>/` serves the renderer built by Vite (renderer/out), `rekap-media://local/<absolute path>`
// streams local video and image files (with Range support, so <video> can seek) to it.
export const MEDIA_SCHEME = 'rekap-media';
export const MEDIA_HOST = 'local';

// Sent with every page of the renderer. Scripts and styles only come from the app itself, media
// only through `rekap-media:`, nothing is fetched from the network and nothing is evaluated.
// (The Vite dev server sends its own, relaxed for HMR: see renderer/vite.config.ts.)
export const RENDERER_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  `img-src 'self' data: ${MEDIA_SCHEME}:`,
  `media-src ${MEDIA_SCHEME}:`,
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

// Must run before the app is ready
export const registerSchemes = () => {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: RENDERER_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        codeCache: true,
      },
    },
    {
      scheme: MEDIA_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
      },
    },
  ]);
};

// Only files main knows about (videos open in an editor, previews, finished conversions) are served
const allowedMediaPaths = new Set<string>();

export const allowMediaPath = (filePath: string | undefined) => {
  if (filePath) {
    allowedMediaPaths.add(path.resolve(filePath));
  }
};

export const getMediaUrl = (filePath: string) =>
  `${MEDIA_SCHEME}://${MEDIA_HOST}${path
    .resolve(filePath)
    .split('/')
    .map(segment => encodeURIComponent(segment))
    .join('/')}`;

const mimeTypes = new Map([
  ['.mp4', 'video/mp4'],
  ['.m4v', 'video/mp4'],
  ['.mov', 'video/quicktime'],
  ['.webm', 'video/webm'],
  ['.gif', 'image/gif'],
  ['.apng', 'image/apng'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
]);

const empty = (status: number, headers?: Record<string, string>) => new Response(null, {status, headers});

export const parseRange = (
  header: string | undefined,
  size: number,
): 'invalid' | {start: number; end: number} | undefined => {
  if (!header) {
    return undefined;
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());

  if (!match || (match[1] === '' && match[2] === '')) {
    // Multiple ranges and other units are not supported: serve the whole file
    return undefined;
  }

  let start: number;
  let end = size - 1;

  if (match[1] === '') {
    // Suffix range: the last N bytes
    start = Math.max(0, size - Number(match[2]));
  } else {
    start = Number(match[1]);

    if (match[2] !== '') {
      // A last byte before the first one is not a range at all: the header is ignored
      if (Number(match[2]) < start) {
        return undefined;
      }

      end = Math.min(Number(match[2]), size - 1);
    }
  }

  return start > end || start >= size ? 'invalid' : {start, end};
};

// `undefined` for malformed percent-encoding
const decodePathname = (pathname: string) => {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
};

const serveMedia = async (request: Request) => {
  const url = new URL(request.url);
  const pathname = decodePathname(url.pathname);

  if (pathname === undefined) {
    return empty(400);
  }

  const filePath = path.resolve(pathname);

  if (url.host !== MEDIA_HOST || !allowedMediaPaths.has(filePath)) {
    return empty(403);
  }

  let size: number;

  try {
    const stats = await fs.promises.stat(filePath);
    size = stats.size;
  } catch {
    return empty(404);
  }

  const headers: Record<string, string> = {
    'Content-Type': mimeTypes.get(path.extname(filePath).toLowerCase()) ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };

  const range = parseRange(request.headers.get('range') ?? undefined, size);

  if (range === 'invalid') {
    return empty(416, {...headers, 'Content-Range': `bytes */${size}`});
  }

  const {start, end} = range ?? {start: 0, end: size - 1};
  headers['Content-Length'] = String(end - start + 1);

  if (range) {
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }

  if (request.method === 'HEAD' || size === 0) {
    return empty(range ? 206 : 200, headers);
  }

  const stream = fs.createReadStream(filePath, {start, end});
  return new Response(Readable.toWeb(stream) as ReadableStream, {status: range ? 206 : 200, headers});
};

const serveRenderer = async (request: Request) => {
  const url = new URL(request.url);

  if (url.host !== RENDERER_HOST) {
    return empty(404);
  }

  const pathname = decodePathname(url.pathname);

  if (pathname === undefined) {
    return empty(400);
  }

  const root = getAppPath('renderer', 'out');
  let filePath = path.join(root, pathname);

  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    return empty(403);
  }

  // Every window has its own page: `<window>/index.html`
  if (url.pathname.endsWith('/') || path.extname(filePath) === '') {
    filePath = path.join(filePath, 'index.html');
  }

  try {
    // `net.fetch` on a file: URL also reads from inside app.asar
    const response = await net.fetch(pathToFileURL(filePath).href);

    if (path.extname(filePath) !== '.html') {
      return response;
    }

    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', RENDERER_CONTENT_SECURITY_POLICY);
    return new Response(response.body, {status: response.status, headers});
  } catch {
    return empty(404);
  }
};

// Must run once the app is ready
export const setupProtocol = () => {
  protocol.handle(RENDERER_SCHEME, serveRenderer);
  protocol.handle(MEDIA_SCHEME, serveMedia);
};
