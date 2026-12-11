import type {MenuItemTemplate} from 'common/bridge';
import type {SavedVideo} from 'common/types';
import {useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent} from 'react';

import type {UseVideoHistory} from '../../hooks/history/use-video-history';
import useWindowFocus from '../../hooks/use-window-focus';
import {shake} from '../../utils/inputs';
import {Form, Section} from '../native';
import {groupByDay} from './format';
import VideoRow from './video-row';

import styles from './video-list.module.css';

type VideoListProps = {
  // Newest first
  videos: SavedVideo[];
  actions: Pick<UseVideoHistory, 'open' | 'showInFolder' | 'copyPath' | 'remove'>;
};

const getRow = (videoId: string) => document.querySelector(`[data-video="${CSS.escape(videoId)}"]`);

/**
The saved videos, grouped by the day they were saved.

Works like a Finder list: click to select, double-click (or Return) to open in the default application, arrow keys to move, right-click for everything else.
*/
const VideoList = ({videos, actions}: VideoListProps) => {
  const [selectedId, setSelectedId] = useState<string>();
  const [hasFocus, setHasFocus] = useState(false);
  const isWindowFocused = useWindowFocus();
  const list = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => groupByDay(videos), [videos]);
  const selected = videos.find(video => video.id === selectedId);

  // The selected video left the list (removed, filtered out)
  useEffect(() => {
    if (selectedId !== undefined && !selected) {
      setSelectedId(undefined);
    }
  }, [selectedId, selected]);

  const select = useCallback((video: SavedVideo) => {
    setSelectedId(video.id);
  }, []);

  const open = useCallback(
    (video: SavedVideo) => {
      if (video.location.status === 'available') {
        actions.open(video.id);
      } else {
        // Nothing to open: the row says why
        shake(getRow(video.id));
      }
    },
    [actions.open],
  );

  const showInFolder = useCallback(
    (video: SavedVideo) => {
      actions.showInFolder(video.id);
    },
    [actions.showInFolder],
  );

  const openMenu = useCallback(
    (video: SavedVideo) => {
      const {status} = video.location;

      const template: MenuItemTemplate[] = [
        {
          label: 'Open',
          enabled: status === 'available',
          click: () => actions.open(video.id),
        },
        {
          label: status === 'moved' ? 'Show Where It Is Now' : 'Show in Finder',
          enabled: status !== 'missing',
          click: () => actions.showInFolder(video.id),
        },
        {type: 'separator'},
        {
          label: 'Copy Path',
          click: () => actions.copyPath(video.id),
        },
        {type: 'separator'},
        {
          label: 'Remove from History',
          click: () => actions.remove(video.id),
        },
      ];

      globalThis.rekap.menu.popup(template);
    },
    [actions.open, actions.showInFolder, actions.copyPath, actions.remove],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Keys pressed in a button of a row belong to the button
    if (event.target !== event.currentTarget) {
      return;
    }

    const index = videos.findIndex(video => video.id === selectedId);
    let next: SavedVideo | undefined;

    switch (event.key) {
      case 'ArrowDown': {
        next = videos[index + 1] ?? (index === -1 ? videos[0] : undefined);
        break;
      }

      case 'ArrowUp': {
        next = index === -1 ? videos.at(-1) : videos[index - 1];
        break;
      }

      case 'Home': {
        next = videos[0];
        break;
      }

      case 'End': {
        next = videos.at(-1);
        break;
      }

      case 'Enter': {
        if (selected) {
          open(selected);
        }

        break;
      }

      case 'Backspace':
      case 'Delete': {
        if (selected && event.metaKey) {
          // The selection moves to the neighbour, so several can be removed in a row
          setSelectedId((videos[index + 1] ?? videos[index - 1])?.id);
          actions.remove(selected.id);
        }

        break;
      }

      case 'Escape': {
        setSelectedId(undefined);
        return;
      }

      default: {
        return;
      }
    }

    event.preventDefault();

    if (next) {
      setSelectedId(next.id);
      getRow(next.id)?.scrollIntoView({block: 'nearest'});
    }
  };

  return (
    <div
      ref={list}
      role="listbox"
      aria-label="Saved videos"
      tabIndex={0}
      className={styles.list}
      data-emphasized={hasFocus && isWindowFocused ? '' : undefined}
      onKeyDown={onKeyDown}
      onFocus={() => {
        setHasFocus(true);
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setHasFocus(false);
        }
      }}
    >
      <Form>
        {groups.map(group => (
          <Section
            key={group.key}
            title={group.title}
            accessory={<span className={styles.count}>{group.videos.length}</span>}
          >
            {group.videos.map(video => (
              <VideoRow
                key={video.id}
                video={video}
                isSelected={video.id === selectedId}
                onSelect={select}
                onOpen={open}
                onShowInFolder={showInFolder}
                onOpenMenu={openMenu}
              />
            ))}
          </Section>
        ))}
      </Form>
    </div>
  );
};

export default VideoList;
