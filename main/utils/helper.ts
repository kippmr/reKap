import {spawn, execFile, type ChildProcessWithoutNullStreams} from 'node:child_process';
import {EventEmitter} from 'node:events';
import process from 'node:process';
import readline from 'node:readline';

import {getBundledBinaryPath} from './bundled-binary';

// Typed client for the native `rekap-helper` executable. See native/README.md for the contract.

export type HelperErrorCode =
  | 'usage'
  | 'not-found'
  | 'screen-permission'
  | 'microphone-permission'
  | 'encoder'
  | 'unsupported'
  | 'io'
  | 'system'
  // Not emitted by the helper: it could not be spawned, crashed or produced no result
  | 'helper'
  // Not emitted by the helper: it did not report what `waitForWithin` was waiting for in time
  | 'timeout';

export class HelperError extends Error {
  readonly code: HelperErrorCode;
  readonly domain?: string;
  readonly errorCode?: number;
  // Set when a failed recording still left a (finalized) file behind
  readonly path?: string;

  constructor(event: {
    code?: string;
    message?: string;
    domain?: string;
    errorCode?: number;
    path?: string | undefined;
    [key: string]: unknown;
  }) {
    super(event.message ?? 'rekap-helper failed');
    this.name = 'HelperError';
    this.code = (event.code ?? 'helper') as HelperErrorCode;
    this.domain = event.domain;
    this.errorCode = event.errorCode;
    this.path = event.path ?? undefined;
  }
}

let cachedHelperPath: string | undefined;

// Resolved once: spawning the process should be the only latency when a recording starts.
export const getHelperPath = () => {
  // `pnpm build:native` copies the binary to native/bin
  cachedHelperPath ??= process.env.REKAP_HELPER_PATH ?? getBundledBinaryPath('rekap-helper', 'native');

  return cachedHelperPath;
};

const parseLine = (line: string): Record<string, any> | undefined => {
  const trimmed = line.trim();

  if (!trimmed.startsWith('{')) {
    return undefined;
  }

  try {
    return JSON.parse(trimmed) as Record<string, any>;
  } catch {
    return undefined;
  }
};

const lastLines = (text: string, count = 5) => text.trim().split('\n').slice(-count).join('\n');

/**
Run a one-shot helper command and return its JSON result (the last line of stdout).
*/
export const runJson = async <Result = Record<string, unknown>>(
  arguments_: string[],
  {signal}: {signal?: AbortSignal} = {},
): Promise<Result> =>
  new Promise<Result>((resolve, reject) => {
    execFile(getHelperPath(), arguments_, {maxBuffer: 64 * 1024 * 1024, signal}, (error, stdout, stderr) => {
      const result = stdout
        .trim()
        .split('\n')
        .map(line => parseLine(line))
        .findLast(Boolean);

      if (result?.event === 'error') {
        reject(new HelperError(result));
        return;
      }

      if (error || !result) {
        reject(
          new HelperError({
            message: lastLines(stderr) || error?.message || `rekap-helper ${arguments_[0]} returned no result`,
          }),
        );
        return;
      }

      resolve(result as Result);
    });
  });

export type HelperEvent = {
  event: string;
  [key: string]: any;
};

