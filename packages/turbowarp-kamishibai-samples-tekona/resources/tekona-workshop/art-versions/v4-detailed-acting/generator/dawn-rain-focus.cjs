// Preserve the moving rain tiles and feather the clear strokes into a softer layer.
const {readdirSync, readFileSync, writeFileSync} = require('node:fs');
const {join} = require('node:path');

function focusRain(svg, far) {
  const header = svg.match(/^<svg[^>]*>/)?.[0];
  const viewBox = header?.match(/viewBox="([^"]+)"/)?.[1]?.split(' ').map(Number);
  const strokes = svg.match(/<path id="drizzle"[\s\S]*?\/>/)?.[0];
  const tiles = svg.match(/<use href="#drizzle"[^>]+\/>/g);
  if (!viewBox || !strokes || !tiles?.length) throw new Error('Invalid tiled rain artwork.');
  const [left, top, width, height] = viewBox;
  // Each tile wraps within one period. Center the feather over that travel range.
  const centerX = far ? 180 : 148;
  const centerY = far ? 132 : 108;
  const spreadX = far ? 120 : 116;
  const spreadY = far ? 93 : 91;
  const softness = far ? 1.35 : 1.65;
  return `${header}
  <defs>
    ${strokes}
    <g id="rain-field">
      ${tiles.join('\n      ')}
    </g>
    <radialGradient id="rain-focus" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1"
      gradientTransform="translate(${centerX} ${centerY}) scale(${spreadX} ${spreadY})">
      <stop offset="0.25" stop-color="#fff"/>
      <stop offset="0.6" stop-color="#fff" stop-opacity="0.8"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <mask id="sharp-rain-mask" maskUnits="userSpaceOnUse" x="${left}" y="${top}" width="${width}" height="${height}">
      <rect x="${left}" y="${top}" width="${width}" height="${height}" fill="url(#rain-focus)"/>
    </mask>
    <filter id="soft-rain" filterUnits="userSpaceOnUse" x="${left}" y="${top}" width="${width}" height="${height}">
      <feGaussianBlur stdDeviation="${softness}"/>
    </filter>
  </defs>
  <use href="#rain-field" filter="url(#soft-rain)" opacity="0.62"/>
  <use href="#rain-field" mask="url(#sharp-rain-mask)"/>
</svg>
`;
}

if (require.main === module) {
  const directory = process.argv[2];
  const costumes = /^avant-drizzle(-far)?(?:-(?:left|right)\d{2})?\.svg$/;
  for (const name of readdirSync(directory).filter(name => costumes.test(name))) {
    const file = join(directory, name);
    const far = name.startsWith('avant-drizzle-far');
    writeFileSync(file, focusRain(readFileSync(file, 'utf8'), far));
  }
}

module.exports = {focusRain};
