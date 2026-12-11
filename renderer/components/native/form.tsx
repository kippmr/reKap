import {clsx} from 'clsx';
import type {ReactNode} from 'react';

import styles from './form.module.css';

type FormProps = {
  // What the form is for, in a few lines above its sections
  introduction?: ReactNode;
  children?: ReactNode;
};

/**
The content of a `NativeWindow` or `Sheet`: a centred column of `Section`s.
*/
export const Form = ({introduction, children}: FormProps) => (
  <div className={styles.form}>
    {introduction && <p className={styles.introduction}>{introduction}</p>}
    {children}
  </div>
);

type SectionProps = {
  // Above the group, in small type
  title?: string;
  // Something at the trailing end of the title line (a count, an action)
  accessory?: ReactNode;
  // Explains the group, below it
  footer?: ReactNode;
  // Rows: `Row`s, or anything else that should be one line of the group
  children?: ReactNode;
};

/**
A titled group of rows in one rounded box, separated by hairlines.
*/
export const Section = ({title, accessory, footer, children}: SectionProps) => (
  <section className={styles.section}>
    {(title !== undefined || accessory) && (
      <header className={styles.sectionHeader}>
        <h2 className={styles.sectionTitle}>{title}</h2>
        {accessory}
      </header>
    )}
    <div className={styles.group}>{children}</div>
    {footer && <footer className={styles.sectionFooter}>{footer}</footer>}
  </section>
);

type RowProps = {
  label: ReactNode;
  // Explains the setting, under its label
  description?: ReactNode;
  // Something wrong with the setting, under its description
  error?: ReactNode;
  // Before the label (a status symbol)
  leading?: ReactNode;
  // The control(s), at the trailing edge
  children?: ReactNode;
  // A setting that depends on the row above it
  indented?: boolean;
  // The control goes under the label and takes the width of the row (a text field)
  stacked?: boolean;
  // Dimmed: the setting does not apply right now
  disabled?: boolean;
  // Identifies the row for scrolling to it (`data-row`)
  name?: string;
};

/**
One setting: what it is on the left, its control on the right.
*/
export const Row = ({label, description, error, leading, children, indented, stacked, disabled, name}: RowProps) => (
  <div
    className={clsx(styles.row, {[styles.indented]: indented, [styles.stacked]: stacked, [styles.disabled]: disabled})}
    data-row={name}
  >
    {leading && <div className={styles.rowLeading}>{leading}</div>}
    <div className={styles.rowText}>
      <div className={styles.rowLabel}>{label}</div>
      {description && <div className={styles.rowDescription}>{description}</div>}
      {error && <div className={styles.rowError}>{error}</div>}
    </div>
    {children && <div className={styles.rowControl}>{children}</div>}
  </div>
);
