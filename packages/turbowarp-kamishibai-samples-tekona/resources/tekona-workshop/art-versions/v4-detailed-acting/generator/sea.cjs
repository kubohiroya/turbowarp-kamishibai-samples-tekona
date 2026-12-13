// 背景2枚（480x360、版4の絵柄：輪郭線なしの平面イラスト）。考証メモ 2.2（漁具：丸木舟、網と土錘）・2.4（漁撈）にもとづく。
// ryo.svg ：穏やかに凪いだ近海で、丸木舟に乗って網で漁をする男たち。
// hama.svg：遠浅の浜で、身をかがめて貝や海藻をとり、草で編んだかごに集める女と子どもたち。
// 人物は chars.cjs（男：里の若者と同じ描き方）と village.cjs（女・子ども）の部品で描く。
const fs = require('fs');
const path = require('path');
const {lerp, add, P, r1, hand, ang, MALE, FEMALE, skeleton, satoFigure, SATO} = require('./chars.cjs');
const {person, place, C, rnd0} = require('./village.cjs');

let defs = [], gid = 0;
const grad = (stops, x2 = 0, y2 = 1) => {
  const id = `g${++gid}`;
  defs.push(`<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`).join('')}</linearGradient>`);
  return `url(#${id})`;
};
const sky = () => `<rect width="480" height="360" fill="${grad([[0, '#b4dcf2'], [.6, '#d8eef8'], [1, '#f1f9fc']])}"/>` +
  `<path d="M60 50 q10 -10 24 -4 q12 -8 22 2 q10 0 8 8 h-56 q-6 -4 2 -6 z M330 34 q8 -8 18 -2 q10 -6 18 2 q8 0 6 6 h-46 q-4 -4 4 -6z" fill="#ffffff" opacity=".85"/>`;
const gulls = pts => `<g data-ambient="birds">` + pts.map(([x, y, s]) => `<path d="M${x} ${y} q${4 * s} ${-4 * s} ${8 * s} 0 q${4 * s} ${-4 * s} ${8 * s} 0" stroke="#5a6a78" stroke-width="1.8" fill="none" stroke-linecap="round"/>`).join('') + '</g>';
// 遠くの陸と松（凪いだ海の向こう）
function farShore(x0, x1, y) {
  let s = `<path d="M${x0} ${y} Q${(x0 + x1) / 2} ${y - 8} ${x1} ${y} V${y + 4} H${x0} Z" fill="#b9cdb6"/>`;
  const r = rnd0(x0 + 17);
  for (let x = x0 + 6; x < x1 - 4; x += 8 + r() * 10) { const h = 6 + r() * 6; s += `<path d="M${r1(x)} ${y} v${-h}" stroke="#93ad94" stroke-width="1.4"/><path d="M${r1(x - 5)} ${r1(y - h)} q5 -4 10 0 z M${r1(x - 4)} ${r1(y - h + 3)} q4 -3 8 0 z" fill="#93ad94"/>`; }
  return s;
}
// 丸木舟（大きく描く）。x, y は舟べりの中央、len は長さ。f=-1 で舳先が右
function canoe(x, y, len, f = 1, water = null) {
  const h = len * .14;
  const hull = `M${-len / 2} ${-h * .1} Q${-len * .44} ${h * .9} ${-len * .2} ${h} L${len * .32} ${h} Q${len * .48} ${h * .7} ${len / 2} ${-h * .2} Q${len * .1} ${h * .05} ${-len / 2} ${-h * .1} Z`;
  let s = `<g transform="translate(${x} ${y}) scale(${f} 1)">`;
  s += `<path d="M${-len / 2} ${-h * .1} Q${-len * .44} ${h * .9} ${-len * .2} ${h} L${len * .32} ${h} Q${len * .48} ${h * .7} ${len / 2} ${-h * .2} Q${len * .1} ${h * .05} ${-len / 2} ${-h * .1} Z" fill="${grad([[0, '#9a6a3a'], [1, '#6a4422']])}"/>`;
  s += `<path d="M${-len / 2} ${-h * .1} Q${-len * .1} ${-h * .3} ${len / 2} ${-h * .2} Q${len * .1} ${h * .05} ${-len / 2} ${-h * .1} Z" fill="#4e3018"/>`;
  s += `<path d="M${-len * .4} ${h * .45} Q0 ${h * .62} ${len * .42} ${h * .4}" stroke="#b07a44" stroke-width="2" fill="none" opacity=".8"/>`;
  // 喫水：人が2人乗って重くなった舟は深く沈む。舟べりのすぐ下に水面の線を引き、そこから下の船体は水の色を透かして見せる
  if (water) {
    const id = `hull${++gid}`, wl = h * .55;
    defs.push(`<clipPath id="${id}"><path d="${hull}"/></clipPath>`);
    s += `<g clip-path="url(#${id})"><rect x="${-len}" y="${r1(wl)}" width="${len * 2}" height="${r1(h * 2)}" fill="${water}" opacity=".93"/></g>`;
    s += `<path d="M${r1(-len * .56)} ${r1(wl)} Q${r1(-len * .25)} ${r1(wl - 1.5)} 0 ${r1(wl)} Q${r1(len * .25)} ${r1(wl + 1.5)} ${r1(len * .56)} ${r1(wl)}" stroke="#ffffff" stroke-width="1.6" fill="none" opacity=".75"/>`;
    s += `<path d="M${r1(-len * .62)} ${r1(wl + 4)} h${r1(len * .1)} M${r1(len * .5)} ${r1(wl + 5)} h${r1(len * .12)}" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round" opacity=".6"/>`;
  }
  return s + `</g>`;
}
// 水面に映る舟の影と、まわりのさざ波
const reflection = (x, y, len) => `<ellipse cx="${x}" cy="${y + len * .2}" rx="${len * .5}" ry="${len * .06}" fill="#4f7d98" opacity=".25"/>` +
  `<path d="M${x - len * .6} ${y + len * .17} h${len * .25} M${x + len * .3} ${y + len * .2} h${len * .28} M${x - len * .3} ${y + len * .26} h${len * .5}" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" opacity=".6"/>`;
