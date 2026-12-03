import {clsx} from 'clsx';
import {useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode} from 'react';

import {useStore, useSelector, CursorContainer, CropperContainer, ActionBarContainer} from '../../containers';
import {toPoint} from '../../containers/cursor';
import Handles, {getResizingCursor} from './handles';

import styles from './overlay.module.css';

/**
The selection overlay.

This is the hot path of the app: while the selection is dragged or resized nothing here goes through
React. The containers keep the rectangle in transient state (see utils/store) and `draw` below writes
it to the DOM once per animation frame:

- the dimmed area is four full-screen layers that are only ever translated and scaled, so moving or
  resizing the selection is handled by the compositor (no layout, no repaint of the screen);
- the selection rectangle is one small, layout-contained layer that is translated (and resized when
  its size changes);
- the pointer is captured for the duration of a gesture, so it keeps working when the cursor
  leaves the window (other display, menu bar).
*/
const Overlay = ({children}: {children?: ReactNode}) => {
  const cropper = useStore(CropperContainer);
  const actionBar = useStore(ActionBarContainer);
  const cursor = useStore(CursorContainer);

  const {isMoving, isResizing, isActive, isRecording, selectedApp, showHandles, willStartRecording} = useSelector(
    cropper,
    ({isMoving, isResizing, isActive, isRecording, selectedApp, showHandles, willStartRecording}) => ({
      isMoving,
      isResizing,
      isActive,
      isRecording,
      selectedApp,
      showHandles,
      willStartRecording,
    }),
  );

  const {isBarMoving, ratioLocked} = useSelector(actionBar, ({isMoving, ratioLocked}) => ({
    isBarMoving: isMoving,
    ratioLocked,
  }));

  // The first frame is drawn with the selection collapsed in the centre and no dimming, then
  // everything animates to its place (was the `not-ready` state while waiting for the display).
  const [isReady, setIsReady] = useState(false);
  const isReadyRef = useRef(false);

  const root = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const selection = useRef<HTMLDivElement>(null);
  const dimensions = useRef<HTMLDivElement>(null);
  const widthLabel = useRef<HTMLDivElement>(null);
  const heightLabel = useRef<HTMLDivElement>(null);
  const frame = useRef(0);

  const draw = () => {
    frame.current = 0;

    const {screenWidth, screenHeight, currentHandle, isMoving, isResizing} = cropper.state;
    let {x = 0, y = 0, width = 0, height = 0} = cropper.state;

    if (!root.current || !screenWidth || !screenHeight) {
      return;
    }

    if (!isReadyRef.current) {
      x = screenWidth / 2;
      y = screenHeight / 2;
      width = 0;
      height = 0;
    }

    const scaleX = (value: number) => Math.max(0, value) / screenWidth;
    const scaleY = (value: number) => Math.max(0, value) / screenHeight;

    top.current!.style.transform = `scale(1, ${scaleY(y)})`;
    bottom.current!.style.transform = `translate3d(0, ${y + height}px, 0) scale(1, ${scaleY(screenHeight - y - height)})`;
    left.current!.style.transform = `translate3d(0, ${y}px, 0) scale(${scaleX(x)}, ${scaleY(height)})`;
    right.current!.style.transform = `translate3d(${x + width}px, ${y}px, 0) scale(${scaleX(screenWidth - x - width)}, ${scaleY(height)})`;

    const {style} = selection.current!;
    style.transform = `translate3d(${x}px, ${y}px, 0)`;
    style.width = `${width}px`;
    style.height = `${height}px`;
    style.visibility = width + height === 0 ? 'hidden' : 'visible';

    root.current.style.cursor =
      isMoving || actionBar.state.isMoving ? 'move' : isResizing ? getResizingCursor(currentHandle ?? {}) : '';

    if (isResizing) {
      // The size next to the cursor
      const {cursorX, cursorY} = cursor;
      const isFlipX = screenWidth - cursorX < 40;
      const isFlipY = screenHeight - cursorY < 35;

      widthLabel.current!.textContent = String(width);
      heightLabel.current!.textContent = String(height);
      dimensions.current!.style.transform = `translate3d(${cursorX}px, ${cursorY}px, 0) translate(${isFlipX ? '-100%' : '0'}, ${isFlipY ? '-100%' : '0'})`;
    }
  };

  const schedule = () => {
    frame.current ||= requestAnimationFrame(draw);
  };

  // Before the first paint, so the overlay never flashes in the wrong place
  useLayoutEffect(() => {
    draw();

    const unsubscribers = [cropper.subscribeFrame(schedule), actionBar.subscribeFrame(schedule)];

    return () => {
      for (const unsubscribe of unsubscribers) {
        unsubscribe();
      }

      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, []);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      isReadyRef.current = true;
      setIsReady(true);
      schedule();
      globalThis.rekap.window.ready();
    });

    return () => {
      cancelAnimationFrame(id);
    };
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // Runs after the handlers of the children: capture once one of them started a gesture
    const {isPicking, isMoving, isResizing} = cropper.state;

    if (isPicking || isMoving || isResizing) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    // The action bar holds buttons: only capture once it is really being dragged, so they keep their clicks
    if (actionBar.state.isMoving && !event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }

    cursor.setCursor(event);
  };

  const onPointerUp = () => {
    cropper.stopMoving();
    cropper.stopResizing();
    cropper.stopPicking();
    actionBar.stopMoving();
  };

  const startPicking = (event: PointerEvent) => {
    cropper.startPicking(toPoint(event));
  };

  const startMoving = (event: PointerEvent) => {
    cropper.startMoving(toPoint(event));
  };

  const isDragging = isMoving || isResizing;

  const className = clsx(styles.overlay, {
    [styles.notReady]: !isReady,
    [styles.recording]: isRecording,
    [styles.picking]: !isRecording && !isDragging,
    [styles.noTransition]: !isReady || isDragging || isBarMoving || !isActive || Boolean(selectedApp),
  });

  const isShow = !willStartRecording && isActive && showHandles;

  return (
    <div
      ref={root}
      className={className}
      id="container"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div ref={top} className={styles.dim} onPointerDown={startPicking} />
      <div ref={left} className={styles.dim} onPointerDown={startPicking} />
      <div ref={right} className={styles.dim} onPointerDown={startPicking} />
      <div ref={bottom} className={styles.dim} onPointerDown={startPicking} />
      <div ref={selection} className={styles.selection}>
        {isShow && <Handles ratioLocked={Boolean(ratioLocked)} onStart={cropper.startResizing} />}
        <div className={styles.cropper} onPointerDown={startMoving} />
      </div>
      <div ref={dimensions} className={clsx(styles.dimensions, {[styles.visible]: isResizing})}>
        <div ref={widthLabel} />
        <div ref={heightLabel} />
      </div>
      {isReady && children}
    </div>
  );
};

export default Overlay;
