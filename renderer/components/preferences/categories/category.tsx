import type {ReactNode} from 'react';

import styles from './category.module.css';

const Category = ({children}: {children?: ReactNode}) => <div className={styles.category}>{children}</div>;

export default Category;
