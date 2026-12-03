import path from 'node:path';
import process from 'node:process';
import {inspect} from 'node:util';

import cleanStack from 'clean-stack';
import {clipboard, shell, app} from 'electron';
import log from 'electron-log/main';

import {REPO_URL} from '../common/constants';
import type {InstalledPlugin} from '../plugins/plugin';
import {windowManager} from '../windows/manager';

const isError = (value: unknown): value is Error =>
  value instanceof Error || (Error as {isError?: (value: unknown) => boolean}).isError?.(value) === true;

// Anything can be thrown: always end up with a real error (with a stack) to show and log
const ensureError = (value: unknown): Error => {
  if (!isError(value)) {
    return new Error(`Non-error value: ${inspect(value, {depth: 2})}`);
  }

  if (!value.stack) {
    value.stack = `${value.name}: ${value.message}`;
  }

  return value;
};

const ERRORS_TO_IGNORE = [
  /net::ERR_CONNECTION_TIMED_OUT/,
  /net::ERR_NETWORK_IO_SUSPENDED/,
  /net::ERR_CONNECTION_CLOSED/,
];

const shouldIgnoreError = (errorText: string) => ERRORS_TO_IGNORE.some(regex => regex.test(errorText));

const getPrettyStack = (error: Error) => {
  const pluginsPath = path.join(app.getPath('userData'), 'plugins', 'node_modules');
  return cleanStack(error.stack ?? '', {pretty: true, basePath: pluginsPath});
};

const getIssueBody = (title: string, errorStack: string) => `
<!--
Thank you for helping us test reKap. Your feedback helps us make reKap better for everyone!
-->

**macOS version:**    ${process.getSystemVersion()}
**reKap version:**      ${app.getVersion()}

\`\`\`
${title}

${errorStack}
\`\`\`

<!-- If you have additional information, enter it below. -->
`;

export const openNewGitHubIssue = async ({
  repoUrl: repositoryUrl = REPO_URL,
  title,
  body,
}: {
  repoUrl?: string;
  title?: string;
  body?: string;
}) => {
  const url = new URL(`${repositoryUrl.replace(/\/+$/, '')}/issues/new`);

  if (title) {
    url.searchParams.set('title', title);
  }

  if (body) {
    url.searchParams.set('body', body);
  }

  return shell.openExternal(url.href);
};

export const showError = async (
  error: Error,
  {
    title: customTitle,
    plugin,
  }: {
    title?: string;
    plugin?: InstalledPlugin;
  } = {},
) => {
  await app.whenReady();
  const ensuredError = ensureError(error);
  const title = customTitle ?? ensuredError.name;
  const detail = getPrettyStack(ensuredError);

  log.error(title, ensuredError);

  if (shouldIgnoreError(`${title}\n${detail}`)) {
    return;
  }

  // Plugin errors go to the plugin's repository (if known), everything else to reKap's
  const repositoryUrl = plugin ? plugin.repoUrl : REPO_URL;

  const buttons = [
    'Close',
    {
      label: 'Copy Error',
      action() {
        clipboard.writeText(`${title}\n${detail}`);
      },
    },
    ...(repositoryUrl
      ? [
          {
            label: 'Open Issue',
            async action() {
              await openNewGitHubIssue({
                repoUrl: repositoryUrl,
                title,
                body: getIssueBody(title, detail),
              });
            },
          },
        ]
      : []),
  ];

  return windowManager.dialog?.open({
    title,
    detail,
    buttons,
    cancelId: 0,
    defaultId: buttons.length > 2 ? 2 : 0,
  });
};

export const setupErrorHandling = () => {
  process.on('uncaughtException', error => {
    showError(error, {title: 'Unhandled Error'});
  });

  process.on('unhandledRejection', error => {
    showError(ensureError(error), {title: 'Unhandled Promise Rejection'});
  });
};
