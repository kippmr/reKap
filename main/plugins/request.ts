import {EventEmitter} from 'node:events';
import {PassThrough, Readable} from 'node:stream';

import {net} from 'electron';

// `context.request()` used to be a thin wrapper around `got` 9. This keeps the part of that API
// plugins actually use, on top of fetch: `request(url, {method, headers, body, json, form, query,
// auth, encoding: null, timeout, throwHttpErrors})` resolving to `{body, statusCode, headers}`,
// with `.cancel()` and `.on('uploadProgress')`.
// fetch cannot observe upload progress, so `uploadProgress` only reports completion.

export type RequestOptions = {
  method?: string;
  headers?: Record<string, string | undefined>;
  // A string, Buffer, plain object (with `json: true` or `form: true`) or a stream such as a
  // `form-data` instance
  body?: unknown;
  // Send a plain-object body as JSON and parse the response as JSON
  json?: boolean;
  // Send a plain-object body URL encoded
  form?: boolean;
  query?: Record<string, string> | string;
  searchParams?: Record<string, string> | string;
  // `user:password`, sent as basic authentication
  auth?: string;
  // `null` resolves with a Buffer body instead of a string
  encoding?: string | null;
  // Milliseconds for the whole request, as a number or as got's `{request}`
  timeout?: number | {request?: number};
  // `false` resolves instead of rejecting on a non-2xx status
  throwHttpErrors?: boolean;
};

export type RequestResponse<Body = any> = {
  body: Body;
  statusCode: number;
  statusMessage: string;
  headers: Record<string, string>;
  url: string;
};

export type PluginRequest<Body = any> = Promise<RequestResponse<Body>> & {
  cancel: () => void;
  on: (event: string, listener: (...arguments_: any[]) => void) => PluginRequest<Body>;
};

export type RequestFunction = (url: string | URL, options?: RequestOptions) => PluginRequest;

// The fields of got's errors: plugins read `error.statusCode`, `error.body` and `error.response.body`
class ResponseError extends Error {
  readonly statusCode: number;
  readonly statusMessage: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly url: string;
  declare readonly response: RequestResponse;

  constructor(message: string, response: RequestResponse, options?: ErrorOptions) {
    super(message, options);
    this.statusCode = response.statusCode;
    this.statusMessage = response.statusMessage;
    this.headers = response.headers;
    this.body = response.body;
    this.url = response.url;
    Object.defineProperty(this, 'response', {value: response});
  }
}

export class RequestError extends ResponseError {
  constructor(response: RequestResponse) {
    super(`Response code ${response.statusCode} (${response.statusMessage})`, response);
    this.name = 'HTTPError';
  }
}

export class ParseError extends ResponseError {
  constructor(cause: unknown, response: RequestResponse) {
    super(`${(cause as Error).message} in "${response.url}"`, response, {cause});
    this.name = 'ParseError';
  }
}

type BodyStream = Readable & {getHeaders?: () => Record<string, string>};

const isStream = (value: unknown): value is BodyStream =>
  typeof value === 'object' && value !== null && typeof (value as Readable).pipe === 'function';

const isPlainObject = (value: unknown): value is Record<string, string> => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

// `form-data` (and anything else built on `combined-stream`) is a legacy stream: it can be piped
// but it is not a `Readable`, which `Readable.toWeb()` insists on
const toWebStream = (stream: Pick<Readable, 'pipe'>) =>
  Readable.toWeb(stream instanceof Readable ? stream : stream.pipe(new PassThrough())) as ReadableStream;

const getTimeout = (timeout: RequestOptions['timeout']) => {
  const milliseconds = typeof timeout === 'object' && timeout !== null ? timeout.request : timeout;
  return typeof milliseconds === 'number' && milliseconds > 0 ? milliseconds : undefined;
};

export const createRequest: RequestFunction = (input, options = {}) => {
  const controller = new AbortController();
  const emitter = new EventEmitter();
  const url = new URL(input);
  const query = options.searchParams ?? options.query;

  if (query) {
    url.search = new URLSearchParams(query).toString();
  }

  const headers = new Headers();

  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (value !== undefined && value !== null) {
      headers.set(name, value);
    }
  }

  // fetch refuses URLs with credentials, got sent them as basic authentication
  const auth =
    options.auth ??
    (url.username ? `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}` : undefined);
  url.username = '';
  url.password = '';

  if (auth && !headers.has('authorization')) {
    headers.set('authorization', `Basic ${Buffer.from(auth).toString('base64')}`);
  }

  let body: RequestInit['body'] | undefined;
  let duplex: 'half' | undefined;

  if (isStream(options.body)) {
    for (const [name, value] of Object.entries(options.body.getHeaders?.() ?? {})) {
      headers.set(name, value);
    }

    body = toWebStream(options.body);
    duplex = 'half';
  } else if (options.form && isPlainObject(options.body)) {
    headers.set('content-type', 'application/x-www-form-urlencoded');
    body = new URLSearchParams(options.body).toString();
  } else if (options.json && (isPlainObject(options.body) || Array.isArray(options.body))) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(options.body);
  } else if (isPlainObject(options.body) || Array.isArray(options.body)) {
    throw new TypeError('The `body` option must be a stream, string or Buffer, or an object with `json` or `form`');
  } else if (options.body !== undefined && options.body !== null) {
    body = options.body as RequestInit['body'];
  }

  if (options.json && !headers.has('accept')) {
    headers.set('accept', 'application/json');
  }

  const signals = [controller.signal];
  const timeout = getTimeout(options.timeout);

  if (timeout) {
    signals.push(AbortSignal.timeout(timeout));
  }

  const run = async (): Promise<RequestResponse> => {
    const response = await net.fetch(url.href, {
      method: (options.method ?? (body === undefined ? 'GET' : 'POST')).toUpperCase(),
      headers,
      body,
      signal: AbortSignal.any(signals),
      ...(duplex && {duplex}),
    });

    emitter.emit('uploadProgress', {percent: 1});

    const buffer = Buffer.from(await response.arrayBuffer());
    const isSuccess = response.ok || response.status === 304;

    const result: RequestResponse = {
      body: options.encoding === null ? buffer : buffer.toString(),
      statusCode: response.status,
      statusMessage: response.statusText,
      headers: Object.fromEntries(response.headers.entries()),
      url: response.url,
    };

    if (options.json && buffer.length > 0) {
      try {
        result.body = JSON.parse(buffer.toString());
      } catch (error) {
        // Like got: an error response that is not JSON is reported as the HTTP error it is
        if (isSuccess) {
          throw new ParseError(error, result);
        }
      }
    }

    if (!isSuccess && options.throwHttpErrors !== false) {
      throw new RequestError(result);
    }

    return result;
  };

  const request = run() as PluginRequest;

  request.cancel = () => {
    controller.abort();
  };

  request.on = (event, listener) => {
    emitter.on(event, listener);
    return request;
  };

  return request;
};
