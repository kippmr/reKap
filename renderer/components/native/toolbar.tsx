import {clsx} from 'clsx';
import type {MenuItemTemplate} from 'common/bridge';
import {useRef, type KeyboardEvent, type Ref} from 'react';

import Symbol, {type SymbolName} from './symbol';

import styles from './toolbar.module.css';

type ToolbarButtonProps = {
  symbol: SymbolName;
  // What the button does: its tooltip and accessible name
  label: string;
  disabled?: boolean;
} & (
  | {onClick: () => void}
  // Opens a native menu under the button. Built when it opens.
  | {menu: () => MenuItemTemplate[]}
);

/**
A round glass button with a symbol, for the toolbar of a `NativeWindow`.
*/
export const ToolbarButton = (props: ToolbarButtonProps) => {
  const {symbol, label, disabled} = props;
  const button = useRef<HTMLButtonElement>(null);

  const onClick = () => {
    if ('onClick' in props) {
      props.onClick();
      return;
    }

    const {left, bottom} = button.current!.getBoundingClientRect();
    globalThis.rekap.menu.popup(props.menu(), {x: Math.round(left), y: Math.round(bottom + 6)});
  };

  return (
    <button
      ref={button}
      type="button"
      className={clsx(styles.glass, styles.button)}
      title={label}
      aria-label={label}
      aria-haspopup={'menu' in props ? 'menu' : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <Symbol name={symbol} />
    </button>
  );
};

type SearchFieldProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ref?: Ref<HTMLInputElement>;
};

/**
A glass search field for the toolbar. Escape clears it.
*/
export const SearchField = ({value, onChange, placeholder = 'Search', ref}: SearchFieldProps) => {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && value !== '') {
      event.stopPropagation();
      onChange('');
    }
  };

  return (
    <label className={clsx(styles.glass, styles.search)}>
      <Symbol name="magnifier" size={14} className={styles.searchSymbol} />
      <input
        ref={ref}
        type="text"
        className={styles.searchInput}
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        spellCheck={false}
        onChange={event => {
          onChange(event.currentTarget.value);
        }}
        onKeyDown={onKeyDown}
      />
      {value !== '' && (
        <button
          type="button"
          className={styles.searchClear}
          aria-label="Clear"
          tabIndex={-1}
          onClick={() => {
            onChange('');
          }}
        >
          <Symbol name="xmark-circle" size={14} />
        </button>
      )}
    </label>
  );
};
