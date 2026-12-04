import {clsx} from 'clsx';
import type {DialogWindowData} from 'common/bridge';
import {useState, useEffect, useRef, useCallback} from 'react';

import Actions from '../components/dialog/actions';
import Body from '../components/dialog/body';
import Icon from '../components/dialog/icon';

import './dialog.css';

type Size = {width: number; height: number};

let measureResolve: ((size: Size) => void) | undefined;

const Dialog = () => {
  const [data, setData] = useState<DialogWindowData>();
  const [measureSize, setMeasureSize] = useState(false);
  const [isDisabled, setIsDisabled] = useState(false);
  const container = useRef<HTMLDivElement>(null);

  const performAction = useCallback(
    async (index: number) => {
      if (isDisabled && data?.cancelId !== index) {
        return undefined;
      }

      setIsDisabled(true);
      return globalThis.rekap.dialogWindow.performAction(index);
    },
    [data, isDisabled, setIsDisabled],
  );

  useEffect(
    () =>
      globalThis.rekap.dialogWindow.onData(
        async newData =>
          new Promise<Size>(resolve => {
            setData(newData);
            setMeasureSize(true);
            measureResolve = resolve;
          }),
      ),
    [],
  );

  useEffect(() => {
    if (data) {
      setIsDisabled(false);
    }

    const cancelId = data?.cancelId;

    // The cancel button is often the first one: index 0
    if (cancelId !== undefined) {
      const handler = (event: KeyboardEvent) => {
        if (event.code === 'Escape') {
          performAction(cancelId);
        }
      };

      document.addEventListener('keydown', handler);

      return () => {
        document.removeEventListener('keydown', handler);
      };
    }

    return undefined;
  }, [data, performAction, isDisabled, setIsDisabled]);

  useEffect(() => {
    if (!(measureSize && measureResolve)) {
      return;
    }

    const {offsetWidth, offsetHeight} = container.current!;
    measureResolve({width: offsetWidth, height: offsetHeight});
    measureResolve = undefined;
    setMeasureSize(false);
    globalThis.rekap.window.ready();
  }, [measureSize]);

  if (!data) {
    return null;
  }

  return (
    <div ref={container} className={clsx('dialog-container', {measuring: measureSize})}>
      <Icon />
      <div className="dialog-content">
        <Body title={data.title} message={data.message} detail={data.detail} />
        <Actions buttons={data.buttons} performAction={performAction} defaultId={data.defaultId} />
      </div>
    </div>
  );
};

export default Dialog;
