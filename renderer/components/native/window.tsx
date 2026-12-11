import {clsx} from 'clsx';
import {TOOLBAR_HEIGHT, WINDOW_BUTTONS_WIDTH} from 'common/native-chrome';
import {useCallback, useState, type CSSProperties, type ReactNode, type UIEvent} from 'react';

import useWindowFocus from '../../hooks/use-window-focus';

import styles from './window.module.css';

type NativeWindowProps = {
  // Shown next to the window buttons
  title?: string;
  // A short status under the title (“12 videos”)
  subtitle?: string;
  // Toolbar items: after the title, in the middle of the window, at its trailing edge
  leading?: ReactNode;
  center?: ReactNode;
  trailing?: ReactNode;
  // Scrolls under the toolbar
  children?: ReactNode;
};

const chromeVariables = {
  '--toolbar-height': `${TOOLBAR_HEIGHT}px`,
  '--window-buttons-width': `${WINDOW_BUTTONS_WIDTH}px`,
} as CSSProperties;

/**
The frame of a window with the macOS 27 chrome: a unified toolbar that floats over the content (clear while the content is at the top, glass with a continuous edge once something scrolls under it) and the scrolling content itself.

Main creates the matching `BrowserWindow` with `nativeWindowOptions` (main/windows/native-window.ts), which puts the system's window buttons in the space the toolbar leaves for them.

The toolbar moves the window. Drag regions swallow every mouse event (see styles/global.css), so they are the empty stretches between the items, never an element around them.
*/
const NativeWindow = ({title, subtitle, leading, center, trailing, children}: NativeWindowProps) => {
  const isFocused = useWindowFocus();
  const [isScrolled, setIsScrolled] = useState(false);

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    setIsScrolled(event.currentTarget.scrollTop > 0);
  }, []);

  return (
    <div className={styles.window} style={chromeVariables} data-inactive={isFocused ? undefined : ''}>
      <div className={styles.content} onScroll={onScroll}>
        {children}
      </div>
      <header className={styles.toolbar} data-scrolled={isScrolled ? '' : undefined}>
        <div className={clsx(styles.side, styles.leading)}>
          <div className={styles.windowButtons} />
          {title !== undefined && (
            <div className={styles.titles}>
              <span className={styles.title}>{title}</span>
              {subtitle && <span className={styles.subtitle}>{subtitle}</span>}
            </div>
          )}
          {leading && <div className={styles.items}>{leading}</div>}
          <div className={styles.drag} />
        </div>
        {center && <div className={clsx(styles.items, styles.center)}>{center}</div>}
        <div className={clsx(styles.side, styles.trailing)}>
          <div className={styles.drag} />
          {trailing && <div className={styles.items}>{trailing}</div>}
          <div className={styles.edge} />
        </div>
      </header>
    </div>
  );
};

export default NativeWindow;
