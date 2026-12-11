import {clsx} from 'clsx';
import {useRef, type ChangeEvent, type ReactNode, type TransitionEventHandler} from 'react';

import Symbol, {type SymbolName} from './symbol';

import styles from './controls.module.css';

type SwitchProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  // What it turns on, when the row it is in does not say
  label?: string;
  disabled?: boolean;
  // The change is being applied: the knob shows progress and the switch cannot be used
  loading?: boolean;
  // The knob has arrived on the other side
  onTransitionEnd?: TransitionEventHandler<HTMLSpanElement>;
};

export const Switch = ({checked, onChange, label, disabled, loading, onTransitionEnd}: SwitchProps) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    aria-busy={loading}
    className={clsx(styles.switch, {[styles.loading]: loading})}
    disabled={disabled || loading}
    onClick={() => {
      onChange(!checked);
    }}
  >
    <span className={styles.knob} onTransitionEnd={onTransitionEnd} />
  </button>
);

export type PopUpOption<Value> = {
  value: Value;
  label: string;
};

type PopUpButtonProps<Value> = {
  options: ReadonlyArray<PopUpOption<Value>>;
  value: Value | undefined;
  onChange: (value: Value) => void;
  // Shown when `value` is not one of the options
  placeholder?: string;
  // Shown when there is nothing to choose from
  emptyLabel?: string;
  label?: string;
  disabled?: boolean;
};

/**
Chooses one of several options from a native menu, like `NSPopUpButton`.
*/
export const PopUpButton = <Value,>({
  options,
  value,
  onChange,
  placeholder = 'Select',
  emptyLabel = 'No options',
  label,
  disabled,
}: PopUpButtonProps<Value>) => {
  const button = useRef<HTMLButtonElement>(null);
  const selected = options.find(option => option.value === value);

  const openMenu = () => {
    const {left, top} = button.current!.getBoundingClientRect();

    globalThis.rekap.menu.popup(
      options.map(option => ({
        label: option.label,
        type: 'radio',
        checked: option.value === value,
        click() {
          onChange(option.value);
        },
      })),
      {x: Math.round(left), y: Math.round(top)},
    );
  };

  return (
    <button
      ref={button}
      type="button"
      aria-haspopup="menu"
      aria-label={label}
      className={clsx(styles.button, styles.popUp)}
      disabled={disabled || options.length === 0}
      onClick={openMenu}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          openMenu();
        }
      }}
    >
      <span className={styles.popUpLabel}>{options.length === 0 ? emptyLabel : (selected?.label ?? placeholder)}</span>
      <Symbol name="chevron-up-down" size={14} className={styles.popUpChevron} />
    </button>
  );
};

type PushButtonProps = {
  children: ReactNode;
  onClick: () => void;
  // `prominent` is the one thing the user is most likely to do
  variant?: 'standard' | 'prominent';
  disabled?: boolean;
};

export const PushButton = ({children, onClick, variant = 'standard', disabled}: PushButtonProps) => (
  <button type="button" className={clsx(styles.button, styles[variant])} disabled={disabled} onClick={onClick}>
    {children}
  </button>
);

type IconButtonProps = {
  symbol: SymbolName;
  // Its tooltip and accessible name
  label: string;
  onClick: () => void;
  tone?: 'neutral' | 'warning';
  disabled?: boolean;
  className?: string;
};

/**
A borderless button with only a symbol, for actions inside a row.
*/
export const IconButton = ({symbol, label, onClick, tone = 'neutral', disabled, className}: IconButtonProps) => (
  <button
    type="button"
    className={clsx(styles.iconButton, styles[tone], className)}
    title={label}
    aria-label={label}
    disabled={disabled}
    onClick={event => {
      // A row that reacts to clicks itself is not clicked along with its button
      event.stopPropagation();
      onClick();
    }}
    onDoubleClick={event => {
      event.stopPropagation();
    }}
  >
    <Symbol name={symbol} />
  </button>
);

type LinkButtonProps = {
  children: ReactNode;
  onClick: () => void;
  title?: string;
};

/**
Text that does something when clicked.
*/
export const LinkButton = ({children, onClick, title}: LinkButtonProps) => (
  <button type="button" className={styles.link} title={title} onClick={onClick}>
    {children}
  </button>
);

type TextFieldProps = {
  value: string;
  onChange: (value: string) => void;
  // `number` only accepts digits and has steppers
  type?: 'text' | 'number';
  // What it is for, when the row it is in does not say
  label?: string;
  placeholder?: string;
  // The value is not accepted: the reason is shown next to the field (the `error` of its `Row`)
  invalid?: boolean;
  // `fill` takes the width it is given, `short` is for a few characters
  width?: 'fill' | 'short';
};

export const TextField = ({value, onChange, type = 'text', label, placeholder, invalid, width = 'fill'}: TextFieldProps) => (
  <input
    className={clsx(styles.textField, styles[width])}
    type={type}
    value={value}
    aria-label={label}
    aria-invalid={invalid || undefined}
    placeholder={placeholder}
    spellCheck={false}
    onChange={event => {
      onChange(event.currentTarget.value);
    }}
  />
);

const hexColor = /^#[\da-f]{6}$/i;

type ColorWellProps = {
  // `#RRGGBB`. Anything else can be typed, and is shown as it is.
  value: string;
  onChange: (value: string) => void;
  label?: string;
  invalid?: boolean;
};

/**
Chooses a colour with the system's colour panel, or by typing its hex code.
*/
export const ColorWell = ({value, onChange, label, invalid}: ColorWellProps) => {
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const color = event.currentTarget.value.toUpperCase();
    onChange(color.startsWith('#') ? color : `#${color}`);
  };

  return (
    <div className={styles.colorWell} aria-invalid={invalid || undefined}>
      <span className={styles.swatch} style={{backgroundColor: value}}>
        <input
          className={styles.swatchInput}
          type="color"
          aria-label={label}
          // The colour input only takes a complete colour
          value={hexColor.test(value) ? value : '#000000'}
          onChange={handleChange}
        />
      </span>
      <input
        className={styles.colorCode}
        type="text"
        aria-label={label && `${label} hex code`}
        value={value.startsWith('#') ? value.slice(1) : value}
        size={6}
        maxLength={7}
        spellCheck={false}
        onChange={handleChange}
        onFocus={event => {
          event.currentTarget.select();
        }}
      />
    </div>
  );
};
