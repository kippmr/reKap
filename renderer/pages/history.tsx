import {useEffect, useMemo, useRef, useState} from 'react';

import VideoList from '../components/history/video-list';
import {EmptyState, NativeWindow, SearchField, ToolbarButton} from '../components/native';
import useVideoHistory from '../hooks/history/use-video-history';
import {useShowWindow} from '../hooks/use-show-window';

const countVideos = (count: number) => (count === 1 ? '1 video' : `${count} videos`);

const HistoryPage = () => {
  // oxlint-disable-next-line typescript/no-useless-default-assignment -- the hook has no initial state: `state` is undefined until main answers, whatever its type says
  const {state: videos = [], isLoading, refreshState, open, showInFolder, copyPath, remove, clear} = useVideoHistory();
  const [query, setQuery] = useState('');
  const searchField = useRef<HTMLInputElement>(null);

  useShowWindow(!isLoading);

  // Files are moved and deleted while the user is in Finder: look again when they come back
  useEffect(() => globalThis.rekap.window.onFocus(() => refreshState?.()), [refreshState]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey && event.key === 'f') {
        event.preventDefault();
        searchField.current?.focus();
        searchField.current?.select();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);

    if (words.length === 0) {
      return videos;
    }

    // Every word has to be somewhere in the path or the format: “demo gif”, “desktop”
    return videos.filter(video => {
      const text = `${video.filePath} ${video.format}`.toLowerCase();
      return words.every(word => text.includes(word));
    });
  }, [videos, query]);

  const actions = useMemo(() => ({open, showInFolder, copyPath, remove}), [open, showInFolder, copyPath, remove]);

  const confirmClear = async () => {
    const {response} = await globalThis.rekap.dialog.showMessageBox({
      type: 'question',
      message: 'Clear the video history?',
      detail: 'The list is emptied. The videos themselves stay where they are.',
      buttons: ['Clear History', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    });

    if (response === 0) {
      clear();
    }
  };

  const subtitle = isLoading
    ? undefined
    : matches.length === videos.length
      ? countVideos(videos.length)
      : `${matches.length} of ${countVideos(videos.length)}`;

  return (
    <NativeWindow
      title="Video History"
      subtitle={subtitle}
      trailing={
        <>
          <SearchField ref={searchField} value={query} onChange={setQuery} />
          <ToolbarButton
            symbol="ellipsis"
            label="More"
            menu={() => [{label: 'Clear History…', enabled: videos.length > 0, click: confirmClear}]}
          />
        </>
      }
    >
      {isLoading ? null : videos.length === 0 ? (
        <EmptyState
          symbol="video"
          title="No Saved Videos"
          message="Videos you save to disk from reKap are listed here, so you can find them again."
        />
      ) : matches.length === 0 ? (
        <EmptyState
          symbol="magnifier"
          title={`No Results for “${query.trim()}”`}
          message="Check the spelling or try a different search."
        />
      ) : (
        <VideoList videos={matches} actions={actions} />
      )}
    </NativeWindow>
  );
};

export default HistoryPage;
