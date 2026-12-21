// 判定だけを行う。実際の透過は既存の applyChromaKey に任せる。
export function hasGreenBackground(data, width, height, tolerance) {
  if (width < 2 || height < 2) return false;
  const limit = tolerance * tolerance * 3;
  const isKeyGreen = i => {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    // 既存のキー色 #00ff00 と許容値で完全透過できる緑に限定。
    return g - Math.max(r, b) >= 45 && r * r + (g - 255) ** 2 + b * b <= limit;
  };
  let green = 0, total = 0;
  const sample = (x, y) => {
    const i = (y * width + x) * 4;
    total++;
    if (data[i + 3] >= 245 && isKeyGreen(i)) green++;
  };
  for (let x = 0; x < width; x += Math.max(1, Math.floor(width / 64))) {
    sample(x, 0); sample(x, height - 1);
  }
  for (let y = 0; y < height; y += Math.max(1, Math.floor(height / 64))) {
    sample(0, y); sample(width - 1, y);
  }
  if (green / total < 0.8) return false;
  // 緑一色の画像ではなく、非緑の不透明な人物候補がある場合のみ。
  for (let y = 1; y < height - 1; y += Math.max(1, Math.floor(height / 64))) {
    for (let x = 1; x < width - 1; x += Math.max(1, Math.floor(width / 64))) {
      const i = (y * width + x) * 4;
      if (data[i + 3] >= 245 && !isKeyGreen(i)) return true;
    }
  }
  return false;
}

export function detectBitmapGreenBackground(bitmap, tolerance) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 128 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return hasGreenBackground(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, tolerance);
}
