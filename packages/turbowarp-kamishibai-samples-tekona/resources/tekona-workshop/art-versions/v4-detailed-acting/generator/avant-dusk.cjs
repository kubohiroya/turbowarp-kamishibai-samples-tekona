// A layered inlet panorama for the stork’s flight at dawn.
const fs = require('node:fs');
const path = require('node:path');
const {pineRow, rnd0} = require('./backdrops.cjs');

// Draw the title from the same world coordinates as the end of the camera pan.
const titleCameraX = 486;
const titleViewport = [-titleCameraX, 480];
const panoramaViewport = [-453, 720];
const foregroundPeriod = 630;
const settledFarX = 441;
const settledWaterX = 588;
const foregroundDrop = 18;
const settledForegroundX = 672;

function leftInlet() {
  const distantPines = pineRow([309, 323, 334, 351, 366, 382, 396, 418, 432, 453, 470, 497], 233, .39, ['#5c6073', '#707188'], 58, 4);
  const shorelinePines = pineRow([325, 346, 371, 395, 421, 444, 466, 490], 237, .5, ['#4b536a', '#65667a'], 62, 6);
  return `<g transform="translate(${-titleCameraX} 0)">
    <g id="konodai-hill" transform="translate(-21 0)">
      <path d="M-103 222 C-62 215 -39 219 -14 207 C15 193 34 195 57 188 C77 182 103 185 124 197 C150 210 170 217 218 229 L213 233 Q98 239 -103 234 Z" fill="#676579"/>
      <path d="M-103 225 Q-52 221 -32 214 C-9 203 15 205 36 197 C59 187 88 194 108 200 C139 208 155 223 188 227 L206 232 Q108 236 -103 234 Z" fill="#555971"/>
      <path d="M-103 231 Q-54 226 -15 221 Q14 217 35 217 Q74 214 101 219 Q137 224 157 230 L190 233 Q94 237 -103 234 Z" fill="#4f566e" opacity=".75"/>
      <path d="M-65 214 Q-24 211 -5 205 Q14 200 37 200 Q58 193 78 196 M103 204 Q125 213 144 222" fill="none" stroke="#777184" stroke-width="1.25" stroke-linecap="round" opacity=".7"/>
    </g>
    <g id="pine-grove" transform="translate(58 0)">
      <path d="M286 234 Q311 232 332 227 C373 219 398 227 426 230 Q473 229 536 223 L551 238 Q471 241 414 237 Q356 240 286 236 Z" fill="#606178"/>
      ${distantPines}
      <path d="M303 239 Q335 234 366 234 C405 233 421 238 454 235 Q502 232 551 231 L543 242 Q470 244 424 241 Q362 244 303 241 Z" fill="#535c73"/>
      ${shorelinePines}
      <path d="M323 240 Q363 239 383 241 M429 243 Q474 242 498 240" fill="none" stroke="#b298a2" stroke-width=".9" opacity=".55" stroke-linecap="round"/>
    </g>
  </g>`;
}

function bankForeground() {
  return `<g class="foreground-bank">
      <path d="M-115 321 C-70 325 -50 328 -12 327 C38 325 68 319 105 326 Q149 337 188 345 Q202 350 215 360 L225 394 H-115 Z" fill="#434b62"/>
      <path d="M-115 328 Q-66 329 -21 333 Q26 331 55 327 Q94 325 119 334 C155 344 163 347 193 353 L207 360 L215 394 H-115 Z" fill="#363f55"/>
      <path d="M-20 329 Q24 330 56 325 Q92 323 118 333 M129 336 Q152 343 172 345" fill="none" stroke="#8b7c86" stroke-width="1.3" stroke-linecap="round" opacity=".55"/>
      <path d="M377 360 Q417 343 449 339 Q486 331 537 334 L573 350 V394 H377 Z" fill="#41495e"/>
      <path d="M413 353 Q449 339 482 339 Q514 335 554 341 V394 H404 Z" fill="#343f53"/>
      <path d="M411 349 Q441 342 457 341 M470 339 Q508 332 542 338" fill="none" stroke="#8a7985" stroke-width="1.2" stroke-linecap="round" opacity=".48"/>
      <path d="M139 315 Q163 320 184 316 M167 325 Q194 327 219 323 M177 330 Q196 331 212 329" fill="none" stroke="#c2a8ab" stroke-width=".95" opacity=".54" stroke-linecap="round"/>
  </g>`;
}

