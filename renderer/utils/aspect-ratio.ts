/**
Returns the aspect ratio with small terms that is nearest to `width / height`, as `[width, height]`.

For example 649x360 is technically 649:360, but its nearest normal aspect ratio is 9:5 (648x360).

Port of the `nearest-normal-aspect-ratio` package (by Sajjad Shirazy), which returned `'9:5'`.
*/
export const nearestNormalAspectRatio = (
  width: number,
  height: number,
  maxWidth = 16,
  maxHeight = 16,
): [number, number] => {
  const needsRotation = width > height;
  const absoluteRatio = needsRotation ? height / width : width / height;

  let normalRatio: [number, number] = [1, 1];
  let ratio = 1;

  for (let i = 1; i <= maxHeight; i++) {
    for (let j = 1; j <= maxWidth; j++) {
      const value = j / i;

      if (Math.abs(value - absoluteRatio) < Math.abs(ratio - absoluteRatio)) {
        ratio = value;
        normalRatio = [j, i];
      }
    }
  }

  return needsRotation ? [normalRatio[1], normalRatio[0]] : normalRatio;
};
