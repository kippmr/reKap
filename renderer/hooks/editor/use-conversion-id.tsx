import type {CreateExportOptions} from 'common/types';
import {createContext, type PropsWithChildren, useContext, useMemo, useRef, useState} from 'react';

type ConversionIdContextValue = {
  conversionId: string | undefined;
  setConversionId: (id: string) => void;
  startConversion: (options: CreateExportOptions) => Promise<void>;
};

const ConversionIdContext = createContext<ConversionIdContextValue>({
  conversionId: undefined,
  setConversionId() {},
  async startConversion() {},
});

let savedConversionId: string | undefined;

export const ConversionIdContextProvider = (props: PropsWithChildren) => {
  const [conversionId, setConversionId] = useState<string>();
  const isStarting = useRef(false);

  const value = useMemo(
    () => ({
      conversionId,
      setConversionId(id: string) {
        savedConversionId ||= id;
        const newId = id || savedConversionId;
        isStarting.current = Boolean(newId);
        setConversionId(newId);
      },
      async startConversion(options: CreateExportOptions) {
        // The Convert button stays clickable until the conversion view has faded in: one export per conversion
        if (isStarting.current) {
          return;
        }

        isStarting.current = true;
        let id: string | undefined;

        try {
          id = await globalThis.rekap.exports.create(options);
          setConversionId(id);
        } finally {
          // Stays set while a conversion is shown: going back to the editor clears it (`setConversionId`)
          isStarting.current = Boolean(id);
        }
      },
    }),
    [conversionId],
  );

  return <ConversionIdContext.Provider value={value}>{props.children}</ConversionIdContext.Provider>;
};

const useConversionIdContext = () => useContext(ConversionIdContext);

export default useConversionIdContext;
