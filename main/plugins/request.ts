import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';

import {net} from 'electron';

// `context.request()` used to be a thin wrapper around `got` 9. This keeps the part of that API
// plugins actually use, on top of fetch: `request(url, {method, headers, body, json, query})`
// resolving to `{body, statusCode, headers}`, with `.cancel()` and `.on('uploadProgress')`.
// fetch cannot observe upload progress, so `uploadProgress` only reports completion.

export type RequestOptions = {
  method?: string;
  headers?: Record<string, string>;
  // A string, Buffer, plain object (with `json: true`) or a stream such as a `form-data` instance
  body?: unknown;
  // Send a plain-object body as JSON and parse the response as JSON
  json?: boolean;
  query?: Record<string, string> | string;
  searchParams?: Record<string, string> | string;
  timeout?: number;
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

export class RequestError extends Error {
  readonly statusCode: number;
  readonly body: unknown;

  constructor(response: RequestResponse) {
    super(`Response code ${response.statusCode} (${response.statusMessage})`);
    this.name = 'HTTPError';
    this.statusCode = response.statusCode;
    this.body = response.body;
  }
}

const isStream = (value: unknown): value is Readable & {getHeaders?: () => Record<string, string>} =>
  typeof value === 'object' && value !== null && typeof (value as Readable).pipe === 'function';

export const createRequest: RequestFunction = (input, options = {}) => {
  const controller = new AbortController();
  const emitter = new EventEmitter();
  const url = new URL(input);
  const query = options.searchParams ?? options.query;

  if (query) {
    url.search = new URLSearchParams(query).toString();
  }

  const headers = new Headers(options.headers);
  let body: RequestInit['body'] | undefined;
  let duplex: 'half' | undefined;

  if (isStream(options.body)) {
    for (const [name, value] of Object.entries(options.body.getHeaders?.() ?? {})) {
      headers.set(name, value);
    }

    body = Readable.toWeb(options.body) as ReadableStream;
    duplex = 'half';
  } else if (
    options.json &&
    options.body !== undefined &&
    typeof options.body === 'object' &&
    !Buffer.isBuffer(options.body)
  ) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(options.body);
  } else if (options.body !== undefined) {
    body = options.body as RequestInit['body'];
  }

  if (options.json && !headers.has('accept')) {
    headers.set('accept', 'application/json');
  }

  const signals = [controller.signal];

  if (options.timeout) {
    signals.push(AbortSignal.timeout(options.timeout));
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

    const text = await response.text();
    let responseBody: unknown = text;

    if (options.json) {
      try {
        responseBody = JSON.parse(text);
      } catch {}
    }

    const result: RequestResponse = {
      body: responseBody,
      statusCode: response.status,
      statusMessage: response.statusText,
      headers: Object.fromEntries(response.headers.entries()),
      url: response.url,
    };

    if (!response.ok) {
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
