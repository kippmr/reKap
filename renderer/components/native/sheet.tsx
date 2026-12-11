import {useCallback, useLayoutEffect, useRef, useState, type ReactNode} from 'react';

import styles from './sheet.module.css';

type SheetProps = {
  title: string;
  // What the sheet belongs to, under its title
  subtitle?: string;
  // Under the title, across the sheet: what switches between its views
  navigation?: ReactNode;
  // Secondary actions, at the leading end of the bottom bar
  actions?: ReactNode;
  // What ends the sheet (“Done”), at the trailing end of the bottom bar
  confirmation: ReactNode;
  // Scrolls between the title and the bottom bar
  children?: ReactNode;
};

type Edges = {top: boolean; bottom: boolean};

/**
The frame of a sheet, a window attached to another one, with the macOS 27 chrome: its title, scrolling content and a bar of buttons that stays at the bottom. A hairline appears where content is scrolled out of view.

Main creates the matching `BrowserWindow` with `nativeSheetOptions` (main/windows/native-window.ts).
*/
const Sheet = ({title, subtitle, navigation, actions, confirmation, children}: SheetProps) => {
  const content = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<Edges>({top: false, bottom: false});

  const measure = useCallback(() => {
    const element = content.current;

    if (!element) {
      return;
    }

    const top = element.scrollTop > 0;
    const bottom = element.scrollTop + element.clientHeight < element.scrollHeight - 1;

    setEdges(previous => (previous.top === top && previous.bottom === bottom ? previous : {top, bottom}));
  }, []);

  // The content changes height with what is in it (another view, an error under a field)
  useLayoutEffect(measure);

  return (
    <div className={styles.sheet}>
      <header className={styles.header} data-edge={edges.top ? '' : undefined}>
        <div className={styles.titles}>
          <h1 className={styles.title}>{title}</h1>
          {subtitle && <span className={styles.subtitle}>{subtitle}</span>}
        </div>
        {navigation && <div className={styles.navigation}>{navigation}</div>}
      </header>
      <div ref={content} className={styles.content} onScroll={measure}>
        {children}
      </div>
      <footer className={styles.footer} data-edge={edges.bottom ? '' : undefined}>
        <div className={styles.buttons}>{actions}</div>
        <div className={styles.buttons}>{confirmation}</div>
      </footer>
    </div>
  );
};

export default Sheet;