/**
A long-lived helper process (`record`, `export`) that reports JSON-line events on stdout and takes
commands on stdin.

Emits `event` for every JSON line and `exit` once the process is gone.
*/
export class HelperProcess extends EventEmitter<{
  event: [HelperEvent];
  exit: [number | undefined];
}> {
  readonly child: ChildProcessWithoutNullStreams;
  hasExited = false;
  private stderr = '';
  private spawnError?: Error;

  constructor(arguments_: string[]) {
    super();

    this.child = spawn(getHelperPath(), arguments_, {stdio: ['pipe', 'pipe', 'pipe']});

    readline.createInterface({input: this.child.stdout}).on('line', line => {
      const event = parseLine(line);

      if (typeof event?.event === 'string') {
        this.emit('event', event as HelperEvent);
      }
    });

    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-4096);
    });

    // An EPIPE on stdin just means the helper is already gone; `exit` reports that
    this.child.stdin.on('error', () => {});

    this.child.on('error', error => {
      this.spawnError = error;
      this.finish(undefined);
    });

    this.child.on('close', code => {
      this.finish(code ?? undefined);
    });
  }

  /**
  Write a control command (`pause`, `resume`, `stop`) to the helper's stdin.
  */
  send(command: string) {
    if (!this.hasExited && this.child.stdin.writable) {
      this.child.stdin.write(`${command}\n`);
    }
  }

  /**
  Resolve with the first event named in `names`. Rejects with a `HelperError` if the helper
  reports an error or exits first.
  */
  async waitFor<T extends HelperEvent = HelperEvent>(...names: string[]): Promise<T> {
    return this.wait<T>(names);
  }

  /**
  Like `waitFor`, but also rejects (with the code `timeout`) when nothing happened after `timeout` milliseconds.
  */
  async waitForWithin<T extends HelperEvent = HelperEvent>(timeout: number, ...names: string[]): Promise<T> {
    return this.wait<T>(names, timeout);
  }

  kill(signal: NodeJS.Signals = 'SIGTERM') {
    if (!this.hasExited) {
      this.child.kill(signal);
    }
  }

  /**
  Ask the helper to quit and resolve once it is gone. It is killed if it has not quit after `grace` milliseconds.
  */
  async terminate(grace = 5000) {
    if (this.hasExited) {
      return;
    }

    await new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        this.kill('SIGKILL');
      }, grace);

      this.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });

      this.kill();
    });
  }

  private async wait<T extends HelperEvent>(names: string[], timeout?: number): Promise<T> {
    if (this.hasExited) {
      throw this.exitError();
    }

    return new Promise<T>((resolve, reject) => {
      const timer =
        timeout === undefined
          ? undefined
          : setTimeout(() => {
              cleanup();
              reject(
                new HelperError({
                  code: 'timeout',
                  message: `rekap-helper did not report “${names.join('” or “')}” in time`,
                }),
              );
            }, timeout);

      const cleanup = () => {
        clearTimeout(timer);
        this.off('event', onEvent);
        this.off('exit', onExit);
      };

      const onEvent = (event: HelperEvent) => {
        if (names.includes(event.event)) {
          cleanup();
          resolve(event as T);
        } else if (event.event === 'error') {
          cleanup();
          reject(new HelperError(event));
        }
      };

      const onExit = () => {
        cleanup();
        reject(this.exitError());
      };

      this.on('event', onEvent);
      this.on('exit', onExit);
    });
  }

  private finish(code: number | undefined) {
    if (this.hasExited) {
      return;
    }

    this.hasExited = true;
    this.emit('exit', code);
  }

  private exitError() {
    return new HelperError({
      message: this.spawnError?.message ?? (lastLines(this.stderr) || 'rekap-helper exited unexpectedly'),
    });
  }
}

export type ExportOptions = {
  start?: number;
  end?: number;
  width?: number;
  height?: number;
  fps?: number;
  codec?: 'h264' | 'hevc';
  bitrate?: number;
  quality?: number;
  mute?: boolean;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
};

export type ExportResult = {
  path: string;
  mode: 'passthrough' | 'transcode';
  codec: string;
  duration: number;
  fileSize: number;
  fps: number;
  width: number;
  height: number;
};

/**
`rekap-helper export`: trim, scale, re-encode or (when nothing needs to change) remux a movie.
*/
export const exportVideo = async (
  inputPath: string,
  outputPath: string,
  options: ExportOptions = {},
): Promise<ExportResult> => {
  const {onProgress, signal, mute, ...flags} = options;
  const arguments_ = ['export', inputPath, outputPath];

  for (const [name, value] of Object.entries(flags)) {
    if (value !== undefined) {
      arguments_.push(`--${name}`, String(value));
    }
  }

  if (mute) {
    arguments_.push('--mute');
  }

  signal?.throwIfAborted();
  const helper = new HelperProcess(arguments_);
  const abort = () => {
    helper.kill();
  };

  signal?.addEventListener('abort', abort, {once: true});

  if (onProgress) {
    helper.on('event', event => {
      if (event.event === 'progress') {
        onProgress(event.fraction as number);
      }
    });
  }

  try {
    return (await helper.waitFor('done')) as unknown as ExportResult;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
};
