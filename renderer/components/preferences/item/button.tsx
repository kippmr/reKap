import styles from './button.module.css';

type ButtonProps = {
  title: string;
  onClick: () => void;
  tabIndex?: number;
};

const Button = ({title, onClick, tabIndex}: ButtonProps) => (
  <button type="button" className={styles.button} tabIndex={tabIndex} onClick={onClick}>
    {title}
  </button>
);

export default Button;
