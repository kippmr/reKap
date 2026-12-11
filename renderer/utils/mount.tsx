import {StrictMode, type ComponentType} from 'react';
import {createRoot} from 'react-dom/client';

import {WindowStateProvider} from '../hooks/window-state';
import ErrorBoundary from './error-boundary';

import '../styles/global.css';
import '../styles/native.css';

// The accent colour comes from `rekap.theme` (see styles/global.css). Set before the first render.
const applyAccentColor = ({accentColor}: {accentColor: string}) => {
  document.documentElement.style.setProperty('--accent', `#${accentColor}`);
};

/**
Renders the page of a window. Each window has its own entry (renderer/windows/<name>) that calls
this with its page, so a window only loads the code of its own page.
*/
export const mount = (Page: ComponentType) => {
  const {theme} = globalThis.rekap;

  applyAccentColor(theme.get());
  theme.onChange(applyAccentColor);

  createRoot(document.querySelector('#root')!).render(
    <StrictMode>
      <div className="cover-window">
        <ErrorBoundary>
          <WindowStateProvider>
            <Page />
          </WindowStateProvider>
        </ErrorBoundary>
      </div>
    </StrictMode>,
  );
};