// 魚
const fish = (x, y, a, s = 1) => `<g transform="translate(${x} ${y}) rotate(${a}) scale(${s})"><path d="M-10 0 Q-2 -6 8 0 Q-2 6 -10 0 Z M8 0 l6 -5 l0 10 z" fill="#9fb4c0"/><circle cx="-6" cy="-1" r="1" fill="#2a2a30"/></g>`;
// 草で編んだかご
const kago = (x, y, s = 1, fill = 'shell') => {
  let g = `<g transform="translate(${x} ${y}) scale(${s})">`;
  if (fill === 'shell') g += `<path d="M-9 -9 q4 -6 9 -2 q-4 4 -9 2 z M0 -11 q5 -5 9 0 q-4 4 -9 0 z" fill="#efe2d0"/><path d="M-4 -12 q3 -4 6 0 z" fill="#d9a0a0"/>`;
  else if (fill === 'weed') g += `<path d="M-10 -10 q-4 -12 4 -14 q2 8 -4 14 z M-2 -11 q2 -12 10 -10 q-2 8 -10 10 z" fill="#4f7a3a"/>`;
  g += `<path d="M-15 -9 Q-14 6 -8 8 L8 8 Q14 6 15 -9 Z" fill="#c9a865"/>`;
  for (const yy of [-5, -1, 3]) g += `<path d="M-14 ${yy} Q0 ${yy + 2} 14 ${yy}" stroke="#9a7a3e" stroke-width="1.2" fill="none"/>`;
  for (const xx of [-9, -3, 3, 9]) g += `<path d="M${xx} -9 L${xx * .85} 8" stroke="#a8884a" stroke-width="1" opacity=".8"/>`;
  g += `<path d="M-16 -9 Q0 -7 16 -9" stroke="#8a6a32" stroke-width="2.4" fill="none" stroke-linecap="round"/>`;
  return g + `</g>`;
};
// 舟に乗った人：舟べりより下（脚）を切り落とし、舟の中に立っているように見せる
const inBoat = (svg, clipY) => { const id = `c${++gid}`; defs.push(`<clipPath id="${id}"><rect x="-100" y="-100" width="700" height="${clipY + 100}"/></clipPath>`); return `<g clip-path="url(#${id})">${svg}</g>`; };
// 男の着物の色をかえる（同じ顔・体つきで、着物と肌の色だけ別人にする）
const recolor = (svg, map) => Object.entries(map).reduce((t, [a, b]) => t.replaceAll(a, b), svg);
const MAN2 = {[SATO.cloth]: '#d8d2c0', [SATO.clothDark]: '#b6ae96', [SATO.hakama]: '#7d8f9e', [SATO.hakamaDark]: '#667886'};
const MAN3 = {[SATO.cloth]: '#bfa47a', [SATO.clothDark]: '#9c8258', [SATO.skin]: '#d9a070', [SATO.skinDark]: '#b98454'};

