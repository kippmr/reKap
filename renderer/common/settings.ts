// The settings and flags as the pages see them (`window.rekap.settings`, `window.rekap.flags`).
// The app owns them: their defaults and checks are in native/Sources/ReKapCore/Settings.swift.

export type ShortcutName = 'triggerCropper';

export type Settings = {
  rekapturesDir: string;
  showCursor: boolean;
  highlightClicks: boolean;
  record60fps: boolean;
  recordHevc: boolean;
  loopExports: boolean;
  recordAudio: boolean;
  recordSystemAudio: boolean;
  audioInputDeviceId?: string;
  lossyCompression: boolean;
  enableShortcuts: boolean;
  // Whether agents may record through the `rekap` command and its MCP server (docs/agents.md)
  allowAgents: boolean;
  shortcuts: Record<ShortcutName, string>;
  // Transient UI state, reset on every launch
  cropper: Record<string, unknown>;
  actionBar: Record<string, unknown>;
};

export type Flags = {
  backgroundEditorConversion: boolean;
  editorDragTooltip: boolean;
};