function midwater() {
  const waves = [
    [-542, 259, 36], [-437, 279, 90], [-375, 296, 31],
    [-231, 269, 56], [-126, 302, 68], [38, 298, 52],
  ];
  const surface = waves.map(([x, y, width]) =>
    `<path d="M${x} ${y} h${width}" stroke="#aab6c9" stroke-width="1.15" stroke-linecap="round" opacity=".27"/>`,
  ).join('');
  return `<g id="midwater">${surface}</g>`;
}

function bankReeds(frame) {
  const random = rnd0(136);
  const windPhase = 2 * Math.PI * frame / 8;
  const blades = [];
  for (const bank of [
    {left: -67, right: 125, y: 354, count: 50, height: 54},
    {left: 390, right: 550, y: 360, count: 40, height: 49},
  ]) {
    for (let index = 0; index < bank.count; index++) {
      const x = bank.left + (bank.right - bank.left) * index / (bank.count - 1) + (random() - .5) * 7;
      const y = bank.y + (random() - .4) * 12;
      const h = bank.height * (.31 + random() * .9);
      const lean = (random() - .42) * 17;
      const sway = Math.sin(windPhase + index * .22) * h * .079;
      const course = lean + sway;
      const width = .68 + random() * .62;
      const color = ['#303e4c', '#3d4d54', '#4a555a', '#51565d'][index % 4];
      const side = index % 2 ? 1 : -1;
      const number = value => value.toFixed(1);
      const stem = `<path d="M${number(x)} ${number(y)} Q${number(x + course * .19)} ${number(y - h * .54)} ${number(x + course)} ${number(y - h)}" fill="none" stroke="${color}" stroke-width="${number(width)}" stroke-linecap="round"/>`;
      const leaf = `<path d="M${number(x + course * .15)} ${number(y - h * .29)} Q${number(x + side * h * .26)} ${number(y - h * .69)} ${number(x + side * h * .38 + sway * .4)} ${number(y - h * .60)} Q${number(x + side * h * .20)} ${number(y - h * .56)} ${number(x + course * .15)} ${number(y - h * .29)} Z" fill="${color}"/>`;
      const plume = h > 35 && index % 3 !== 1
        ? `<path d="M0 1 C-1 -2 -1.8 -6 .3 -10 C2 -7 2.1 -3 0 1 Z" transform="translate(${number(x + course)} ${number(y - h + 2)}) rotate(${number(course * 1.6)})" fill="#6b5960"/>`
        : '';
      blades.push(stem + leaf + plume);
    }
  }
  return `<g class="foreground-reeds">${blades.join('')}</g>`;
}

function foregroundTiles(frame) {
  return `<defs><g id="reed-bank-tile" transform="translate(-42 ${foregroundDrop})">${bankForeground()}${bankReeds(frame)}</g></defs>
    <use href="#reed-bank-tile" x="${-2 * foregroundPeriod}"/>
    <use href="#reed-bank-tile" x="${-foregroundPeriod}"/>
    <use href="#reed-bank-tile"/>
    <use href="#reed-bank-tile" x="${foregroundPeriod}"/>`;
}

