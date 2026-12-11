import {type VideoHistoryRemoteState} from 'common/types';
import createRemoteStateHook from 'hooks/use-remote-state';

const useVideoHistory = createRemoteStateHook<VideoHistoryRemoteState>('video-history');

export type UseVideoHistory = ReturnType<typeof useVideoHistory>;
export default useVideoHistory;
