import {getBundledBinaryPath} from './bundled-binary';

// Both are built from source by `pnpm build:vendor` (scripts/build-ffmpeg.sh and
// scripts/build-gifsicle.sh) into vendor/bin, see vendor/README.md
export const gifsiclePath = getBundledBinaryPath('gifsicle', 'vendor');

const ffmpegPath = getBundledBinaryPath('ffmpeg', 'vendor');

export default ffmpegPath;
