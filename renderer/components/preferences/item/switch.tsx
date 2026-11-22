import {clsx} from 'clsx';
import React, {type TransitionEventHandler} from 'react';

import {handleKeyboardActivation} from '../../../utils/inputs';
import {SpinnerIcon} from '../../../vectors';

import styles from './switch.module.css';

type SwitchProps = {
  checked?: boolean;
  onClick?: (event?: unknown) => void;
  disabled?: boolean;
  loading?: boolean;
  onTransitionEnd?: TransitionEventHandler<HTMLDivElement>;
  tabIndex?: number;
};

export default class Switch extends React.Component<SwitchProps> {
  override render() {
    const {checked, onClick, disabled, loading, onTransitionEnd, tabIndex} = this.props;
    const className = clsx(styles.switch, {
      [styles.checked]: checked,
      [styles.disabled]: disabled,
      [styles.loading]: loading,
    });

    return (
      <div
        tabIndex={disabled ? -1 : tabIndex}
        className={className}
        onClick={disabled ? undefined : onClick}
        onKeyDown={disabled ? undefined : handleKeyboardActivation(onClick)}
      >
        <div className={styles.toggle} onTransitionEnd={onTransitionEnd}>
          {loading && <SpinnerIcon />}
        </div>
      </div>
    );
  }
}
