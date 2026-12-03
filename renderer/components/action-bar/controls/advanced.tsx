import {clsx} from 'clsx';
import React, {type FocusEvent, type SyntheticEvent} from 'react';

import {connect, ActionBarContainer, CropperContainer} from '../../../containers';
import type {ActionBarState} from '../../../containers/action-bar';
import type {CropperState} from '../../../containers/cropper';
import {
  handleWidthInput,
  handleHeightInput,
  buildAspectRatioMenu,
  minHeight,
  minWidth,
  handleKeyboardActivation,
} from '../../../utils/inputs';
import {SwapIcon, BackIcon, LinkIcon, DropdownArrowIcon} from '../../../vectors';
import KeyboardNumberInput, {type NumberInputEvent} from '../../keyboard-number-input';

import styles from './advanced.module.css';

const stopPropagation = (event: SyntheticEvent) => {
  event.stopPropagation();
};

type LeftProps = {
  advanced?: boolean;
  ratio?: number[];
  ratioLocked?: boolean;
  isResizing?: boolean;
  toggleAdvanced: () => void;
  toggleRatioLock: (ratioLocked?: boolean) => void;
  setRatio: (ratio: number[]) => void;
};

class Left extends React.Component<LeftProps> {
  select = React.createRef<HTMLDivElement>();

  openMenu = () => {
    const {ratio = [], setRatio} = this.props;
    const {top, left} = this.select.current!.getBoundingClientRect();

    globalThis.rekap.menu.popup(buildAspectRatioMenu({setRatio, ratio}), {
      x: Math.round(left),
      y: Math.round(top) + 6,
    });
  };

  override render() {
    const {advanced, toggleAdvanced, toggleRatioLock, ratioLocked, ratio = []} = this.props;

    return (
      <div className={styles.advanced}>
        <div className={styles.back}>
          <BackIcon tabIndex={advanced ? 0 : -1} onClick={toggleAdvanced} />
        </div>
        <div
          ref={this.select}
          className={styles.select}
          tabIndex={advanced ? 0 : -1}
          onClick={this.openMenu}
          onPointerDown={stopPropagation}
          onKeyDown={handleKeyboardActivation(this.openMenu, {isMenu: true})}
        >
          <span className={styles.ratio}>
            {ratio[0]}:{ratio[1]}
          </span>
          <DropdownArrowIcon size="18px" />
        </div>
        <div
          className={clsx(styles.link, {[styles.locked]: ratioLocked})}
          tabIndex={advanced ? 0 : -1}
          onKeyPress={handleKeyboardActivation(() => {
            toggleRatioLock();
          })}
        >
          <LinkIcon
            active={ratioLocked}
            onClick={() => {
              toggleRatioLock();
            }}
          />
        </div>
      </div>
    );
  }
}

type RightProps = {
  screenWidth: number;
  screenHeight: number;
  bounds: {x?: number; y?: number; width?: number; height?: number};
  width: string;
  height: string;
  ratio: number[];
  ratioLocked?: boolean;
  advanced?: boolean;
  setBounds: CropperContainer['setBounds'];
  swapDimensions: () => void;
  setWidth: (width: string) => void;
  setHeight: (height: string) => void;
};

class Right extends React.Component<RightProps> {
  widthInput = React.createRef<KeyboardNumberInput>();
  heightInput = React.createRef<KeyboardNumberInput>();

  onWidthChange = (
    event: NumberInputEvent | FocusEvent<HTMLInputElement>,
    {ignoreEmpty}: {ignoreEmpty?: boolean} = {},
  ) => {
    const {bounds, height, setBounds, ratioLocked, ratio, setWidth} = this.props;
    const {value} = event.currentTarget;
    const {heightInput, widthInput} = this;

    setWidth(value);
    handleWidthInput({
      bounds,
      height,
      setBounds,
      ratioLocked,
      ratio,
      value,
      widthInput: widthInput.current!.getRef(),
      heightInput: heightInput.current!.getRef(),
      ignoreEmpty,
    });
  };

  onHeightChange = (
    event: NumberInputEvent | FocusEvent<HTMLInputElement>,
    {ignoreEmpty}: {ignoreEmpty?: boolean} = {},
  ) => {
    const {bounds, width, setBounds, ratioLocked, ratio, setHeight} = this.props;
    const {value} = event.currentTarget;
    const {heightInput, widthInput} = this;

    setHeight(value);
    handleHeightInput({
      bounds,
      width,
      setBounds,
      ratioLocked,
      ratio,
      value,
      widthInput: widthInput.current!.getRef(),
      heightInput: heightInput.current!.getRef(),
      ignoreEmpty,
    });
  };

  onWidthBlur = (event: FocusEvent<HTMLInputElement>) => {
    this.onWidthChange(event, {ignoreEmpty: false});
    handleWidthInput.flush();
  };

  onHeightBlur = (event: FocusEvent<HTMLInputElement>) => {
    this.onHeightChange(event, {ignoreEmpty: false});
    handleHeightInput.flush();
  };

  override render() {
    const {swapDimensions, width, height, screenWidth, screenHeight, advanced} = this.props;

    return (
      <div className={styles.advanced}>
        <KeyboardNumberInput
          ref={this.widthInput}
          className={styles.keyboardInput}
          name="width"
          size={5}
          min={minWidth}
          max={screenWidth}
          maxLength={5}
          value={width}
          tabIndex={advanced ? 0 : -1}
          onChange={this.onWidthChange}
          onBlur={this.onWidthBlur}
          onPointerDown={stopPropagation}
        />
        <div className={styles.swap} tabIndex={advanced ? 0 : -1} onKeyPress={handleKeyboardActivation(swapDimensions)}>
          <SwapIcon onClick={swapDimensions} />
        </div>
        <KeyboardNumberInput
          ref={this.heightInput}
          className={styles.keyboardInput}
          name="height"
          size={5}
          min={minHeight}
          max={screenHeight}
          maxLength={5}
          value={height}
          tabIndex={advanced ? 0 : -1}
          onChange={this.onHeightChange}
          onBlur={this.onHeightBlur}
          onPointerDown={stopPropagation}
        />
      </div>
    );
  }
}

const AdvancedControls = {
  Left: connect(
    [ActionBarContainer, CropperContainer],
    ({ratioLocked, advanced}: ActionBarState, {ratio, isResizing}: CropperState) => ({
      advanced,
      ratio,
      ratioLocked,
      isResizing,
    }),
    ({toggleAdvanced, toggleRatioLock}: ActionBarContainer, {setRatio}: CropperContainer) => ({
      toggleAdvanced,
      toggleRatioLock,
      setRatio,
    }),
  )(Left),
  Right: connect(
    [CropperContainer, ActionBarContainer],
    (
      {x, y, ratio, width, height, screenWidth, screenHeight}: CropperState,
      {cropperWidth, cropperHeight, ratioLocked, advanced}: ActionBarState,
    ) => ({
      screenHeight,
      screenWidth,
      bounds: {
        x,
        y,
        width,
        height,
      },
      width: cropperWidth,
      height: cropperHeight,
      ratio,
      ratioLocked,
      advanced,
    }),
    ({setBounds, swapDimensions}: CropperContainer, {setWidth, setHeight}: ActionBarContainer) => ({
      setBounds,
      swapDimensions,
      setWidth,
      setHeight,
    }),
  )(Right),
};

export default AdvancedControls;
