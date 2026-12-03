import {clsx} from 'clsx';
import Linkify from 'linkify-react';
import React, {type ReactNode} from 'react';

import {HelpIcon} from '../../../vectors';

import styles from './index.module.css';

type LinkProps = {
  href: string;
  children?: ReactNode;
};

export const Link = ({href, children}: LinkProps) => (
  <span className={styles.externalLink} onClick={() => globalThis.rekap.shell.openExternal(href)}>
    {children}
  </span>
);

// Links found in text open in the default browser, through the bridge
const renderLink = ({attributes: {href}, content}: {attributes: Record<string, any>; content: string}) => (
  <Link href={href}>{content}</Link>
);

export const linkifyOptions = {render: renderLink};

type ItemProps = {
  title?: ReactNode;
  subtitle?: string | Array<string | undefined>;
  experimental?: boolean;
  tooltip?: string;
  children?: ReactNode;
  id?: string;
  vertical?: boolean;
  errors?: string[];
  onSubtitleClick?: () => void;
  warning?: ReactNode;
  onClick?: () => void;
  last?: boolean;
  parentItem?: boolean;
  small?: boolean;
  help?: string;
};

export default class Item extends React.Component<ItemProps> {
  static defaultProps = {
    subtitle: [],
    errors: [],
  };

  override render() {
    const {
      title,
      subtitle,
      experimental,
      tooltip,
      children,
      id,
      vertical,
      errors,
      onSubtitleClick,
      warning,
      onClick,
      last,
      parentItem,
      small,
      help,
    } = this.props;

    const subtitleArray = Array.isArray(subtitle) ? subtitle : [subtitle];

    const className = clsx(styles.title, {[styles.experimental]: experimental});
    const containerClassName = clsx(styles.container, {
      [styles.small]: small || onClick,
      [styles.last]: last,
      [styles.parent]: parentItem,
    });
    const subtitleClassName = clsx(styles.subtitle, {
      [styles.clickable]: onClick,
      [styles.link]: Boolean(onSubtitleClick),
    });

    return (
      <div className={containerClassName} onClick={onClick}>
        <div className={clsx(styles.item, {[styles.vertical]: vertical})} id={id}>
          {warning}
          <div className={styles.content}>
            <div className={className}>
              {title}
              {help && (
                <div className={styles.help} title={help}>
                  <HelpIcon hoverFill="var(--icon-color)" size="16px" />
                </div>
              )}
            </div>
            <div className={subtitleClassName} title={tooltip} onClick={onSubtitleClick}>
              {subtitleArray.map(s => (
                <div key={s}>
                  <Linkify options={linkifyOptions}>{s}</Linkify>
                </div>
              ))}
            </div>
          </div>
          <div className={styles.input}>{children}</div>
        </div>
        {errors && errors.length > 0 && (
          <div className={styles.errors}>
            {errors.map(error => (
              <div key={error}>{error}</div>
            ))}
          </div>
        )}
      </div>
    );
  }
}
