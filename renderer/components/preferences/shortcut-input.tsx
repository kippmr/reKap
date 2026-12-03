import {clsx} from 'clsx';
import {checkAccelerator, eventKeyToAccelerator} from 'common/accelerator-validator';
import {
  useRef,
  useEffect,
  useState,
  type ClipboardEvent,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import {shake} from '../../utils/inputs';
import {DropdownArrowIcon} from '../../vectors';

import styles from './shortcut-input.module.css';

const presets = ['Command+Shift+3', 'Command+Shift+4', 'Command+Shift+5', 'Command+Shift+6'];

const Key = ({children}: {children?: ReactNode}) => <span className={styles.key}>{children}</span>;

const metaCharacters = new Map([
  ['Command', '⌘'],
  ['Alt', '⌥'],
  ['Option', '⌥'],
  ['Shift', '⇧'],
  ['Cmd', '⌘'],
  ['Control', '⌃'],
  ['Ctrl', '⌃'],
]);

type ShortcutInputProps = {
  shortcut?: string;
  onChange: (shortcut: string | undefined) => void;
  tabIndex?: number;
};

type ModifierState = Pick<KeyboardEvent, 'metaKey' | 'altKey' | 'ctrlKey' | 'shiftKey'>;

const getMetaKeys = ({metaKey, altKey, ctrlKey, shiftKey}: ModifierState) =>
  [metaKey && 'Command', altKey && 'Alt', ctrlKey && 'Control', shiftKey && 'Shift'].filter((key): key is string =>
    Boolean(key),
  );

const ShortcutInput = ({shortcut = '', onChange, tabIndex}: ShortcutInputProps) => {
  const [keys, setKeys] = useState(shortcut.split('+').filter(Boolean));
  const [isEditing, setIsEditing] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const resetKeys = () => {
    setKeys(shortcut.split('+').filter(Boolean));
  };

  useEffect(() => {
    resetKeys();
  }, [shortcut]);

  const keysToRender = keys.map(key => metaCharacters.get(key) || key);

  const clearShortcut = () => {
    setKeys([]);
    onChange(undefined);
  };

  // Also the blur handler: a focus event has no modifiers or key, which ends the edit
  const cancel = (event: KeyboardEvent<HTMLInputElement> | FocusEvent<HTMLInputElement>) => {
    const {key} = event as KeyboardEvent<HTMLInputElement>;
    const metaKeys = getMetaKeys(event as KeyboardEvent<HTMLInputElement>);

    if (metaKeys.length > 0 && ['Shift', 'Control', 'Alt', 'Meta'].includes(key)) {
      setKeys(metaKeys);
      return;
    }

    shake(boxRef.current);
    resetKeys();
    setIsEditing(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // TODO: Use `code` instead of `keyCode` when this is released https://github.com/facebook/react/pull/18287
    const {metaKey, key, location, keyCode} = event;
    const metaKeys = getMetaKeys(event);

    if (metaKeys.length === 0) {
      if (key === 'Tab') {
        return;
      }

      if (['Escape', 'Delete', 'Backspace'].includes(key)) {
        clearShortcut();
        return;
      }
    }

    // Handled by the `onPaste` event
    if (metaKeys.length === 1 && metaKey && key.toUpperCase() === 'V') {
      return;
    }

    if (['Shift', 'Control', 'Alt', 'Meta'].includes(key)) {
      setKeys(metaKeys);
      setIsEditing(true);
      return;
    }

    const mappedKey =
      (keyCode > 47 && keyCode < 58) || (keyCode > 64 && keyCode < 91) ? String.fromCharCode(keyCode) : key;

    // An unmapped numpad key yields `undefined`: the accelerator check below rejects it
    const keys = [...metaKeys, eventKeyToAccelerator(mappedKey, location)] as string[];
    const accelerator = keys.join('+');
    setIsEditing(false);
    if (checkAccelerator(accelerator)) {
      setKeys(keys);
      onChange(accelerator);
    } else {
      shake(boxRef.current);
      resetKeys();
    }
  };

  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = (event.clipboardData || (globalThis as any).clipboardData).getData('text');

    setIsEditing(false);
    if (checkAccelerator(text)) {
      setKeys(text.split('+').filter(Boolean));
      onChange(text);
    } else {
      shake(boxRef.current);
      resetKeys();
    }
  };

  const openMenu = () => {
    const {left, top} = boxRef.current!.getBoundingClientRect();

    globalThis.rekap.menu.popup(
      presets.map(accelerator => ({
        label: accelerator
          .split('+')
          .map(key => metaCharacters.get(key) || key)
          .join(''),
        click() {
          onChange(accelerator);
        },
      })),
      {
        x: Math.round(left),
        y: Math.round(top),
      },
    );
  };

  const className = clsx(styles.box, {[styles.invalid]: false});

  return (
    <div className={styles.shortcutInput}>
      <div ref={boxRef} className={className} onClick={() => inputRef.current!.focus()}>
        <div className={styles.keyContainer}>
          {keysToRender.map(key => (
            <Key key={key}>{key}</Key>
          ))}
          <input
            ref={inputRef}
            className={styles.input}
            tabIndex={tabIndex}
            onKeyDown={handleKeyDown}
            onKeyUp={isEditing ? cancel : undefined}
            onBlur={isEditing ? cancel : undefined}
            onPaste={paste}
          />
        </div>
        <div className={styles.dropdown}>
          <DropdownArrowIcon onClick={openMenu} />
        </div>
      </div>
      <button type="button" className={styles.clear} tabIndex={tabIndex} onClick={clearShortcut}>
        <svg style={{width: '20px', height: '20px'}} viewBox="0 0 24 24">
          <path
            fill="var(--icon-color)"
            d="M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z"
          />
        </svg>
      </button>
    </div>
  );
};

export default ShortcutInput;
