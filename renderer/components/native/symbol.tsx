import type {ReactNode} from 'react';

/*
The icons of the native components, drawn in the style of SF Symbols (which cannot be embedded in
a web page): 16 point grid, rounded 1.4 point strokes, the colour of the surrounding text.
*/

const symbols = {
  magnifier: (
    <>
      <circle cx="6.9" cy="6.9" r="4.4" />
      <path d="m10.2 10.2 3.3 3.3" />
    </>
  ),
  folder: (
    <path d="M1.75 4.6c0-.83.67-1.5 1.5-1.5h2.63c.4 0 .78.16 1.06.44l.62.62c.28.28.66.44 1.06.44h4.13c.83 0 1.5.67 1.5 1.5v5.3c0 .83-.67 1.5-1.5 1.5H3.25c-.83 0-1.5-.67-1.5-1.5z" />
  ),
  ellipsis: (
    <g fill="currentColor" stroke="none">
      <circle cx="3.4" cy="8" r="1.25" />
      <circle cx="8" cy="8" r="1.25" />
      <circle cx="12.6" cy="8" r="1.25" />
    </g>
  ),
  'chevron-up-down': <path d="M5.1 6.3 8 3.6l2.9 2.7M5.1 9.7 8 12.4l2.9-2.7" />,
  xmark: <path d="m4.2 4.2 7.6 7.6m0-7.6-7.6 7.6" />,
  'xmark-circle': (
    <>
      <circle cx="8" cy="8" r="6.6" fill="currentColor" stroke="none" />
      <path d="m5.7 5.7 4.6 4.6m0-4.6-4.6 4.6" stroke="var(--symbol-knockout, #fff)" />
    </>
  ),
  warning: (
    <>
      <path d="M6.9 2.9c.49-.85 1.71-.85 2.2 0l5 8.7c.49.85-.12 1.9-1.1 1.9H3c-.98 0-1.59-1.05-1.1-1.9z" />
      <path d="M8 6.2v3.1" />
      <circle cx="8" cy="11.3" r="0.55" fill="currentColor" />
    </>
  ),
  video: (
    <>
      <rect x="1.6" y="3.9" width="9" height="8.2" rx="2" />
      <path d="m10.6 7 2.7-1.75c.47-.3 1.1.03 1.1.6v4.3c0 .57-.63.9-1.1.6L10.6 9" />
    </>
  ),
  trash: (
    <>
      <path d="M2.6 4.3h10.8M6.2 4.3V3.2c0-.4.3-.7.7-.7h2.2c.4 0 .7.3.7.7v1.1" />
      <path d="m3.9 4.3.56 7.9c.05.74.66 1.3 1.4 1.3h4.28c.74 0 1.35-.56 1.4-1.3l.56-7.9" />
    </>
  ),
  sliders: (
    <>
      <path d="M2 5h5.4m4 0H14M2 11h2.6m4 0H14" />
      <circle cx="9.4" cy="5" r="1.9" />
      <circle cx="6.6" cy="11" r="1.9" />
    </>
  ),
  question: (
    <>
      <circle cx="8" cy="8" r="6.4" />
      <path d="M6.3 6.4a1.75 1.75 0 1 1 2.6 1.5c-.6.35-.9.75-.9 1.4" />
      <circle cx="8" cy="11.2" r="0.5" fill="currentColor" />
    </>
  ),
  package: (
    <>
      <path d="M7.3 2.1c.43-.23.97-.23 1.4 0l4.1 2.2c.47.25.76.74.76 1.27v4.86c0 .53-.29 1.02-.76 1.27l-4.1 2.2c-.43.23-.97.23-1.4 0l-4.1-2.2a1.44 1.44 0 0 1-.76-1.27V5.57c0-.53.29-1.02.76-1.27z" />
      <path d="M2.7 4.9 8 7.8l5.3-2.9M8 7.8V14" />
    </>
  ),
  'arrow-up-right': <path d="m4.9 11.1 6.2-6.2M5.9 4.9h5.2v5.2" />,
} as const satisfies Record<string, ReactNode>;

export type SymbolName = keyof typeof symbols;

type SymbolProps = {
  name: SymbolName;
  // In points. Defaults to 16.
  size?: number;
  className?: string;
};

const Symbol = ({name, size = 16, className}: SymbolProps) => (
  <svg
    aria-hidden
    className={className}
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {symbols[name]}
  </svg>
);

export default Symbol;
