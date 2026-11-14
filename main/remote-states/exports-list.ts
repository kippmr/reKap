import {type ExportsListRemoteState, type RemoteStateHandler} from '../common/types';
import Export from '../export';

const getState = () => [...Export.exportsMap.keys()];

const exportsListRemoteState: RemoteStateHandler<ExportsListRemoteState> = sendUpdate => {
  const callback = () => {
    sendUpdate(getState());
  };

  const subscribe = () => {
    Export.events.on('added', callback);
    return () => {
      Export.events.off('added', callback);
    };
  };

  return {
    subscribe,
    getState,
    actions: {},
  };
};

export default exportsListRemoteState;
export const name = 'exports-list';
