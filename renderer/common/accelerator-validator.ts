// The goal of this file is validating accelerator values we receive from the user
// to make sure that they can be registered as a shortcut. The app checks them again with the same
// rules (native/Sources/ReKapCore/Settings.swift): keep the two in sync.

// Also, this extracts the right accelerator from a keyboard event, checking the
// location for numpad keys and special characters for when shift is pressed

const modifiers = new Set([
  'Command',
  'Cmd',
  'Control',
  'Ctrl',
  'CommandOrControl',
  'CmdOrCtrl',
  'Alt',
  'Option',
  'AltGr',
  'Shift',
  'Super',
  'Meta',
]);

const codes = [
  'Plus',
  'Space',
  'Tab',
  'Capslock',
  'Numlock',
  'Scrolllock',
  'Backspace',
  'Delete',
  'Insert',
  'Return',
  'Enter',
  'Up',
  'Down',
  'Left',
  'Right',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Escape',
  'Esc',
  'VolumeUp',
  'VolumeDown',
  'VolumeMute',
  'MediaNextTrack',
  'MediaPreviousTrack',
  'MediaStop',
  'MediaPlayPause',
  'PrintScreen',
  'num0',
  'num1',
  'num2',
  'num3',
  'num4',
  'num5',
  'num6',
  'num7',
  'num8',
  'num9',
  'numdec',
  'numadd',
  'numsub',
  'nummult',
  'numdiv',
] as const;

const getKeyCodeRegex = () =>
  new RegExp('^([\\d!"#$%&\'()@A-Z~`*+,\\-.^/:;=_<>?[\\\\\\]{|}]|F([1-9]|1\\d|2[0-4])|' + codes.join('|') + ')$');

const shiftKeyMap = new Map([
  ['~', '`'],
  ['!', '1'],
  ['@', '2'],
  ['#', '3'],
  ['$', '4'],
  ['%', '5'],
  ['^', '6'],
  ['&', '7'],
  ['*', '8'],
  ['(', '9'],
  [')', '0'],
  ['_', '-'],
  ['+', '='],
  ['{', '['],
  ['}', ']'],
  ['|', '\\'],
  [':', ';'],
  ['"', "'"],
  ['<', ','],
  ['>', '.'],
  ['?', '/'],
]);

const numpadKeyMap = new Map([
  ['0', 'num0'],
  ['1', 'num1'],
  ['2', 'num2'],
  ['3', 'num3'],
  ['4', 'num4'],
  ['5', 'num5'],
  ['6', 'num6'],
  ['7', 'num7'],
  ['8', 'num8'],
  ['9', 'num9'],
  ['.', 'numdec'],
  ['+', 'numadd'],
  ['-', 'numsub'],
  ['*', 'nummult'],
  ['/', 'numdiv'],
]);

const namedKeyCodeMap = new Map([
  [' ', 'Space'],
  ['CapsLock', 'Capslock'],
  ['ArrowUp', 'Up'],
  ['ArrowDown', 'Down'],
  ['ArrowLeft', 'Left'],
  ['ArrowRight', 'Right'],
  ['Clear', 'Numlock'],
  ['NumLock', 'Numlock'],
  ['ScrollLock', 'Scrolllock'],
  ['AudioVolumeUp', 'VolumeUp'],
  ['AudioVolumeDown', 'VolumeDown'],
  ['AudioVolumeMute', 'VolumeMute'],
]);

export const checkAccelerator = (accelerator: string) => {
  if (!accelerator) {
    return true;
  }

  const parts = accelerator.split('+');

  if (parts.length < 2 || !getKeyCodeRegex().test(parts.at(-1) ?? '')) {
    return false;
  }

  const metaKeys = parts.slice(0, -1);
  return metaKeys.every(part => modifiers.has(part)) && metaKeys.some(part => part !== 'Shift');
};

// `key` is `KeyboardEvent.key`. Named keys (`Enter`, `Tab`, `Backspace`, `PageUp`, `F5`, ...) are
// already spelled like their accelerator and the check above is case sensitive: only single
// characters are upper-cased. A numpad key without a `num*` name (Enter) is the regular key.
export const eventKeyToAccelerator = (key: string, location: number) =>
  (location === 3 ? numpadKeyMap.get(key) : undefined) ??
  namedKeyCodeMap.get(key) ??
  shiftKeyMap.get(key) ??
  (key.length === 1 ? key.toUpperCase() : key);
