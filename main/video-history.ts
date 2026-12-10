import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

import {app} from 'electron';
import log from 'electron-log/main';
import Store from 'electron-store';

import type {Format, SavedVideo, SavedVideoLocation} from './common/types';
import {runJson} from './utils/helper';
import {allowMediaPath} from './utils/protocol';

// The videos saved to disk (“Save to Disk” exports), newest first. Unlike the recordings of
// ./recording-history.ts, which are temporary files deleted on quit, these are the user's own
// files: the history only remembers where they were saved and never touches them.

// What identifies a file wherever it is moved to on its volume
type FileIdentity = {
  device: number;
  inode: number;
  // An inode number is reused once its file is deleted: the creation time tells the files apart
  birthtimeMs: number;
};

type StoredVideo = Omit<SavedVideo, 'location'> & {identity?: FileIdentity};

export type NewSavedVideo = {
  filePath: string;
  format: Format;
  width: number;
  height: number;
  fps: number;
  duration: number;
  // The video it was exported from and the time of the frame to use as its picture
  source?: {filePath: string; time: number};
};

const MAX_ENTRIES = 500;
// Longer side, in pixels: the list shows them at 72 points
const THUMBNAIL_SIZE = 288;

type HistoryStore = Store<{videos: StoredVideo[]}>;

let store: HistoryStore | undefined;

// Created on first use: nothing is read from disk until the history is shown or added to
const getStore = () => {
  store ??= new Store<{videos: StoredVideo[]}>({
    name: 'video-history',
    defaults: {videos: []},
  });

  return store;
};

export const videoHistoryEvents = new EventEmitter<{changed: []}>();

const getThumbnailsDirectory = () => path.join(app.getPath('userData'), 'video-history');

const readVideos = (): StoredVideo[] => {
  const videos = getStore().get('videos', []);
  // The file can be edited by hand
  return Array.isArray(videos) ? videos.filter(video => typeof video?.filePath === 'string') : [];
};

const writeVideos = (videos: StoredVideo[]) => {
  getStore().set('videos', videos);
  videoHistoryEvents.emit('changed');
};

const removeThumbnails = (videos: StoredVideo[]) => {
  for (const {thumbnailPath} of videos) {
    // Only ever our own files
    if (thumbnailPath && path.dirname(thumbnailPath) === getThumbnailsDirectory()) {
      fs.rm(thumbnailPath, {force: true}, () => {});
    }
  }
};

const stat = async (filePath: string) => {
  try {
    return await fs.promises.stat(filePath);
  } catch {
    return undefined;
  }
};

const createThumbnail = async (id: string, source: NonNullable<NewSavedVideo['source']>) => {
  const thumbnailPath = path.join(getThumbnailsDirectory(), `${id}.jpg`);

  try {
    await fs.promises.mkdir(getThumbnailsDirectory(), {recursive: true});
    await runJson([
      'thumbnail',
      source.filePath,
      '--out',
      thumbnailPath,
      '--time',
      String(Math.max(0, source.time)),
      '--max-size',
      String(THUMBNAIL_SIZE),
    ]);
    return thumbnailPath;
  } catch {
    // The entry is listed without a picture
    return undefined;
  }
};

/**
Remembers a video that was just saved to `filePath`.
*/
export const addSavedVideo = async ({source, ...video}: NewSavedVideo): Promise<void> => {
  const stats = await stat(video.filePath);

  if (!stats) {
    return;
  }

  const id = randomUUID();
  const thumbnailPath = source && (await createThumbnail(id, source));

  const entry: StoredVideo = {
    ...video,
    id,
    fileSize: stats.size,
    savedAt: new Date().toISOString(),
    thumbnailPath,
    identity: {device: stats.dev, inode: stats.ino, birthtimeMs: stats.birthtimeMs},
  };

  // Saving over a file replaces it: its previous entry describes a file that no longer exists
  const previous = readVideos();
  const replaced = previous.filter(({filePath}) => filePath === entry.filePath);
  const videos = [entry, ...previous.filter(({filePath}) => filePath !== entry.filePath)];

  removeThumbnails([...replaced, ...videos.slice(MAX_ENTRIES)]);
  writeVideos(videos.slice(0, MAX_ENTRIES));
};

// Where the files that are no longer at their path went, by entry id
const locateMoved = async (videos: StoredVideo[]): Promise<Map<string, string>> => {
  const candidates = videos.filter(
    (video): video is StoredVideo & {identity: FileIdentity} => video.identity !== undefined,
  );
  const moved = new Map<string, string>();

  if (candidates.length === 0) {
    return moved;
  }

  try {
    const {paths} = await runJson<{paths: Array<string | null>}>([
      'locate',
      ...candidates.map(({identity}) => `${identity.device}:${identity.inode}`),
    ]);

    await Promise.all(
      candidates.map(async ({id, identity}, index) => {
        const filePath = paths[index];
        const stats = filePath ? await stat(filePath) : undefined;

        if (filePath && stats?.birthtimeMs === identity.birthtimeMs) {
          moved.set(id, filePath);
        }
      }),
    );
  } catch (error) {
    // Without the helper a moved file is listed like a deleted one
    log.warn('Could not locate the moved videos', error);
  }

  return moved;
};

const isInTrash = (filePath: string) =>
  filePath.split(path.sep).some(segment => segment === '.Trash' || segment === '.Trashes');

/**
The history with where each file is now, newest first.
*/
export const getSavedVideos = async (): Promise<SavedVideo[]> => {
  const videos = readVideos();
  const present = await Promise.all(videos.map(async ({filePath}) => (await stat(filePath))?.isFile() ?? false));
  const moved = await locateMoved(videos.filter((_, index) => !present[index]));

  return videos.map((stored, index) => {
    const movedTo = moved.get(stored.id);

    const location: SavedVideoLocation = present[index]
      ? {status: 'available'}
      : movedTo
        ? {status: 'moved', filePath: movedTo, isInTrash: isInTrash(movedTo)}
        : {status: 'missing'};

    allowMediaPath(stored.thumbnailPath);

    // Without the file identity, which is of no use to the page
    return {
      id: stored.id,
      filePath: stored.filePath,
      format: stored.format,
      width: stored.width,
      height: stored.height,
      fps: stored.fps,
      duration: stored.duration,
      fileSize: stored.fileSize,
      savedAt: stored.savedAt,
      thumbnailPath: stored.thumbnailPath,
      location,
    };
  });
};

export const getSavedVideo = async (id: string) => (await getSavedVideos()).find(video => video.id === id);

export const removeSavedVideo = (id: string) => {
  const videos = readVideos();
  removeThumbnails(videos.filter(video => video.id === id));
  writeVideos(videos.filter(video => video.id !== id));
};

export const clearSavedVideos = () => {
  removeThumbnails(readVideos());
  writeVideos([]);
};
