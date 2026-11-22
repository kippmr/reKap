import {clsx} from 'clsx';
import useConversionIdContext from 'hooks/editor/use-conversion-id';
import useEditorWindowState from 'hooks/editor/use-editor-window-state';
import {useEditorWindowSizeEffect} from 'hooks/editor/use-window-size';
import {useEffect, useState} from 'react';

import EditorConversionView from './conversion';
import EditorPreview from './editor-preview';

import styles from './index.module.css';

const Editor = () => {
  const {conversionId, setConversionId} = useConversionIdContext();
  const state = useEditorWindowState();
  const [isConversionPreviewState, setIsConversionPreviewState] = useState(false);

  useEffect(() => {
    if (state.conversionId && !conversionId) {
      setConversionId(state.conversionId);
    }
  }, [state.conversionId]);

  useEditorWindowSizeEffect(isConversionPreviewState);

  const isTransitioning = Boolean(conversionId) !== isConversionPreviewState;

  const className = clsx(styles.container, isTransitioning && styles.transitioning);

  const onTransitionEnd = () => {
    setIsConversionPreviewState(Boolean(conversionId));
  };

  return (
    <div className={className} onTransitionEnd={onTransitionEnd}>
      {isConversionPreviewState && conversionId ? (
        <EditorConversionView conversionId={conversionId} />
      ) : (
        <EditorPreview />
      )}
    </div>
  );
};

export default Editor;
