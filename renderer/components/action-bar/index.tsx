import {clsx} from 'clsx';
import {type CSSProperties, useLayoutEffect, useRef} from 'react';

import {useStore, useSelector, CropperContainer, ActionBarContainer} from '../../containers';
import {toPoint} from '../../containers/cursor';
import AdvancedControls from './controls/advanced';
import MainControls from './controls/main';
import RecordButton from './record-button';

import styles from './action-bar.module.css';

const ActionBar = () => {
  const actionBar = useStore(ActionBarContainer);
  const cropper = useStore(CropperContainer);
  const element = useRef<HTMLDivElement>(null);

  const {
    advanced,
    isMoving,
    width = 0,
    height = 0,
  } = useSelector(actionBar, ({advanced, isMoving, width, height}) => ({
    advanced,
    isMoving,
    width,
    height,
  }));

  const {hidden, cropperExists} = useSelector(
    cropper,
    ({willStartRecording, isPicking, isResizing, width, isActive, height, isMoving}) => ({
      hidden: !isActive || isMoving || isResizing || isPicking || Boolean(willStartRecording),
      cropperExists: Boolean(width && height),
    }),
  );

  // The position changes on every pointer event while the bar is dragged: it is written to the
  // element directly (a compositor-only transform) instead of going through a render.
  useLayoutEffect(() => {
    let frame = 0;

    const draw = () => {
      frame = 0;
      const {x = 0, y = 0} = actionBar.state;

      if (element.current) {
        element.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      }
    };

    draw();

    const unsubscribe = actionBar.subscribeFrame(() => {
      frame ||= requestAnimationFrame(draw);
    });

    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, []);

  const className = clsx(styles.actionBar, {
    [styles.moving]: isMoving,
    [styles.hidden]: hidden,
    [styles.isAdvanced]: advanced,
  });

  return (
    <div
      ref={element}
      className={className}
      style={{'--bar-width': `${width}px`, '--bar-height': `${height}px`} as CSSProperties}
      onPointerDown={event => {
        actionBar.startMoving(toPoint(event));
      }}
    >
      <div className={styles.actions}>
        <div className={styles.main}>
          <MainControls.Left />
        </div>
        <div className={styles.advanced}>
          <AdvancedControls.Left />
        </div>
      </div>
      <RecordButton cropperExists={cropperExists} />
      <div className={styles.actions}>
        <div className={styles.main}>
          <MainControls.Right />
        </div>
        <div className={styles.advanced}>
          <AdvancedControls.Right />
        </div>
      </div>
    </div>
  );
};

export default ActionBar;
