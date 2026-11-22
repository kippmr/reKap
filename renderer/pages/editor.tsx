import Editor from 'components/editor';
import {ConversionIdContextProvider} from 'hooks/editor/use-conversion-id';
import useEditorWindowState from 'hooks/editor/use-editor-window-state';

import OptionsContainer from '../components/editor/options-container';
import VideoControlsContainer from '../components/editor/video-controls-container';
import VideoMetadataContainer from '../components/editor/video-metadata-container';
import VideoTimeContainer from '../components/editor/video-time-container';

import './editor.css';

const EditorPage = () => {
  const arguments_ = useEditorWindowState();

  if (!arguments_) {
    return null;
  }

  return (
    <div className="cover-window">
      <ConversionIdContextProvider>
        {/* The options read the video metadata and controls: they go innermost */}
        <VideoControlsContainer.Provider>
          <VideoTimeContainer.Provider>
            <VideoMetadataContainer.Provider>
              <OptionsContainer.Provider>
                <Editor />
              </OptionsContainer.Provider>
            </VideoMetadataContainer.Provider>
          </VideoTimeContainer.Provider>
        </VideoControlsContainer.Provider>
      </ConversionIdContextProvider>
    </div>
  );
};

export default EditorPage;
