import {clipboard, shell} from 'electron';

import {type RemoteStateHandler, type VideoHistoryRemoteState} from '../common/types';
import {showError} from '../utils/errors';
import {clearSavedVideos, getSavedVideo, getSavedVideos, removeSavedVideo, videoHistoryEvents} from '../video-history';

const videoHistoryRemoteState: RemoteStateHandler<VideoHistoryRemoteState> = sendUpdate => {
  const callback = async () => {
    sendUpdate(await getSavedVideos());
  };

  const subscribe = () => {
    videoHistoryEvents.on('changed', callback);
    return () => {
      videoHistoryEvents.off('changed', callback);
    };
  };

  const actions = {
    // Only what the history itself lists is ever opened, and only while it is where it was saved
    async open(_: string, videoId: string) {
      const video = await getSavedVideo(videoId);

      if (video?.location.status !== 'available') {
        return;
      }

      const error = await shell.openPath(video.filePath);

      if (error) {
        showError(new Error(error), {title: `Could not open ${video.filePath}`});
      }
    },
    async showInFolder(_: string, videoId: string) {
      const video = await getSavedVideo(videoId);

      if (video?.location.status === 'available') {
        shell.showItemInFolder(video.filePath);
      } else if (video?.location.status === 'moved') {
        shell.showItemInFolder(video.location.filePath);
      }
    },
    async copyPath(_: string, videoId: string) {
      const video = await getSavedVideo(videoId);

      if (video) {
        clipboard.writeText(video.location.status === 'moved' ? video.location.filePath : video.filePath);
      }
    },
    remove(_: string, videoId: string) {
      removeSavedVideo(videoId);
    },
    clear() {
      clearSavedVideos();
    },
  };

  return {
    subscribe,
    getState: getSavedVideos,
    actions,
  } as unknown as ReturnType<RemoteStateHandler<VideoHistoryRemoteState>>;
};

export default videoHistoryRemoteState;
export const name = 'video-history';
