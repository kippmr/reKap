import {clsx} from 'clsx';
import type {SavedVideo} from 'common/types';
import {memo, useState} from 'react';

import {abbreviateHome, splitPath} from '../../utils/paths';
import {Badge, IconButton, Symbol} from '../native';
import {formatBadges, formatDuration, formatFileSize, formatFullDate, formatTimeOfDay} from './format';

import styles from './video-row.module.css';

type VideoRowProps = {
  video: SavedVideo;
  isSelected: boolean;
  onSelect: (video: SavedVideo) => void;
  onOpen: (video: SavedVideo) => void;
  onShowInFolder: (video: SavedVideo) => void;
  // At the pointer
  onOpenMenu: (video: SavedVideo) => void;
};

const Thumbnail = ({video}: {video: SavedVideo}) => {
  const [hasFailed, setHasFailed] = useState(false);
  const hasImage = video.thumbnailPath !== undefined && !hasFailed;

  return (
    <div className={styles.thumbnail}>
      {hasImage ? (
        <img
          className={styles.image}
          src={globalThis.rekap.media.url(video.thumbnailPath!)}
          alt=""
          draggable={false}
          onError={() => {
            setHasFailed(true);
          }}
        />
      ) : (
        <Symbol name="video" size={22} className={styles.placeholder} />
      )}
      {video.duration > 0 && <span className={styles.duration}>{formatDuration(video.duration)}</span>}
    </div>
  );
};

// Where the file is, or what happened to it
const Location = ({video}: {video: SavedVideo}) => {
  const {location} = video;

  if (location.status === 'available') {
    const {directory} = splitPath(video.filePath);

    return (
      <div className={styles.location} title={video.filePath}>
        <Symbol name="folder" size={12} />
        <span className={clsx(styles.path, styles.fromStart)}>
          <bdi>{abbreviateHome(directory)}</bdi>
        </span>
      </div>
    );
  }

  if (location.status === 'moved') {
    const from = splitPath(video.filePath);
    const to = splitPath(location.filePath);

    // What happened, the way Finder would put it
    const explanation = location.isInTrash
      ? 'Moved to the Trash'
      : to.directory === from.directory
        ? `Renamed to “${to.fileName}”`
        : `Moved to ${abbreviateHome(to.directory)}`;

    return (
      <div className={clsx(styles.location, styles.unavailable)} title={location.filePath}>
        <Symbol name="warning" size={12} />
        <span className={styles.path}>{explanation}</span>
      </div>
    );
  }

  return (
    <div className={clsx(styles.location, styles.unavailable)} title={video.filePath}>
      <Symbol name="warning" size={12} />
      <span className={styles.path}>No longer in {abbreviateHome(splitPath(video.filePath).directory)}</span>
    </div>
  );
};

/**
One saved video: its picture and length, its name, what kind of file it is and where it lives.

A video whose file is no longer where it was saved is listed dimmed and cannot be opened. It can still be selected, to find where it went or to remove it from the history.
*/
const VideoRow = ({video, isSelected, onSelect, onOpen, onShowInFolder, onOpenMenu}: VideoRowProps) => {
  const {name, extension} = splitPath(video.filePath);
  const savedAt = new Date(video.savedAt);
  const isAvailable = video.location.status === 'available';
  const canReveal = video.location.status !== 'missing';
  const badge = formatBadges[video.format];

  return (
    <div
      role="option"
      aria-selected={isSelected}
      aria-disabled={!isAvailable}
      data-video={video.id}
      className={clsx(styles.row, {[styles.selected]: isSelected, [styles.disabled]: !isAvailable})}
      onMouseDown={() => {
        onSelect(video);
      }}
      onDoubleClick={() => {
        onOpen(video);
      }}
      onContextMenu={event => {
        event.preventDefault();
        onSelect(video);
        onOpenMenu(video);
      }}
    >
      <Thumbnail video={video} />
      <div className={styles.details}>
        <div className={styles.name} title={`${name}${extension}`}>
          <span className={styles.stem}>{name}</span>
          <span className={styles.extension}>{extension}</span>
        </div>
        <div className={styles.metadata}>
          <Badge tone={badge.tone}>{badge.label}</Badge>
          <span>
            {video.width} × {video.height}
          </span>
          <span className={styles.dot}>·</span>
          <span>{video.fps} FPS</span>
          <span className={styles.dot}>·</span>
          <span>{formatFileSize(video.fileSize)}</span>
        </div>
        <Location video={video} />
      </div>
      <div className={styles.trailing}>
        <time className={styles.time} dateTime={video.savedAt} title={formatFullDate(savedAt)}>
          {formatTimeOfDay(savedAt)}
        </time>
        <div className={styles.actions}>
          {canReveal && (
            <IconButton
              symbol="magnifier"
              label={isAvailable ? 'Show in Finder' : 'Show Where It Is Now'}
              className={styles.action}
              onClick={() => {
                onShowInFolder(video);
              }}
            />
          )}
          <IconButton
            symbol="ellipsis"
            label="More"
            className={styles.action}
            onClick={() => {
              onOpenMenu(video);
            }}
          />
        </div>
      </div>
    </div>
  );
};

export default memo(VideoRow);
