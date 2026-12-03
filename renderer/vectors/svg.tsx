import {clsx} from 'clsx';
import type {CSSProperties, FunctionComponent, ReactNode, SyntheticEvent} from 'react';

import {handleKeyboardActivation} from '../utils/inputs';

import styles from './svg.module.css';

const defaultProps = {
  fill: 'var(--icon-color)',
  activeFill: 'var(--rekap)',
  hoverFill: 'var(--icon-hover-color)',
  size: '24px',
  active: false,
  viewBox: '0 0 24 24',
  tabIndex: -1,
} satisfies SvgProps;

const stopPropagation = (event: SyntheticEvent) => {
  event.stopPropagation();
};

const Svg: FunctionComponent<SvgProps> = props => {
  const {fill, size, activeFill, hoverFill, active, onClick, children, viewBox, shadow, tabIndex, isMenu} = {
    ...defaultProps,
    ...props,
  };

  return (
    <div
      className={styles.wrapper}
      style={
        {
          '--svg-fill': fill,
          '--svg-size': size,
          '--svg-hover-fill': hoverFill,
          '--svg-active-fill': activeFill,
        } as CSSProperties
      }
      tabIndex={tabIndex}
      onKeyDown={tabIndex >= 0 ? handleKeyboardActivation(onClick, {isMenu}) : undefined}
    >
      <svg
        viewBox={viewBox}
        className={clsx(styles.icon, {[styles.active]: active, [styles.shadow]: shadow})}
        onClick={onClick}
        onMouseDown={stopPropagation}
        onPointerDown={stopPropagation}
      >
        {children}
      </svg>
    </div>
  );
};

export type SvgProps = {
  fill?: string;
  size?: string;
  activeFill?: string;
  hoverFill?: string;
  active?: boolean;
  viewBox?: string;
  onClick?: () => void;
  shadow?: boolean;
  tabIndex?: number;
  isMenu?: boolean;
  children?: ReactNode;
};

export default Svg;
