import Store from 'electron-store';

// Main process only. The renderer reads and writes flags through `window.rekap.flags`.
export type Flags = {
  backgroundEditorConversion: boolean;
  editorDragTooltip: boolean;
};

export const flags = new Store<Flags>({
  name: 'flags',
  defaults: {
    backgroundEditorConversion: false,
    editorDragTooltip: false,
  },
});
