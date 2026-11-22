import {clsx} from 'clsx';

import type {Handle as HandleSides} from '../../containers/cropper';

import styles from './handles.module.css';

export const getResizingCursor = ({top, bottom, right, left}: HandleSides = {}) => {
  if ((top || bottom) && !left && !right) {
    return 'ns-resize';
  }

  if ((left || right) && !top && !bottom) {
    return 'ew-resize';
  }

  if ((top && left) || (bottom && right)) {
    return 'nwse-resize';
  }

  if ((top && right) || (bottom && left)) {
    return 'nesw-resize';
  }

  return '';
};

const sides: Array<Required<HandleSides>> = Array.from({length: 8}, (_, index) => ({
  top: index % 3 === 0,
  bottom: index % 3 === 1,
  left: Math.floor(index / 3) === 0,
  right: Math.floor(index / 3) === 1,
}));

type HandlesProps = {
  ratioLocked: boolean;
  onStart: (handle: HandleSides) => void;
};

// The eight resize handles. Positioned with percentages inside the selection rectangle, so they
// follow it without any script.
const Handles = ({ratioLocked, onStart}: HandlesProps) => (
  <>
    {sides.map(handle => {
      const {top, bottom, left, right} = handle;
      const count = Number(top) + Number(bottom) + Number(left) + Number(right);

      const className = clsx(styles.handle, {
        [styles.handleTop]: top,
        [styles.handleBottom]: bottom,
        [styles.handleRight]: right,
        [styles.handleLeft]: left,
        [styles.placeOnTop]: count === 2,
        [styles.hide]: ratioLocked && count === 1,
      });

      return (
        <div
          key={className}
          className={className}
          style={{cursor: getResizingCursor(handle)}}
          onPointerDown={() => {
            onStart(handle);
          }}
        />
      );
    })}
  </>
);

export default Handles;
