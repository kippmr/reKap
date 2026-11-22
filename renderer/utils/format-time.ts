type FormatTimeOptions = {
  showMilliseconds?: boolean;
  // A second time (usually the duration) shown in parentheses
  extra?: number;
};

const pad = (value: number) => String(value).padStart(2, '0');

// `m:ss`, `hh:mm:ss` from one hour, with hundredths of a second when `showMilliseconds` is set
const format = (time: number, showMilliseconds: boolean) => {
  const safeTime = Number.isFinite(time) && time > 0 ? time : 0;
  const hundredths = Math.floor(safeTime * 100);
  const totalSeconds = Math.floor(hundredths / 100);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const prefix = hours > 0 ? `${pad(hours)}:${pad(minutes)}` : String(minutes);
  const suffix = showMilliseconds ? `.${pad(hundredths % 100)}` : '';

  return `${prefix}:${pad(seconds)}${suffix}`;
};

const formatTime = (time: number, {showMilliseconds = false, extra}: FormatTimeOptions = {}) => {
  const durationFormatted = extra ? `  (${format(extra, showMilliseconds)})` : '';

  return `${format(time, showMilliseconds)}${durationFormatted}`;
};

export default formatTime;
