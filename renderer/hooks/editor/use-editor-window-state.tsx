import {type EditorWindowState} from 'common/types';
import useWindowState from 'hooks/window-state';

const useEditorWindowState = () => useWindowState() as EditorWindowState;
export default useEditorWindowState;
