const pad = (value: number) => String(value).padStart(2, '0');

// `reKapture 2020-07-21 at 11.27.26`, in local time
export const generateTimestampedName = (title = 'reKapture', extension = '') => {
  const now = new Date();
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(part => pad(part)).join('.');

  return `${title} ${date} at ${time}${extension}`;
};
