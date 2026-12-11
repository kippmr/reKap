import {Format, type SavedVideo} from 'common/types';
import prettyBytes from 'pretty-bytes';

import type {BadgeTone} from '../native';

// Every format has its own name and colour, the same wherever it is shown
export const formatBadges: Record<Format, {label: string; tone: BadgeTone}> = {
  [Format.mp4]: {label: 'MP4', tone: 'blue'},
  [Format.hevc]: {label: 'HEVC', tone: 'teal'},
  [Format.av1]: {label: 'AV1', tone: 'orange'},
  [Format.webm]: {label: 'WEBM', tone: 'green'},
  [Format.gif]: {label: 'GIF', tone: 'purple'},
  [Format.apng]: {label: 'APNG', tone: 'pink'},
};

const pad = (value: number) => String(value).padStart(2, '0');

// `0:07`, `12:30`, `1:02:03`
export const formatDuration = (seconds: number) => {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);

  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
};

export const formatFileSize = (bytes: number) => prettyBytes(bytes, {maximumFractionDigits: 1});

const timeFormat = new Intl.DateTimeFormat(undefined, {timeStyle: 'short'});
const weekdayFormat = new Intl.DateTimeFormat(undefined, {weekday: 'long'});
const dayFormat = new Intl.DateTimeFormat(undefined, {month: 'long', day: 'numeric'});
const dayWithYearFormat = new Intl.DateTimeFormat(undefined, {month: 'long', day: 'numeric', year: 'numeric'});
const fullFormat = new Intl.DateTimeFormat(undefined, {dateStyle: 'full', timeStyle: 'short'});

export const formatTimeOfDay = (date: Date) => timeFormat.format(date);
export const formatFullDate = (date: Date) => fullFormat.format(date);

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

// Calendar days between two dates (not 24 hour periods: yesterday evening is one day ago)
const daysBetween = (from: Date, to: Date) =>
  Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86_400_000);

// The way people refer to a day: “Today”, “Yesterday”, “Monday”, then the date
export const formatDay = (date: Date, now: Date) => {
  const days = daysBetween(date, now);

  if (days <= 0) {
    return 'Today';
  }

  if (days === 1) {
    return 'Yesterday';
  }

  if (days < 7) {
    return weekdayFormat.format(date);
  }

  return (date.getFullYear() === now.getFullYear() ? dayFormat : dayWithYearFormat).format(date);
};

export type VideoGroup = {
  // Identifies the day
  key: string;
  title: string;
  videos: SavedVideo[];
};

/**
Groups videos (newest first) by the day they were saved.
*/
export const groupByDay = (videos: SavedVideo[], now = new Date()): VideoGroup[] => {
  const groups: VideoGroup[] = [];

  for (const video of videos) {
    const day = startOfDay(new Date(video.savedAt));
    const key = String(day.getTime());
    const last = groups.at(-1);

    if (last?.key === key) {
      last.videos.push(video);
    } else {
      groups.push({key, title: formatDay(day, now), videos: [video]});
    }
  }

  return groups;
};
