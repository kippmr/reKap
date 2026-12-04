import {clsx} from 'clsx';
import type {MenuItemTemplate, MenuPosition} from 'common/bridge';
import {type FunctionComponent, useRef} from 'react';
import type {SvgProps} from 'vectors/svg';

import styles from './icon-menu.module.css';

type MenuProps =
  | {
      onOpen: (position: Required<MenuPosition>) => void;
    }
  | {
      template: MenuItemTemplate[];
    };

type IconMenuProps = SvgProps &
  MenuProps & {
    icon: FunctionComponent<SvgProps>;
    fillParent?: boolean;
  };

const IconMenu: FunctionComponent<IconMenuProps> = props => {
  const {icon: Icon, fillParent, ...iconProps} = props;
  const container = useRef<HTMLDivElement>(null);

  const openMenu = () => {
    const icon = container.current?.children[0];

    if (!icon) {
      return;
    }

    const {bottom, left} = icon.getBoundingClientRect();
    const position = {
      x: Math.round(left),
      y: Math.round(bottom),
    };

    if ('onOpen' in props) {
      props.onOpen(position);
    } else {
      globalThis.rekap.menu.popup(props.template, position);
    }
  };

  return (
    <div
      ref={container}
      role="button"
      className={clsx(styles.iconMenu, {[styles.fillParent]: fillParent})}
      onClick={openMenu}
    >
      <Icon {...iconProps} />
    </div>
  );
};

export default IconMenu;
