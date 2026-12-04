// An open evening inlet keeps the white stork visible throughout its takeoff.
const fs = require('node:fs');
const path = require('node:path');
const {pineRow} = require('./backdrops.cjs');
function scene({panoramic = false, viewport} = {}) {
  const margin = panoramic ? 600 : 0;
  const left = -margin;
  const right = 480 + margin;
  const width = right - left;
  const skyLeft = panoramic ? ` x="${left}"` : '';
  let body = `<defs><linearGradient id="avant-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#444b72"/><stop offset=".38" stop-color="#8e7396"/><stop offset=".65" stop-color="#d29395"/><stop offset="1" stop-color="#efbd99"/></linearGradient><linearGradient id="avant-water" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b295a9"/><stop offset=".5" stop-color="#827c9a"/><stop offset="1" stop-color="#5b6585"/></linearGradient><radialGradient id="avant-glow"><stop offset="0" stop-color="#f8d4ae" stop-opacity=".7"/><stop offset="1" stop-color="#efbba0" stop-opacity="0"/></radialGradient></defs><rect${skyLeft} width="${width}" height="360" fill="url(#avant-sky)"/><ellipse cx="111" cy="202" rx="182" ry="101" fill="url(#avant-glow)"/>`;
  body += `<path d="M-30 48 Q50 34 118 44 T270 46 Q340 33 510 41 L510 54 Q350 46 267 60 Q191 53 118 56 Q49 48 -30 60 Z" fill="#625d7d" opacity=".6"/><path d="M-10 104 Q66 92 144 101 Q206 90 278 101 Q359 88 490 100 L490 107 Q358 100 278 111 Q201 101 144 113 Q63 104 -10 117 Z" fill="#a38196" opacity=".55"/><path d="M10 153 Q90 145 156 151 M255 146 Q328 139 404 145" stroke="#dfaaa5" stroke-width="4" stroke-linecap="round" fill="none" opacity=".7"/>`;
  // Draw the inlet past the original frame so the left edge stays filled during the pan.
  const hillsStart = panoramic ? `M${left} 218 Q-79 227 0 220` : 'M0 220';
  const hillsEnd = panoramic ? ` Q531 226 575 218 Q613 214 640 220 Q720 234 800 217 Q864 207 919 220 Q986 231 ${right} 218` : '';
  const waterStart = panoramic ? `M${left} 234 Q-75 236 0 233` : 'M0 233';
  const waterEnd = panoramic ? ` Q531 236 572 234 T640 232 Q708 230 800 234 Q855 237 927 230 Q996 226 ${right} 234` : '';
  body += `<path d="${hillsStart} Q67 211 142 224 Q201 213 258 224 Q333 215 402 225 Q440 218 480 222${hillsEnd} V241 H${left} Z" fill="#65657c"/>`;
  body += `<path d="${waterStart} Q106 228 210 236 Q338 228 480 234${waterEnd} V360 H${left} Z" fill="url(#avant-water)"/>`;
  body += `<path d="M0 225 Q48 216 102 224 L146 238 H0 Z" fill="#4c5269"/>`+pineRow([12,35,60,86,110],226,.4,['#4c5269','#555b72'],73);
  for(const [x,y,w] of [[42,249,83],[87,261,66],[60,280,96],[151,294,62],[77,316,92],[208,249,46],[267,271,60],[404,257,59],[416,324,54]]) body+=`<path d="M${x} ${y} h${w}" stroke="#d4bcc0" stroke-width="1.3" stroke-linecap="round" opacity=".47"/>`;
  if (panoramic) {
    body += '<path d="M510 41 Q572 49 640 36 Q714 29 800 37 Q954 43 1080 36 L1080 48 Q954 55 800 50 Q711 43 640 49 Q575 60 510 54 Z" fill="#625d7d" opacity=".6"/>';
    body += '<path d="M490 100 Q562 92 640 103 Q707 107 800 96 Q951 89 1080 102 L1080 111 Q948 100 800 105 Q712 116 640 113 Q562 101 490 107 Z" fill="#a38196" opacity=".55"/>';
    body += '<path d="M510 258 h50 M555 279 h59 M500 307 h73 M583 330 h38 M674 253 h49 M696 289 h69 M737 316 h54 M823 266 h70 M900 299 h62 M994 250 h49 M1004 330 h52" stroke="#d4bcc0" stroke-width="1.3" stroke-linecap="round" opacity=".47"/>';
  }
  const [viewLeft, viewWidth] = viewport ?? [left, width];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${viewWidth}" height="360" viewBox="${viewLeft} 0 ${viewWidth} 360"><title>avant-dusk</title><g transform="translate(480 0) scale(-1 1)">${body}</g></svg>\n`;
}
module.exports={scene};
if (require.main === module) {
  const out = process.argv[2];
  fs.writeFileSync(path.join(out, 'avant-dusk.svg'), scene());
  // Overlap the two crops and keep both below TurboWarp's sprite size ceiling.
  fs.writeFileSync(path.join(out, 'avant-dusk-wide.svg'), scene({panoramic: true, viewport: [-600, 720]}));
  fs.writeFileSync(path.join(out, 'avant-dusk-right.svg'), scene({panoramic: true, viewport: [64, 416]}));
}
