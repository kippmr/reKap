// Cancellation is signal based (`AbortController`/`AbortSignal`) everywhere inside the app.
// `cancelable()` is only for the edges where something holds on to a promise and wants to cancel
// it later: plugins (`context.convert()`) and `Conversion`.

export class CancelError extends Error {
  readonly isCanceled = true;

  constructor(reason = 'Promise was canceled', options?: ErrorOptions) {
    super(reason, options);
    this.name = 'CancelError';
  }
}

export type CancelablePromise<T> = Promise<T> & {
  cancel: (reason?: string) => void;
  readonly isCanceled: boolean;
};

export const isCancelError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as {isCanceled?: unknown}).isCanceled === true;

const toCancelError = (reason: unknown) =>
  isCancelError(reason) ? (reason as Error) : new CancelError(undefined, {cause: reason});

/**
The error to throw for an aborted signal: always one with `isCanceled: true`, whatever the signal was aborted with.
*/
export const cancelReason = (signal: AbortSignal) => toCancelError(signal.reason);

export const throwIfCanceled = (signal?: AbortSignal) => {
  if (signal?.aborted) {
    throw cancelReason(signal);
  }
};

/**
Runs `run` with a signal that is aborted when `.cancel()` is called on the returned promise (or when `parent` is aborted).

The promise rejects with a `CancelError` (`error.isCanceled === true`) as soon as it is canceled, without waiting for `run` to wind down.
*/
export const cancelable = <T>(
  run: (signal: AbortSignal) => PromiseLike<T> | T,
  parent?: AbortSignal,
): CancelablePromise<T> => {
  const controller = new AbortController();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  const {promise, resolve, reject} = Promise.withResolvers<T>();
  let isSettled = false;
  let isCanceled = false;

  const settle = () => {
    isSettled = true;
    signal.removeEventListener('abort', onAbort);
  };

  const onAbort = () => {
    settle();
    reject(cancelReason(signal));
  };

  if (signal.aborted) {
    onAbort();
  } else {
    signal.addEventListener('abort', onAbort, {once: true});

    (async () => {
      try {
        const value = await run(signal);

        if (!isSettled) {
          settle();
          resolve(value);
        }
      } catch (error) {
        if (!isSettled) {
          settle();
          reject(error);
        }
      }
    })();
  }

  return Object.defineProperties(promise, {
    cancel: {
      value(reason?: string) {
        if (!isSettled) {
          isCanceled = true;
          controller.abort(new CancelError(reason));
        }
      },
    },
    isCanceled: {
      get: () => isCanceled,
    },
  }) as CancelablePromise<T>;
};
