// `/Users/me/Movies` as `~/Movies`, the way Finder and the Terminal show it
export const abbreviateHome = (filePath: string) => filePath.replace(/^\/Users\/[^/]+(?=\/|$)/, '~');

export const splitPath = (filePath: string) => {
  const index = filePath.lastIndexOf('/');
  const fileName = filePath.slice(index + 1);
  const extensionIndex = fileName.lastIndexOf('.');

  return {
    directory: filePath.slice(0, Math.max(index, 0)) || '/',
    fileName,
    // Without the extension, and the extension with its dot (empty when there is none)
    name: extensionIndex > 0 ? fileName.slice(0, extensionIndex) : fileName,
    extension: extensionIndex > 0 ? fileName.slice(extensionIndex) : '',
  };
};
