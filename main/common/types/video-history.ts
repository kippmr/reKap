import type {Format} from './base';
import type {RemoteState} from './remote-states';

// Where the file of a saved video is now
export type SavedVideoLocation =
  // Still where it was saved
  | {status: 'available'}
  // Moved or renamed in Finder: `filePath` is where it is now
  | {status: 'moved'; filePath: string; isInTrash: boolean}
  // Deleted, or on a volume that is not mounted
  | {status: 'missing'};

export type SavedVideo = {
  id: string;
  // Where it was saved
  filePath: string;
  format: Format;
  width: number;
  height: number;
  fps: number;
  // In seconds
  duration: number;
  // In bytes
  fileSize: number;
  // ISO 8601
  savedAt: string;
  // JPEG kept by reKap, so the entry keeps its picture when the file is gone. Use `rekap.media.url()`.
  thumbnailPath?: string;
  location: SavedVideoLocation;
};

export type VideoHistoryRemoteState = RemoteState<
  SavedVideo[],
  {
    // Opens the file in the default application for its type
    open: (videoId: string) => void;
    // Where the file is now, for a moved one
    showInFolder: (videoId: string) => void;
    copyPath: (videoId: string) => void;
    // Forgets the entry. The file is left alone.
    remove: (videoId: string) => void;
    clear: () => void;
  }
>;
