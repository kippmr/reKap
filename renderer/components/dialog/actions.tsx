import type {DialogWindowData} from 'common/bridge';
import {useState, useEffect, useRef} from 'react';

import styles from './actions.module.css';

type ActionsProps = {
  buttons: DialogWindowData['buttons'];
  performAction: (index: number) => unknown;
  defaultId?: number;
};

const Actions = ({buttons, performAction, defaultId}: ActionsProps) => {
  const [activeButton, setActiveButton] = useState<number>();
  const defaultButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setActiveButton(undefined);
    if (defaultButton.current) {
      defaultButton.current.focus();
    }
  }, [buttons]);

  const action = async (index: number) => {
    setActiveButton(index);
    performAction(index);
  };

  return (
    <div className={styles.container}>
      {buttons.map((button, index) => (
        <button
          ref={index === defaultId ? defaultButton : undefined}
          key={button.label}
          type="button"
          className={styles.button}
          disabled={index === activeButton}
          onClick={async () => action(index)}
        >
          {index === activeButton ? button.activeLabel || button.label : button.label}
        </button>
      ))}
    </div>
  );
};

export default Actions;