// ---------- 凪いだ近海の網漁 ----------
function ryo() {
  const horizon = 184;
  let s = `<rect width="480" height="360" fill="${grad([[0,'#414f70'],[.28,'#687594'],[.53,'#c6acac'],[1,'#929dab']])}"/>
    <path d="M0 173 Q36 164 65 175 T138 177 Q177 180 213 183 L252 185 H0Z M330 183 Q358 179 383 180 T427 176 Q452 175 480 170 V188 H330Z" fill="#798392"/>
    <rect y="${horizon}" width="480" height="${360-horizon}" fill="${grad([[0,'#a5a8b2'],[.26,'#8a98aa'],[1,'#5b6d89']])}"/>`;
  const random = rnd0(431);
  for (let i = 0; i < 95; i++) {
    const x = random()*480, y = horizon + 2 + random()*173;
    const w = (3+random()*17)*(y-horizon+50)/160;
    s += `<path d="M${r1(x)} ${r1(y)} q${r1(w/2)} -1 ${r1(w)} 0" stroke="#cebec0" opacity=".30" stroke-width=".85" fill="none"/>`;
  }
  defs.push('<pattern id="ryo-mesh" width="7" height="6" patternUnits="userSpaceOnUse"><path d="M0 3 3.5 0 7 3 3.5 6Z" stroke="#505965" stroke-width=".65" fill="none"/></pattern>');
  const build = {...MALE, shoulder: 41, hip: 22, neck: 9, ua: 52, fa: 48};
  function worker({chest, pelvis, hands, knees, hair, tilt, armW = 1.48}) {
    const pose = skeleton(build, {
      chest, pelvis, wristL: hands[0], wristR: hands[1], ankleL: [172,327], ankleR: [191,324],
      shoulderTilt: .08, elbowL: 1, elbowR: -1, headDx: -12, headTilt: tilt,
      downcast: true, handL: 'grip', handR: 'grip', bareForearm: true, armW, noShadow: true
    });
    [pose.legL.mid, pose.legR.mid] = knees;
    pose.head = [chest[0]-21, chest[1]-29];
    return satoFigure(pose,'focus','',{
      skin:'#64636b',skinDark:'#50505b',cloth:'#454953',clothDark:'#383f4b',
      hakama:'#393f49',hakamaDark:'#303843',cord:'#41414b',hair:'#303541',
      hairStyle:hair,strongNeck:true,hem:13,waistEase:11
    });
  }
  const hauling = worker({chest:[78,242],pelvis:[143,292],hands:[[12,290],[48,264]],
    knees:[[78,321],[104,319]],hair:'spiky',tilt:-24});
  const picking = worker({chest:[81,257],pelvis:[141,297],hands:[[56,301],[90,294]],
    knees:[[85,323],[110,320]],hair:'lowBun',tilt:-36});
  const coiling = worker({chest:[102,249],pelvis:[134,298],hands:[[63,282],[91,304]],
    knees:[[78,324],[107,317]],hair:'mage',tilt:-25});
  const paddling = worker({chest:[103,231],pelvis:[129,294],hands:[[51,244],[111,273]],
    knees:[[73,323],[109,322]],hair:'ponytail',tilt:-8});
  const setting = worker({chest:[74,252],pelvis:[143,298],hands:[[9,277],[42,289]],
    knees:[[80,323],[106,320]],hair:'mage',tilt:-22});
  // The far boat sets a float line, viewed obliquely across its stern.
  s += `<g transform="translate(423 196) scale(.17)" opacity=".46">
    <path d="M-100 -6 Q-53 0 58 -1 L87 -6 77 3 -78 6Z" fill="#434959"/>
    ${place(setting,47,2,.43,-1)}
    <path d="M-100 -6 Q-81 -1 47 0 Q72 0 87 -6 Q77 12 42 12 L-68 8Q-90 7 -100 -6Z" fill="#393f4b"/>
    <path d="M94 -21 Q112 -9 125 6 Q145 12 168 8" stroke="#515967" stroke-width="3" fill="none"/>
    <path d="M124 6l6 1m17 3h6m13 -2h6" stroke="#85818a" stroke-width="5" stroke-linecap="round"/></g>`;
  // The middle crew gathers slack line while a paddler holds the boat on station.
  s += `<g transform="translate(384 239) scale(.55)" opacity=".71">
    <path d="M-105 -5 Q-55 -1 52 -1 L105 -5 90 4 -91 6Z" fill="#353d48"/>
    ${place(coiling,-54,3,.42,-1)}${place(paddling,48,2,.42,-1)}
    <g stroke="#706b70" fill="none" stroke-width="2"><path d="M-30 -19Q-35 -5 -44 -2 M-42 -10Q-38 -4 -29 -4"/>
    <ellipse cx="-36" cy="-3" rx="17" ry="3"/><ellipse cx="-34" cy="-6" rx="14" ry="3"/></g>
    <path d="M-105 -5 Q-84 0 -48 0 L70 -1 105 -5 Q96 8 67 12 L-69 11 Q-94 9 -105 -5Z" fill="#414550"/>
    <path d="M77 -36 L40 -14 5 6" stroke="#454550" stroke-width="3" stroke-linecap="round"/>
    <path d="M12 0 Q0 2 -13 14 Q-9 19 -3 16 L13 6Z" fill="#454550"/>
    <path d="M-22 17q9 3 17 1m2 -2q8 2 14 0" stroke="#b4adb4" fill="none"/></g>`;
  // Foreground hands meet the taut headrope and the fish at the two workstations.
  s += `<g transform="translate(226 302)">
    <path d="M-120 -4 Q-105 -1 -82 0 L86 0 Q109 -1 119 -5 L107 6 H-105Z" fill="#333b49"/>
    ${place(hauling,-51,4,.42)}${place(picking,53,3,.39)}
    <path d="M28 -9 Q36 -15 48 -12 L65 -2 Q40 -3 25 1Z" fill="url(#ryo-mesh)"/>
    ${fish(35,-11,-18,.58)}
    <path d="M-121 -5 Q-106 0 -80 0 L88 0 Q111 -1 120 -6 Q114 9 93 12 Q23 16 -83 12 Q-110 10 -121 -5Z" fill="#393d48"/>
    <path d="M-115 -2 Q-95 3 -74 3 L84 3 Q103 3 115 -2 M-91 7 Q-23 10 66 8" fill="none" stroke="#776e70" stroke-width="1.3"/>
    <path d="M-96 -14 Q-119 -4 -147 13 Q-141 22 -129 19 Q-109 0 -81 -25Z" fill="url(#ryo-mesh)"/>
    <path d="M-81 -25 L-96 -14 Q-121 -4 -147 13" fill="none" stroke="#474853" stroke-width="1.6"/>
    <path d="M-140 16 q-9 1 -13 0 m23 5 q8 1 14 0 M-90 15 q58 5 155 0" stroke="#b5adb3" opacity=".62" stroke-width="1.2" fill="none"/></g>`;
  return s + gulls([[220,70,1],[244,60,.8],[300,96,.7]]);
}

