import React, {type ChangeEvent, type InputHTMLAttributes, type KeyboardEvent} from 'react';

import {handleInputKeyPress} from '../utils/inputs';

export type NumberInputEvent = ChangeEvent<HTMLInputElement> | KeyboardEvent<HTMLInputElement>;

type KeyboardNumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'min' | 'max' | 'type'> & {
  onChange: (event: NumberInputEvent, options?: {ignoreEmpty?: boolean}) => void;
  min: number;
  max: number;
};

export default class KeyboardNumberInput extends React.Component<KeyboardNumberInputProps> {
  inputRef = React.createRef<HTMLInputElement>();

  getRef = () => this.inputRef;

  override render() {
    const {onChange, min, max, ...rest} = this.props;

    return (
      <input
        {...rest}
        ref={this.inputRef}
        type="text"
        onChange={onChange}
        onKeyDown={handleInputKeyPress(onChange, min, max)}
      />
    );
  }
}
