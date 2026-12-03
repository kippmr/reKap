import type {CreateExportOptions} from 'common/types';
import {createContext, type PropsWithChildren, useContext, useMemo, useState} from 'react';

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

  const value = useMemo(
    () => ({
      conversionId,
      setConversionId(id: string) {
        savedConversionId ||= id;
        setConversionId(id || savedConversionId);
      },
      async startConversion(options: CreateExportOptions) {
        const id = await globalThis.rekap.exports.create(options);
        setConversionId(id);
      },
    }),
    [conversionId],
  );

  return <ConversionIdContext.Provider value={value}>{props.children}</ConversionIdContext.Provider>;
};

const useConversionIdContext = () => useContext(ConversionIdContext);

export default useConversionIdContext;
