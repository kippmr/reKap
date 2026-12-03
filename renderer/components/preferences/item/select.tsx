import {clsx} from 'clsx';
import React from 'react';

import {handleKeyboardActivation} from '../../../utils/inputs';
import {DropdownArrowIcon} from '../../../vectors';

import styles from './select.module.css';

type SelectOption<Value> = {
  label: string;
  value: Value;
};

type SelectProps<Value> = {
  options: Array<SelectOption<Value>>;
  selected?: Value;
  placeholder: string;
  noOptionsMessage: string;
  tabIndex?: number;
  full?: boolean;
  onSelect: (value: Value) => void;
};

export default class Select<Value = unknown> extends React.Component<SelectProps<Value>> {
  static defaultProps = {
    options: [],
    placeholder: 'Select',
    noOptionsMessage: 'No options',
  };

  private readonly select = React.createRef<HTMLDivElement>();

  handleClick = () => {
    const {options, selected, onSelect} = this.props;

    if (options.length > 0) {
      const boundingRect = this.select.current!.getBoundingClientRect();

      globalThis.rekap.menu.popup(
        options.map(option => ({
          label: option.label,
          type: 'radio',
          checked: option.value === selected,
          click: () => onSelect(option.value),
        })),
        {
          x: Math.round(boundingRect.left),
          y: Math.round(boundingRect.top),
        },
      );
    }
  };

  override render() {
    const {options, selected, placeholder, noOptionsMessage, tabIndex, full} = this.props;

    const selectedLabel =
      options.length === 0
        ? noOptionsMessage
        : selected === undefined
          ? placeholder
          : (options.find(option => option.value === selected)?.label ?? placeholder);

    return (
      <div
        ref={this.select}
        tabIndex={tabIndex}
        className={clsx(styles.select, {[styles.full]: full})}
        onClick={this.handleClick}
        onKeyDown={handleKeyboardActivation(this.handleClick, {isMenu: true})}
      >
        <span className={styles.label}>{selectedLabel}</span>
        <div className={styles.dropdown}>
          <DropdownArrowIcon size="15px" />
        </div>
      </div>
    );
  }
}
