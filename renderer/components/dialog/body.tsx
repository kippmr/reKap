import styles from './body.module.css';

type BodyProps = {
  title?: string;
  message?: string;
  detail?: string;
};

const Body = ({title, message, detail}: BodyProps) => (
  <div className={styles.container}>
    <h1 className={styles.title}>{title}</h1>
    <div className={styles.detail}>
      {detail!.split('\n').map(text => (
        <span key={text} className={styles.line}>
          {text}
        </span>
      ))}
    </div>
    {message && <p className={styles.message}>{message}</p>}
  </div>
);

export default Body;
