const ANALYSIS_EDGE = 420;
const MAX_PAGE_EDGE = 3200;
const MAX_PAGE_PIXELS = 8_000_000;
const RADIANS = Math.PI / 180;
const ANGLE_STEP = 3;

// Look for rows of locally dark ink. Local contrast reduces the influence of
// page color, shadows, and other broad changes in the camera image.
export function estimateBookTilt(source: HTMLCanvasElement): number {
  const sample = document.createElement('canvas');
  const scale = Math.min(1, ANALYSIS_EDGE / Math.max(source.width, source.height));
  const width = sample.width = Math.round(source.width * scale);
  const height = sample.height = Math.round(source.height * scale);
  if (Math.min(width, height) < 24) return 0;
  const context = sample.getContext('2d', { willReadFrequently: true });
  if (!context) return 0;
  context.drawImage(source, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const stride = width + 1;
  const integral = new Uint32Array(stride * (height + 1));
  const luminance = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const pixel = index * 4;
      const gray = (data[pixel] * 77 + data[pixel + 1] * 150 + data[pixel + 2] * 29) >> 8;
      luminance[index] = gray;
      sum += gray;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + sum;
    }
  }

  const xs: number[] = [];
  const ys: number[] = [];
  const radius = 6;
  const margin = Math.max(radius, Math.round(Math.min(width, height) * 0.025));
  const area = (2 * radius + 1) ** 2;
  for (let y = margin; y < height - margin; y++) {
    for (let x = margin; x < width - margin; x++) {
      const top = (y - radius) * stride;
      const bottom = (y + radius + 1) * stride;
      const left = x - radius;
      const right = x + radius + 1;
      const localMean = (integral[bottom + right] - integral[bottom + left]
        - integral[top + right] + integral[top + left]) / area;
      if (luminance[y * width + x] + 16 < localMean) {
        xs.push(x - width / 2);
        ys.push(y - height / 2);
      }
    }
  }
  if (xs.length < 60) return 0;

  const center = Math.ceil(Math.hypot(width, height) / 2) + 8;
  const rows = new Float32Array(2 * center);
  function score(angle: number): number {
    rows.fill(0);
    const sin = Math.sin(angle * RADIANS);
    const cos = Math.cos(angle * RADIANS);
    for (let index = 0; index < xs.length; index++) {
      const row = center + ys[index] * cos - xs[index] * sin;
      const bin = Math.floor(row);
      const fraction = row - bin;
      rows[bin] += 1 - fraction;
      rows[bin + 1] += fraction;
    }
    // Compare neighboring bands so broad clusters do not look like text rows.
    let energy = 0;
    for (let index = 6; index < rows.length - 6; index++) {
      const contrast = (rows[index - 1] + rows[index] + rows[index + 1]) / 3
        - (rows[index - 5] + rows[index - 4] + rows[index - 3]
          + rows[index + 3] + rows[index + 4] + rows[index + 5]) / 6;
      energy += contrast ** 2;
    }
    return energy;
  }

  let best = 0;
  let bestScore = score(0);
  let coarseTotal = 0;
  for (let angle = -90; angle < 90; angle += ANGLE_STEP) {
    const value = score(angle);
    coarseTotal += value;
    if (value > bestScore) {
      best = angle;
      bestScore = value;
    }
  }
  const coarseAngle = best;
  for (let angle = coarseAngle - ANGLE_STEP; angle <= coarseAngle + ANGLE_STEP; angle += 0.25) {
    const value = score(angle);
    if (value > bestScore) {
      best = angle;
      bestScore = value;
    }
  }
  const baseline = coarseTotal / (180 / ANGLE_STEP);
  if (bestScore < baseline * 1.4) return 0;
  // Text rows alone cannot distinguish an upright page from an upside-down page.
  return ((best + 270) % 180) - 90;
}

export function rotateBookPage(source: HTMLCanvasElement, degrees: number): HTMLCanvasElement {
  if (Math.abs(degrees) < 0.5) return source;
  const angle = degrees * RADIANS;
  const sin = Math.abs(Math.sin(angle));
  const cos = Math.abs(Math.cos(angle));
  const width = source.width * cos + source.height * sin;
  const height = source.width * sin + source.height * cos;
  const scale = Math.min(1, MAX_PAGE_EDGE / Math.max(width, height), Math.sqrt(MAX_PAGE_PIXELS / (width * height)));
  const rotated = document.createElement('canvas');
  rotated.width = Math.ceil(width * scale);
  rotated.height = Math.ceil(height * scale);
  const context = rotated.getContext('2d');
  if (!context) throw new Error('Could not straighten the captured page');
  context.fillStyle = 'white';
  context.fillRect(0, 0, rotated.width, rotated.height);
  context.translate(rotated.width / 2, rotated.height / 2);
  context.scale(scale, scale);
  context.rotate(angle);
  context.drawImage(source, -source.width / 2, -source.height / 2);
  return rotated;
}
