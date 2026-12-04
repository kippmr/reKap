import type {MenuItemTemplate} from 'common/bridge';
import type {KeyboardEvent, RefObject, SyntheticEvent} from 'react';

import {debounce} from './debounce';

type Bounds = {x?: number; y?: number; width?: number; height?: number};

type SizeInputOptions = {
  bounds: Bounds;
  // The other dimension, as shown in the inputs (unused by the handlers, kept for the callers)
  width?: string;
  height?: string;
  setBounds: (bounds?: Bounds) => void;
  ratioLocked?: boolean;
  ratio: number[];
  value: string;
  widthInput: RefObject<HTMLInputElement | null>;
  heightInput: RefObject<HTMLInputElement | null>;
  ignoreEmpty?: boolean;
};

type InputChangeHandler = (event: KeyboardEvent<HTMLInputElement>, options?: {ignoreEmpty?: boolean}) => void;

let screenWidth = 0;
let screenHeight = 0;

export const setScreenSize = (width: number, height: number) => {
  screenWidth = width;
  screenHeight = height;
};

const debounceTimeout = 500;
export const minWidth = 20;
export const minHeight = 20;

export const shake = (element: Element | null | undefined, {className = 'shake'} = {}) => {
  if (!element) {
    return true;
  }

  element.classList.add(className);

  element.addEventListener(
    'animationend',
    () => {
      element.classList.remove(className);
    },
    {once: true},
  );

  return true;
};

export const resizeTo = (bounds: Bounds, target: {width: number; height: number}) => {
  // Callers without a selection pass no position (same as before the types: the result is `NaN`)
  const {x, y} = bounds as {x: number; y: number};
  return {
    width: target.width,
    x: Math.max(0, Math.min(x, screenWidth - target.width)),
    height: target.height,
    y: Math.max(0, Math.min(y, screenHeight - target.height)),
  };
};

const handleWidthInput = debounce(
  ({bounds, setBounds, ratioLocked, ratio, value, widthInput, heightInput, ignoreEmpty = true}: SizeInputOptions) => {
    const target = {width: 0, height: 0};

    if (value === '' && ignoreEmpty) {
      return;
    }

    if (/^\d+$/.test(value)) {
      const integer = Number.parseInt(value, 10);

      target.width = Math.max(minWidth, Math.min(screenWidth, integer));
      if (target.width !== integer) {
        shake(widthInput.current);
      }

      if (ratioLocked) {
        const computedHeight = Math.ceil((target.width * ratio[1]) / ratio[0]);
        target.height = Math.max(minHeight, Math.min(screenHeight, computedHeight));

        if (target.height !== computedHeight) {
          shake(widthInput.current);
          shake(heightInput.current);
          target.width = Math.ceil((target.height * ratio[0]) / ratio[1]);
        }
      } else if (bounds.height) {
        target.height = bounds.height;
      } else {
        target.height = minHeight;
      }

      setBounds(resizeTo(bounds, target));
    } else {
      // If it's not an integer keep last valid value
      shake(widthInput.current);
      setBounds();
    }
  },
  debounceTimeout,
);

const handleHeightInput = debounce(
  ({bounds, setBounds, ratioLocked, ratio, value, widthInput, heightInput, ignoreEmpty = true}: SizeInputOptions) => {
    const target = {width: 0, height: 0};

    if (value === '' && ignoreEmpty) {
      return;
    }

    if (/^\d+$/.test(value)) {
      const integer = Number.parseInt(value, 10);

      target.height = Math.max(minHeight, Math.min(screenHeight, integer));
      if (target.height !== integer) {
        shake(heightInput.current);
      }

      if (ratioLocked) {
        const computedWidth = Math.ceil((target.height * ratio[0]) / ratio[1]);
        target.width = Math.max(minWidth, Math.min(screenWidth, computedWidth));

        if (target.width !== computedWidth) {
          shake(widthInput.current);
          shake(heightInput.current);
          target.height = Math.ceil((target.width * ratio[1]) / ratio[0]);
        }
      } else if (bounds.width) {
        target.width = bounds.width;
      } else {
        target.width = minWidth;
      }

      setBounds(resizeTo(bounds, target));
    } else {
      // If it's not an integer keep last valid value
      shake(heightInput.current);
      setBounds();
    }
  },
  debounceTimeout,
);

export const RATIOS = ['16:9', '5:4', '5:3', '4:3', '3:2', '1:1'];

// Returns a `MenuItemTemplate[]` for `rekap.menu.popup`
const buildAspectRatioMenu = ({
  setRatio,
  ratio,
}: {
  setRatio: (ratio: number[]) => void;
  ratio: number[];
}): MenuItemTemplate[] => {
  const selectedRatio = ratio.join(':');

  const template: MenuItemTemplate[] = RATIOS.map(r => ({
    label: r,
    type: 'radio',
    checked: r === selectedRatio,
    click: () => setRatio(r.split(':').map(d => Number.parseInt(d, 10))),
  }));

  template.push(
    RATIOS.includes(selectedRatio)
      ? {
          label: 'Custom',
          type: 'radio',
          checked: false,
          enabled: false,
        }
      : {
          label: `Custom ${selectedRatio}`,
          type: 'radio',
          checked: true,
        },
  );

  return template;
};

const handleInputKeyPress =
  (onChange: InputChangeHandler, min: number, max: number) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      onChange(event, {ignoreEmpty: false});
      return;
    }

    // Don't let shift key lock aspect ratio
    if (event.key === 'Shift') {
      event.stopPropagation();
    }

    const multiplier = event.shiftKey ? 10 : 1;
    const parsedValue = Number.parseInt(event.currentTarget.value, 10);
    if (Number.isNaN(parsedValue)) {
      return;
    }

    // Fake an onChange event
    if (event.key === 'ArrowUp') {
      event.currentTarget.value = `${Math.min(parsedValue + multiplier, max)}`;
      onChange(event);
    } else if (event.key === 'ArrowDown') {
      event.currentTarget.value = `${Math.max(parsedValue - multiplier, min)}`;
      onChange(event);
    }
  };

const handleKeyboardActivation =
  <E extends SyntheticEvent = KeyboardEvent>(onClick?: (event: E) => void, {isMenu}: {isMenu?: boolean} = {}) =>
  (event: KeyboardEvent) => {
    if (!((isMenu && event.key === 'ArrowDown') || (!isMenu && ['Enter', ' '].includes(event.key)))) {
      return;
    }

    event.preventDefault();
    if (onClick) {
      onClick(event as unknown as E);
    }
  };

export {handleWidthInput, handleHeightInput, buildAspectRatioMenu, handleInputKeyPress, handleKeyboardActivation};
