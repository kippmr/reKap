import {clsx} from 'clsx';
import type {MenuItemTemplate} from 'common/bridge';
import {useRef, type SyntheticEvent} from 'react';

import {DropdownArrowIcon, CancelIcon} from '../../../vectors';

import styles from './select.module.css';

export type Option<T> = {
  label: string;
  value: T;
  subMenu?: Array<Option<T>>;
  type?: MenuItemTemplate['type'];
  checked?: boolean;
  click?: () => void;
  separator?: false;
  // Image data URL, main draws it at 16x16
  icon?: string;
};

export type Separator = {
  value: never;
  label: never;
  subMenu: never;
  type: never;
  checked: never;
  icon: never;
  separator: true;
};

type Props<T> = {
  value?: T;
  options: Array<Option<T> | Separator>;
  onChange: (newValue: T | undefined) => void;
  clearable?: boolean;
  customLabel?: string;
};

// eslint-disable-next-line @typescript-eslint/comma-dangle
const Select = <T,>(props: Props<T>) => {
  const select = useRef<HTMLDivElement>(null);
  const {options, value} = props;

  const selectedOption = options.find(opt => opt.value === value);
  const selectedLabel = props.customLabel ?? selectedOption?.label;
  const clearable = props.clearable && selectedOption;

  const handleClick = () => {
    if (options.length === 0 || !select.current) {
      return;
    }

    const boundingRect = select.current.getBoundingClientRect();

    const convertToMenuTemplate = (option: Option<T> | Separator): MenuItemTemplate => {
      if (option.separator) {
        return {type: 'separator'};
      }

      if (option.subMenu) {
        return {
          label: option.label,
          submenu: option.subMenu.map(opt => convertToMenuTemplate(opt)),
          checked: option.checked,
        };
      }

      return {
        label: option.label,
        type: option.type ?? 'checkbox',
        checked: option.checked ?? option.value === value,
        click:
          option.click ??
          (() => {
            props.onChange(option.value);
          }),
        icon: option.icon,
      };
    };

    globalThis.rekap.menu.popup(
      options.map(opt => convertToMenuTemplate(opt)),
      {
        x: Math.round(boundingRect.left),
        y: Math.round(boundingRect.top),
      },
    );
  };

  const handleDropdownClick = (event: SyntheticEvent) => {
    if (!clearable) {
      return;
    }

    event.stopPropagation();
    props.onChange(undefined);
  };

  return (
    <div ref={select} className={styles.container} onClick={handleClick}>
      <div className={styles.label}>{selectedLabel}</div>
      <div className={clsx(styles.dropdown, clearable && styles.clearable)} onClick={handleDropdownClick}>
        {clearable ? <CancelIcon size="16px" /> : <DropdownArrowIcon />}
      </div>
    </div>
  );
};

export default Select;
