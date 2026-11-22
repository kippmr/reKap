export type Debounced<Arguments extends unknown[]> = {
  (...arguments_: Arguments): void;
  // Runs the pending call, if any, right away
  flush: () => void;
  cancel: () => void;
};

// Trailing-edge debounce (the only part of lodash the renderer used)
export const debounce = <Arguments extends unknown[]>(
  function_: (...arguments_: Arguments) => void,
  wait: number,
): Debounced<Arguments> => {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let pending: Arguments | undefined;

  const run = () => {
    timeout = undefined;

    if (pending) {
      const arguments_ = pending;
      pending = undefined;
      function_(...arguments_);
    }
  };

  const debounced = ((...arguments_: Arguments) => {
    pending = arguments_;
    clearTimeout(timeout);
    timeout = setTimeout(run, wait);
  }) as Debounced<Arguments>;

  debounced.flush = () => {
    clearTimeout(timeout);
    run();
  };

  debounced.cancel = () => {
    clearTimeout(timeout);
    timeout = undefined;
    pending = undefined;
  };

  return debounced;
};