// ---------- 遠浅の浜の貝・海藻とり ----------
// people=false：人物を描かない浜（漁師の求婚の場面用）。干潟・貝・海藻・かご・かもめは同じ
function beachWoman(pose, options) {
  // Bake the cool dawn shade into the figure, including face and hair details.
  const figure = person(pose, {...options, mood: 'neutral'});
  return figure.replace(/#[0-9a-f]{6}\b/gi, color => {
    const channels = color.slice(1).match(/../g);
    const dawn = [37, 41, 60];
    return '#' + channels.map((hex, i) =>
      Math.round(parseInt(hex, 16) * .56 + dawn[i] * .44).toString(16).padStart(2, '0')
    ).join('');
  });
}

function hama({people = true} = {}) {
  let s = sky();
  const H = 176;
  s += farShore(330, 480, H);
  s += `<rect y="${H}" width="480" height="20" fill="${grad([[0, '#a9d6ec'], [1, '#9acfe6']])}"/>`;
  s += `<path d="M20 184 h40 M120 188 h60 M250 182 h40" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round" opacity=".6"/>`;
  // 遠浅の干潟：ぬれた砂と、空を映す水たまり、砂の筋
  s += `<path d="M0 194 Q120 190 240 194 Q360 198 480 192 V360 H0 Z" fill="${grad([[0, '#d9cba4'], [.4, '#d6c49a'], [1, '#c9b386']])}"/>`;
  for (const [x, y, rx, ry] of [[70, 214, 60, 7], [250, 208, 80, 6], [420, 222, 50, 6], [150, 250, 50, 6], [360, 262, 70, 7]]) s += `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="#c8e4ef" opacity=".8"/><path d="M${x - rx * .5} ${y - 1} h${rx * .6}" stroke="#ffffff" stroke-width="1.4" opacity=".7"/>`;
  { const r = rnd0(9); for (let i = 0; i < 26; i++) { const x = r() * 480, y = 210 + r() * 150; s += `<path d="M${r1(x)} ${r1(y)} q10 -3 20 0" stroke="#b9a274" stroke-width="1.4" fill="none" opacity=".6"/>`; } }
  // 貝と海藻
  { const r = rnd0(21); for (let i = 0; i < 22; i++) { const x = r() * 480, y = 230 + r() * 125, k = r();
    s += k > .6 ? `<path d="M${r1(x)} ${r1(y)} q3 -4 6 0 q-3 2 -6 0 z" fill="${k > .8 ? '#e6c2c0' : '#f1e8dc'}"/>` : k > .3 ? `<path d="M${r1(x)} ${r1(y)} q-3 -8 1 -12 M${r1(x + 3)} ${r1(y)} q2 -7 6 -9" stroke="#4f7a3a" stroke-width="2" fill="none" stroke-linecap="round"/>` : `<ellipse cx="${r1(x)}" cy="${r1(y)}" rx="2.4" ry="1.4" fill="#8a7a62"/>`; } }
  s += gulls([[180, 70, 1], [200, 62, .8]]);
  // 女1：深く身をかがめて貝を拾う（右向き）
  const W1 = skeleton(FEMALE, {pelvis: [112, 190], chest: [160, 160], shoulderTilt: .35, ankleL: [100, 334], ankleR: [128, 332], kneeL: -1, kneeR: -1,
    wristL: [186, 318], wristR: [170, 312], elbowL: 1, elbowR: 1});
  W1.neckTop = [174, 150]; W1.head = [194, 156]; W1.headTilt = 50;
  s += kago(150, 322, 1, people ? 'shell' : 'empty');
  if (people) s += place(beachWoman(W1, {colors: C.indigo, hair: 'tied', skirt: 'long', handL: 'grip', handR: 'open'}), 86, 324, .5);
  s += kago(262, 336, .8, people ? 'shell' : 'empty');
  // 女2：しゃがんで海藻をつみとる（左向き）
  const W2 = skeleton(FEMALE, {pelvis: [116, 262], chest: [138, 174], shoulderTilt: .12, ankleL: [118, 334], ankleR: [140, 334], kneeL: -1, kneeR: -1,
    wristL: [172, 318], wristR: [160, 308], elbowL: 1, elbowR: 1, headDx: 8, headTilt: 22});
  s += kago(330, 312, .9, people ? 'weed' : 'empty');
  if (people) s += place(beachWoman(W2, {colors: C.brown, hair: 'bun', skirt: 'long', handL: 'grip', handR: 'grip'}), 372, 312, .48, -1);
  // 女3：かごを腰にかかえて立ち、手もとを見る（左向き）
  const W3 = skeleton(FEMALE, {pelvis: [118, 180], hipTilt: 4, chest: [122, 88], ankleL: [106, 334], ankleR: [134, 332], kneeL: -1, kneeR: -1,
    wristL: [108, 176], wristR: [126, 173], elbowL: 1, elbowR: 1, headDx: 2, headTilt: 12});
  let w3 = beachWoman(W3, {colors: C.ochre, hair: 'tied', skirt: 'long', handR: 'open', handL: 'grip'});
  w3 += kago(106, 190, 1.2, 'weed');
  if (people) s += place(w3, 440, 300, .44, -1);
  return s;
}

const out = process.argv[2];
for (const [n, f] of Object.entries({ryo, hama, 'hama-empty': () => hama({people: false})})) {
  defs = []; gid = 0;
  const body = f();
  fs.writeFileSync(path.join(out, `${n}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360"><title>${n}</title><defs>${defs.join('')}</defs>${body}</svg>\n`);
}
console.log('3 files');
