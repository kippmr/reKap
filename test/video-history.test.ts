import fs from 'node:fs';
import path from 'node:path';

import {beforeEach, expect, test} from 'vitest';

import {Format} from '../main/common/types';
import {temporaryDirectory} from '../main/utils/temp';
import {
  addSavedVideo,
  clearSavedVideos,
  getSavedVideos,
  removeSavedVideo,
  videoHistoryEvents,
} from '../main/video-history';

const input = path.resolve(import.meta.dirname, 'fixtures', 'input.mp4');

let directory: string;

// What “Save to Disk” leaves behind: a copy of the export at the place the user chose
const save = async (fileName: string) => {
  const filePath = path.join(directory, fileName);
  fs.copyFileSync(input, filePath);

  await addSavedVideo({
    filePath,
    format: Format.mp4,
    width: 640,
    height: 480,
    fps: 30,
    duration: 4,
    source: {filePath: input, time: 0},
  });

  return filePath;
};

beforeEach(() => {
  clearSavedVideos();
  directory = temporaryDirectory();
});

test('a saved video is listed with its metadata and a thumbnail of its own', async () => {
  const filePath = await save('demo.mp4');
  const [video, ...others] = await getSavedVideos();

  expect(others).toEqual([]);
  expect(video).toMatchObject({
    filePath,
    format: Format.mp4,
    width: 640,
    height: 480,
    fps: 30,
    duration: 4,
    fileSize: fs.statSync(input).size,
    location: {status: 'available'},
  });
  expect(Number.isNaN(Date.parse(video.savedAt))).toBe(false);
  expect(fs.existsSync(video.thumbnailPath!)).toBe(true);
  // What identifies the file stays in main
  expect(video).not.toHaveProperty('identity');
});

test('the newest video comes first', async () => {
  await save('first.mp4');
  const second = await save('second.mp4');

  expect((await getSavedVideos()).map(video => video.filePath)[0]).toBe(second);
});

test('a video that was moved is found where it is now', async () => {
  const filePath = await save('demo.mp4');
  const movedPath = path.join(directory, 'elsewhere', 'renamed.mp4');
  fs.mkdirSync(path.dirname(movedPath));
  fs.renameSync(filePath, movedPath);

  const [video] = await getSavedVideos();

  expect(video.filePath).toBe(filePath);
  expect(video.location).toEqual({status: 'moved', filePath: movedPath, isInTrash: false});
});

test('a video that was moved to the Trash is told apart', async () => {
  const filePath = await save('demo.mp4');
  const trashedPath = path.join(directory, '.Trash', 'demo.mp4');
  fs.mkdirSync(path.dirname(trashedPath));
  fs.renameSync(filePath, trashedPath);

  const [video] = await getSavedVideos();

  expect(video.location).toEqual({status: 'moved', filePath: trashedPath, isInTrash: true});
});

test('a video that was deleted is missing', async () => {
  const filePath = await save('demo.mp4');
  fs.rmSync(filePath);

  const [video] = await getSavedVideos();

  expect(video.location).toEqual({status: 'missing'});
});

test('another file at the place of a deleted one is not mistaken for a move', async () => {
  const filePath = await save('demo.mp4');
  fs.rmSync(filePath);
  // Likely to get the inode that was just freed
  fs.copyFileSync(input, path.join(directory, 'unrelated.mp4'));

  const [video] = await getSavedVideos();

  expect(video.location).toEqual({status: 'missing'});
});

test('saving over a file replaces its entry', async () => {
  await save('demo.mp4');
  const [first] = await getSavedVideos();
  await save('demo.mp4');
  const videos = await getSavedVideos();

  expect(videos).toHaveLength(1);
  expect(videos[0].id).not.toBe(first.id);
  await expect.poll(() => fs.existsSync(first.thumbnailPath!)).toBe(false);
});

test('removing an entry leaves the file alone and deletes the thumbnail', async () => {
  const filePath = await save('demo.mp4');
  const [video] = await getSavedVideos();
  let changes = 0;
  const onChanged = () => {
    changes++;
  };

  videoHistoryEvents.on('changed', onChanged);
  removeSavedVideo(video.id);
  videoHistoryEvents.off('changed', onChanged);

  expect(await getSavedVideos()).toEqual([]);
  expect(changes).toBe(1);
  expect(fs.existsSync(filePath)).toBe(true);
  await expect.poll(() => fs.existsSync(video.thumbnailPath!)).toBe(false);
});

test('a file that is gone before it could be recorded is not listed', async () => {
  await addSavedVideo({
    filePath: path.join(directory, 'nothing.mp4'),
    format: Format.gif,
    width: 1,
    height: 1,
    fps: 1,
    duration: 1,
  });

  expect(await getSavedVideos()).toEqual([]);
});
