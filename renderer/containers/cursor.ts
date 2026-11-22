import {Store} from '../utils/store';

export type CursorPosition = {
  pageX: number;
  pageY: number;
};

export const toPoint = ({pageX, pageY}: CursorPosition): CursorPosition => ({
  pageX: Math.round(pageX),
  pageY: Math.round(pageY),
});

type CursorObserver = (position: CursorPosition) => void;

// The cursor moves on every pointer event: it is deliberately not React state. Whoever draws
// something that follows the cursor reads `cursorX` / `cursorY` in an animation frame.
export default class CursorContainer extends Store<Record<string, never>> {
  cursorX = 0;
  cursorY = 0;
  private observers: CursorObserver[] = [];

  constructor() {
    super({});
  }

  setCursor = (position: CursorPosition) => {
    // Pointer events report fractions of a pixel on scaled displays: the selection is in whole points
    const {pageX, pageY} = toPoint(position);
    this.cursorX = pageX;
    this.cursorY = pageY;

    for (const observer of this.observers) {
      observer({pageX, pageY});
    }
  };

  addCursorObserver = (observer: CursorObserver) => {
    this.observers = [observer, ...this.observers];
  };

  removeCursorObserver = (observer: CursorObserver) => {
    this.observers = this.observers.filter(o => o !== observer);
  };
}
