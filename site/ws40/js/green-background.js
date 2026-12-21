// Detect a green-screen background conservatively from the image perimeter.
// A separate (non-green) opaque subject must also be present.
const isGreen = (r, g, b) => g >= 90 && g - Math.max(r, b) >= 45 && g >= 1.45 * Math.max(r, b);
export function greenBackgroundKey(data, width, height) {
  if (width < 2 || height < 2) return null;
  let r = 0, g = 0, b = 0, green = 0, total = 0;
  const sample = (x, y) => {
    const i = (y * width + x) * 4;
    total++;
    if (data[i + 3] >= 245 && isGreen(data[i], data[i + 1], data[i + 2])) {
      r += data[i]; g += data[i + 1]; b += data[i + 2]; green++;
    }
  };
  for (let x = 0; x < width; x += Math.max(1, Math.floor(width / 64))) {
    sample(x, 0); sample(x, height - 1);
  }
  for (let y = 0; y < height; y += Math.max(1, Math.floor(height / 64))) {
    sample(0, y); sample(width - 1, y);
  }
  if (green / total < 0.8) return null;
  let subject = false;
  for (let y = 1; y < height - 1 && !subject; y += Math.max(1, Math.floor(height / 64))) {
    for (let x = 1; x < width - 1; x += Math.max(1, Math.floor(width / 64))) {
      const i = (y * width + x) * 4;
      if (data[i + 3] >= 245 && !isGreen(data[i], data[i + 1], data[i + 2])) {
        subject = true; break;
      }
    }
  }
  return subject ? [r / green, g / green, b / green].map(Math.round) : null;
}

// Only clear green pixels connected to the image boundary. The alpha channel
// doubles as the visited marker; disconnected garment details remain intact.
export function removeGreenBackground(data, width, height, key, tolerance = 80) {
  if (!key) return 0;
  const queue = new Uint32Array(width * height);
  const limit = Math.max(0, tolerance) ** 2 * 3;
  let head = 0, tail = 0;
  const visit = p => {
    const i = p * 4;
    if (!data[i + 3] || !isGreen(data[i], data[i + 1], data[i + 2])) return;
    const distance = (data[i] - key[0]) ** 2 + (data[i + 1] - key[1]) ** 2 + (data[i + 2] - key[2]) ** 2;
    if (distance > limit) return;
    data[i + 3] = 0;
    queue[tail++] = p;
  };
  for (let x = 0; x < width; x++) { visit(x); visit((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { visit(y * width); visit(y * width + width - 1); }
  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    if (x > 0) visit(p - 1);
    if (x < width - 1) visit(p + 1);
    if (p >= width) visit(p - width);
    if (p < (height - 1) * width) visit(p + width);
  }
  return tail;
}

export function detectBitmapGreenBackground(bitmap) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 128 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return greenBackgroundKey(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}

export function keyedGreenCanvas(bitmap, key, tolerance) {
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width; canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.drawImage(bitmap, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  removeGreenBackground(pixels.data, canvas.width, canvas.height, key, tolerance);
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
