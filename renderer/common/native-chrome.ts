// The window chrome shared by the windows that follow the macOS 27 look (preferences, video
// history): main sizes the native parts with these, the renderer draws its toolbar to match
// (renderer/components/native/window.tsx). Plain values only: imported by both sides.

// Height of the unified toolbar the page draws at the top of the window, in points
export const TOOLBAR_HEIGHT = 52;

// Diameter of the window buttons (close, minimize, zoom)
const WINDOW_BUTTON_SIZE = 14;

// Top-left corner of the window buttons, so that they are centred in the toolbar
export const WINDOW_BUTTONS_POSITION = {
  x: 19,
  y: Math.round((TOOLBAR_HEIGHT - WINDOW_BUTTON_SIZE) / 2),
};

// Room the page leaves for the window buttons at the leading edge of the toolbar
export const WINDOW_BUTTONS_WIDTH = 86;

// What the page paints behind everything. Also the window's own background, so a window that is
// shown or resized never flashes another colour.
export const WINDOW_BACKGROUND = {
  light: '#f3f3f5',
  dark: '#1c1c1e',
};