function foregroundReeds(frame, {left, right, clipLeft, clipRight}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${right - left}" height="360" viewBox="${left} 0 ${right - left} 360">
    <title>Foreground inlet shore and reeds</title>
    <defs><clipPath id="reed-bank-crop"><rect x="${clipLeft}" width="${clipRight - clipLeft}" height="360"/></clipPath></defs>
    <g clip-path="url(#reed-bank-crop)">${foregroundTiles(frame)}</g>
  </svg>
`;
}

function scene({panoramic = false, viewport, stillReeds = false, settledForeground = false, winterSunrise = false} = {}) {
  const margin = panoramic ? 600 : 0;
  const left = -margin;
  const right = 480 + margin;
  const width = right - left;
  const skyLeft = panoramic ? ` x="${left}"` : '';
  // The title card's full moon is low in the western sky of the mirrored panorama.
  const westernMoon = {x: -46, y: 205, radius: 9, color: '#f3e3a3'};
  let body = `<defs>
    <linearGradient id="avant-sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#16213e"/><stop offset=".41" stop-color="#304567"/><stop offset=".68" stop-color="#68778e"/><stop offset="1" stop-color="#8a9eaf"/>
    </linearGradient>
    <linearGradient id="avant-water" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#5b718c"/><stop offset=".5" stop-color="#405878"/><stop offset="1" stop-color="#233953"/>
    </linearGradient>
    <radialGradient id="eastern-dawn">
      <stop offset="0" stop-color="#e1b4ad" stop-opacity=".68"/><stop offset=".5" stop-color="#c7a4ac" stop-opacity=".39"/><stop offset="1" stop-color="#b69db0" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="moon-halo">
      <stop offset="0" stop-color="${westernMoon.color}" stop-opacity=".35"/><stop offset="1" stop-color="${westernMoon.color}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="moon-reflection" gradientUnits="userSpaceOnUse" gradientTransform="translate(${westernMoon.x} 234) scale(39 66)" cx="0" cy="0" r="1">
      <stop offset="0" stop-color="#e6d8aa" stop-opacity=".28"/><stop offset="1" stop-color="#e6d8aa" stop-opacity="0"/>
    </radialGradient>
    </defs><rect${skyLeft} width="${width}" height="360" fill="url(#avant-sky)"/>
    <ellipse cx="681" cy="235" rx="460" ry="82" fill="url(#eastern-dawn)"/>
    <circle cx="${westernMoon.x}" cy="${westernMoon.y}" r="56" fill="url(#moon-halo)"/>
    <circle cx="${westernMoon.x}" cy="${westernMoon.y}" r="${westernMoon.radius}" fill="${westernMoon.color}"/>`;
  const highCloud = panoramic
    ? ' Q572 48 640 36 Q714 29 800 37 Q954 43 1080 36 L1080 48 Q954 55 800 50 Q711 43 640 49 Q575 60 510 54'
    : ' L510 54';
  const lowCloud = panoramic
    ? ' Q562 92 640 103 Q707 107 800 96 Q951 89 1080 102 L1080 111 Q948 100 800 105 Q712 116 640 113 Q562 101 490 107'
    : ' L490 107';
  body += `<path d="M-304 39 Q-220 54 -152 44 Q-95 34 -30 49 Q50 35 118 44 T270 46 Q340 33 510 41${highCloud} Q350 46 267 60 Q191 53 118 56 Q49 48 -30 60 Q-134 52 -170 59 Q-240 63 -304 51 Z" fill="#546580" opacity=".38"/>`;
  body += `<path d="M-304 93 Q-218 97 -143 100 Q-69 103 -10 105 Q66 95 144 101 Q206 90 278 101 Q359 88 490 100${lowCloud} Q358 100 278 111 Q201 101 144 113 Q63 104 -10 117 Q-107 114 -160 110 Q-222 107 -304 105 Z" fill="#75839a" opacity=".32"/>`;
  // Draw the inlet past the original frame so the left edge stays filled during the pan.
  if (winterSunrise) {
    body += '<circle cx="600" cy="218" r="26" fill="url(#moon-halo)" opacity=".62"/><circle cx="600" cy="218" r="10" fill="#ffe4b0"/>';
  }
  const hillsStart = panoramic ? `M${left} 218 Q-302 224 -216 221 Q-152 210 -96 223 Q-48 222 0 220` : 'M0 220';
  const hillsEnd = panoramic ? ` Q531 226 575 218 Q613 214 640 220 Q720 234 800 217 Q864 207 919 220 Q986 231 ${right} 218` : '';
  const waterStart = panoramic ? `M${left} 234 Q-250 239 -191 235 Q-92 228 0 233` : 'M0 233';
  const waterEnd = panoramic ? ` Q531 236 572 234 T640 232 Q708 230 800 234 Q855 237 927 230 Q996 226 ${right} 234` : '';
  body += `<path d="${hillsStart} Q67 211 142 224 Q201 213 258 224 Q333 215 402 225 Q440 218 480 222${hillsEnd} V241 H${left} Z" fill="#46566c"/>`;
  const waterShape = `${waterStart} Q106 228 210 236 Q338 228 480 234${waterEnd} V360 H${left} Z`;
  body += `<path d="${waterShape}" fill="url(#avant-water)"/><path d="${waterShape}" fill="url(#moon-reflection)"/>`;
  body += `<path d="M-40 236 Q-20 230 0 225 Q48 216 102 224 Q127 229 146 238 Q112 236 85 237 Q23 240 -40 236 Z" fill="#34485e"/>`+pineRow([12,35,60,86,110],226,.4,['#34485e','#3c4e66'],73);
  for(const [x,y,w] of [[42,249,83],[87,261,66],[208,249,46],[267,271,60],[404,257,59]]) body+=`<path d="M${x} ${y} h${w}" stroke="#d4bcc0" stroke-width="1.3" stroke-linecap="round" opacity=".47"/>`;
  if (panoramic) {
    body += '<path d="M-326 237 Q-304 231 -284 228 Q-246 219 -190 224 Q-151 228 -112 223 Q-92 221 -62 230 Q-35 233 -16 237 Q-79 236 -127 238 Q-215 240 -326 237 Z" fill="#3c4a61"/>';
    body += pineRow([-287, -254, -211, -183, -161, -113, -87], 230, .30, ['#36495c', '#4a546b'], 97);
    body += '<path d="M-295 259h31 M-235 278h50 M-133 252h39 M-104 285h27 M-248 304h36" stroke="#af9da9" stroke-width="1" opacity=".38" stroke-linecap="round"/>';
  }
  // The broken reflection follows the moon rather than the camera.
  for (const [x, y, length, opacity] of [[-71, 245, 50, .46], [-66, 255, 40, .37], [-61, 268, 30, .29], [-55, 281, 18, .22], [-51, 300, 10, .15]]) {
    body += `<path d="M${x} ${y} h${length}" stroke="${westernMoon.color}" stroke-width="1.15" stroke-linecap="round" opacity="${opacity}"/>`;
  }
  if (panoramic) {
    body += '<path d="M510 258 h50 M555 279 h59 M674 253 h49 M823 266 h70 M994 250 h49" stroke="#d4bcc0" stroke-width="1.3" stroke-linecap="round" opacity=".47"/>';
  }
  const [viewLeft, viewWidth] = viewport ?? [left, width];
  let foreground = '';
  if (settledForeground) {
    // Composite the same settled foreground position used by the two moving crops.
    const foregroundOffset = settledForegroundX - settledFarX;
    const midwaterOffset = settledWaterX - settledFarX;
    const shore = winterSunrise
      ? `<g transform="translate(${viewLeft} 0)"><path d="M0 319 Q64 313 128 320 T258 324 Q337 318 411 322 T480 318 V360 H0 Z" fill="#444c5d"/></g>`
      : '';
    foreground = `<g transform="translate(${midwaterOffset} 0)">${midwater()}</g>
      ${shore}<g transform="translate(${foregroundOffset} 0)">${foregroundTiles(0)}</g>`;
  } else if (stillReeds) {
    foreground = midwater() + `<g transform="translate(${-titleCameraX} 0)">${bankForeground()}${bankReeds(0)}</g>`;
  }
  const layers = `<g transform="translate(480 0) scale(-1 1)">${body}</g>${panoramic ? leftInlet() : ''}${foreground}`;
  // Scratch renders a stage costume relative to a zero-origin viewport.
  const content = winterSunrise ? `<g transform="translate(${-viewLeft} 0)">${layers}</g>` : layers;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${viewWidth}" height="360" viewBox="${winterSunrise ? 0 : viewLeft} 0 ${viewWidth} 360"><title>${winterSunrise ? 'Sunrise over the eastern inlet' : stillReeds ? 'The inlet from the title camera' : 'Western moonset before dawn'}</title>${content}</svg>\n`;
}
// The ripple pattern repeats every 560 stage units, so four pan passes join continuously.
function foregroundRipples({left, width, clipLeft, blurred}) {
  const ripples = [
    [324, 280, 96], [267, 294, 62], [311, 316, 92], [10, 324, 54],
    [488, 289, 43], [498, 307, 53], [513, 330, 38],
  ];
  const streak = blurred ? '\n    <linearGradient id="streak"><stop offset="0" stop-color="#d4bcc0" stop-opacity="0"/><stop offset=".22" stop-color="#d4bcc0" stop-opacity=".23"/><stop offset=".46" stop-color="#d4bcc0" stop-opacity=".41"/><stop offset=".69" stop-color="#d4bcc0" stop-opacity=".30"/><stop offset="1" stop-color="#d4bcc0" stop-opacity="0"/></linearGradient>' : '';
  const marks = ripples.map(([x, y, length]) => blurred
    ? `<rect x="${x - 26}" y="${y - 0.75}" width="${length + 52}" height="1.5" fill="url(#streak)"/>`
    : `<path d="M${x} ${y} h${length}" stroke="#d4bcc0" stroke-width="1.3" stroke-linecap="round" opacity=".47"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="62" viewBox="${left} 274 ${width} 62">
  <defs>${streak}
    <clipPath id="ripple-crop"><rect x="${clipLeft}" y="274" width="${left + width - clipLeft}" height="62"/></clipPath>
    <g id="ripples">
      ${marks.join('\n      ')}
    </g>
  </defs>
  <g clip-path="url(#ripple-crop)">
    <use href="#ripples" x="-1120"/>
    <use href="#ripples" x="-560"/>
    <use href="#ripples"/>
  </g>
</svg>
`;
}

module.exports={scene};
if (require.main === module) {
  const out = process.argv[2];
  fs.writeFileSync(path.join(out, 'avant-dusk.svg'), scene());
  // Overlap the two crops and keep both below TurboWarp's sprite size ceiling.
  fs.writeFileSync(path.join(out, 'avant-dusk-wide.svg'), scene({panoramic: true, viewport: panoramaViewport}));
  fs.writeFileSync(path.join(out, 'avant-dusk-right.svg'), scene({panoramic: true, viewport: [64, 720]}));
  fs.writeFileSync(path.join(out, 'avant-inlet-title.svg'), scene({panoramic: true, viewport: titleViewport, stillReeds: true}));
  fs.writeFileSync(path.join(out, 'avant-dawn-east.svg'), scene({
    panoramic: true, viewport: [-settledFarX, 480], settledForeground: true,
  }));
  fs.writeFileSync(path.join(out, 'inlet-winter-dawn.svg'), scene({
    panoramic: true, viewport: [-settledFarX, 480], settledForeground: true, winterSunrise: true,
  }));
  fs.writeFileSync(path.join(out, 'avant-midwater.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="360" viewBox="-600 0 720 360"><title>Mid-distance inlet water</title>${midwater()}</svg>\n`);
  // Cover the whole pan with two crops. Padding lets the right crop move fully offscreen.
  const reedCrops = [
    {suffix: '', left: -708, right: 12, clipLeft: -708, clipRight: 12},
    {suffix: '-right', left: -180, right: 540, clipLeft: 12, clipRight: 540},
  ];
  for (let frame = 0; frame < 8; frame++) {
    for (const crop of reedCrops) {
      const file = `avant-bank-reeds${crop.suffix}-${String(frame + 1).padStart(2, '0')}.svg`;
      fs.writeFileSync(path.join(out, file), foregroundReeds(frame, crop));
    }
  }
  // The transparent margin lets the right crop move fully offscreen without hitting sprite fencing.
  for (const [side, left, width, clipLeft] of [['wide', -560, 656, -560], ['right', -112, 592, 96]]) {
    for (const blurred of [false, true]) {
      const suffix = blurred ? '-blur' : '';
      fs.writeFileSync(
        path.join(out, `avant-ripples-${side}${suffix}.svg`),
        foregroundRipples({left, width, clipLeft, blurred}),
      );
    }
  }
}
