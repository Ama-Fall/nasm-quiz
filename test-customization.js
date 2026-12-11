'use strict';
/* Character customization checks: node test-customization.js
   The three hashes below were captured from the site BEFORE
   customization existed (Dec 11, 2026), as the first three
   characterSVG calls in a fresh process, because clip ids count up
   per render. They must stay the first three calls here: an old save,
   an explicit default, and no appearance at all must each render the
   athlete byte for byte as first drawn. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const Q = require(path.join(__dirname, 'app.js'));
let n = 0;
const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } n++; };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b),
  m + ' (' + JSON.stringify(a) + ' vs ' + JSON.stringify(b) + ')');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const E = Q.DEFAULT_EQUIPPED, D = Q.DEFAULT_APPEARANCE;

/* ---- the default is the original athlete, exactly ---- */
const oldSave = Q.sanitizeSave({ version: 1, lifetimeXP: 1234, coins: 87,
  spendableXP: 200, currentStreak: 4, bestStreak: 11, totalAnswered: 90,
  totalCorrect: 71, questionSet: 'expanded', missedIds: ['ch1-q01'],
  ownedItems: ['top-hoodie'], equipped: { top: 'top-hoodie' } });
const baseline = [
  [Q.characterSVG({ ...E }),
   '3cc6b71fa8b4a444ec1d5912ee0b78c0a976d64ca1ca9423dd5077e6a6f5abea'],
  [Q.characterSVG({ ...E, top: 'top-hoodie', bottom: 'bottom-gradient',
      shoes: 'shoes-chunky', hat: 'hat-snapback', bag: 'bag-sling' },
      { appearance: { ...D } }),
   '3d7e67942d4c3ec0219b25f8870e936aebee2ee2edcc47720ead773250796467'],
  [Q.characterSVG({ ...E, top: 'top-prism-hoodie', glasses: 'glasses-violet' },
      { appearance: oldSave.appearance }),
   '38eb62b9dd1bf9548cf1a15b33db773f1a9bba102f07275ecb20fea5deae7c3f']
];
baseline.forEach(([svg, hash], i) =>
  ok(sha(svg) === hash, 'default render ' + i + ' byte-identical to pre-feature capture'));
eq(oldSave.appearance, D, 'old save gets the original athlete');
ok(oldSave.lifetimeXP === 1234 && oldSave.coins === 87 && oldSave.spendableXP === 200 &&
   oldSave.bestStreak === 11 && oldSave.questionSet === 'expanded' &&
   oldSave.equipped.top === 'top-hoodie' && oldSave.missedIds[0] === 'ch1-q01',
   'old save numbers, set, and gear intact');

/* ---- options: traits only, free, never shop items ---- */
const O = Q.APPEARANCE_OPTIONS;
eq(Object.keys(O).sort(), ['body', 'build', 'hairColor', 'hairStyle', 'height', 'skin'],
   'trait fields, no race or gender field');
ok(O.skin.length === 8 && O.hairStyle.length === 7 && O.hairColor.length === 11 &&
   O.body.length === 3 && O.build.length === 3 && O.height.length === 3, 'option counts');
['short', 'fade', 'curly', 'long', 'braids', 'bald', 'hijab'].forEach(id =>
  ok(O.hairStyle.some(o => o.id === id), 'hair style ' + id));
Object.values(O).flat().forEach(o => {
  ok(!Q.ITEM_BY_ID[o.id], o.id + ' is not a priced shop item');
  ok(o.price === undefined, o.id + ' has no price');
});
ok(Q.SHOP_ITEMS.length === 160 &&
   Q.SHOP_ITEMS.reduce((a, i) => a + i.price, 0) === 27885, 'shop and economy untouched');
O.skin.forEach(t => ['base', 'light', 'hi', 'shade', 'deep', 'line', 'lip', 'lipLine', 'lipHi']
  .forEach(k => ok(/^#[0-9a-f]{6}$/.test(t[k]), t.id + ' proper shading ' + k)));

/* ---- sanitize: field by field ---- */
eq(Q.sanitizeAppearance(null), D, 'missing appearance');
eq(Q.sanitizeAppearance('x'), D, 'damaged appearance');
const partial = Q.sanitizeAppearance({ skin: 'tone-2', hairStyle: 'mohawk-9000',
  height: 'taller', facialHair: 'yes', body: 'feminine', future: 1 });
ok(partial.skin === 'tone-2' && partial.height === 'taller' && partial.body === 'feminine',
   'known choices survive a damaged sibling');
ok(partial.hairStyle === D.hairStyle && partial.facialHair === true && !('future' in partial),
   'unknown values fall back alone');

/* ---- backup codes, both directions and old ones ---- */
const custom = { skin: 'tone-8', hairStyle: 'hijab', hairColor: 'violet',
  body: 'feminine', build: 'fuller', height: 'shorter', facialHair: false };
const round = Q.decodeBackup(Q.encodeBackup({ ...Q.defaultSave(),
  lifetimeXP: 500, coins: 33, appearance: custom }));
eq(round.appearance, custom, 'appearance rides in the backup code');
ok(round.lifetimeXP === 500 && round.coins === 33, 'backup numbers intact');
const oldCode = Buffer.from(JSON.stringify({ marker: Q.BACKUP_MARKER, save: {
  version: 1, lifetimeXP: 777, coins: 12, spendableXP: 90, totalAnswered: 40,
  totalCorrect: 30, missedIds: ['ch2-q03'] } }), 'utf8').toString('base64');
const restored = Q.decodeBackup(oldCode);
eq(restored.appearance, D, 'pre-customization backup lands on the original athlete');
ok(restored.lifetimeXP === 777 && restored.coins === 12 &&
   restored.missedIds[0] === 'ch2-q03', 'pre-customization backup numbers intact');

/* ---- the warp, measured ---- */
ok(Q.shapeFor(D) === null, 'default shape skips the warp entirely');
const fem = Q.shapeFor({ ...D, body: 'feminine' });
const neu = Q.shapeFor({ ...D, body: 'neutral' });
const full = Q.shapeFor({ ...D, build: 'fuller' });
const ath = Q.shapeFor({ ...D, build: 'athletic' });
ok(Q.widthAt(fem, 118) < 0.92 && Q.widthAt(fem, 255) > 1.04,
   'feminine: narrower shoulders, wider hips');
ok(Q.widthAt(fem, 248) > 1.02, 'a top hem drapes over those hips, no shelf');
ok(Q.widthAt(neu, 118) > Q.widthAt(fem, 118) && Q.widthAt(neu, 118) < 1, 'neutral between');
ok(Q.widthAt(full, 195) > 1.1 && Q.widthAt(ath, 118) > Q.widthAt(ath, 195),
   'fuller waist, athletic shoulders');
ok(Q.widthAt(fem, 60) === 1, 'the head is never widened or narrowed');
[38, -11].forEach(shift => {
  ok(Q.heightShiftAt(shift, 0) === shift && Q.heightShiftAt(shift, 100) === shift,
     'head rigid at shift ' + shift);
  ok(Q.heightShiftAt(shift, 480) === 0 && Q.heightShiftAt(shift, 512) === 0,
     'shoes planted at shift ' + shift);
  let last = -Infinity;
  for (let y = 0; y <= 540; y += 5) {
    const moved = y + Q.heightShiftAt(shift, y);
    ok(moved > last, 'height mapping never folds at y=' + y);
    last = moved;
  }
});
/* Taller, the highest art there is: a pom beanie top at local y=4,
   inside the head group scaled .94 about the chin. */
ok(100 + 0.94 * (4 + Q.heightShiftAt(-11, 4) - 100) > -1,
   'taller keeps the pom beanie in the portrait');
/* Symmetry is why mirrored limbs need no special case. */
const sym = Q.warpSVG('<path d="M100 255 L220 255"/>', fem);
const nums = sym.match(/-?\d*\.?\d+/g).map(Number);
ok(Math.abs((nums[0] + nums[2]) - 320) < 0.02, 'warp symmetric about the centre line');
/* A garment and its own clip move together, so prints cannot spill. */
const d = 'M120 103 C112 160 118 210 120 248 H200 V103 Z';
const clipped = Q.warpSVG('<clipPath id="a"><path d="' + d + '"/></clipPath>' +
  '<path d="' + d + '"/>', Q.shapeFor({ ...D, body: 'feminine', build: 'fuller', height: 'shorter' }));
const ds = [...clipped.matchAll(/ d="([^"]*)"/g)].map(m => m[1]);
ok(ds[0] === ds[1] && ds[0] !== d, 'clip and garment warped identically');
/* Relative, H/V, arcs, implicit repeats: nothing garbled or NaN. */
const tricky = Q.warpSVG('<path d="M132 186 H148 l5-12 8 24 5-12 h22 v10 ' +
  'A8 8 0 0 1 200 200 Q210 220 200 240 T180 260 Z"/>' +
  '<rect x="120" y="230" width="80" height="18"/><circle cx="160" cy="194" r="15"/>' +
  '<ellipse cx="136" cy="72" rx="4.2" ry="7.5"/>', fem);
ok(!/NaN|undefined|Infinity/.test(tricky) && tricky.includes('Z'), 'tricky path warps cleanly');
ok(Q.warpSVG('<path d="' + d + '"/>', null) === '<path d="' + d + '"/>', 'no shape, no touch');

/* ---- every combination renders, and every item fits a changed body ---- */
function valid(svg, label) {
  ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), label + ' svg shape');
  ok(!/NaN|undefined|Infinity|\[object/.test(svg), label + ' no broken numbers');
  const ids = [...svg.matchAll(/ id="([^"]*)"/g)].map(m => m[1]);
  ok(new Set(ids).size === ids.length, label + ' unique ids');
  [...svg.matchAll(/ d="([^"]*)"/g)].forEach(m =>
    ok(/^[MLHVCSTQAZmlhvcstqaz0-9 .,-]+$/.test(m[1]) && m[1].trim(), label + ' path data'));
  /* Coordinates stay in or near the portrait (backgrounds draw a
     little past the edge on purpose); a warp bug would fling art far. */
  [...svg.matchAll(/ d="([^"]*)"/g)].forEach(m => {
    (m[1].match(/-?\d*\.?\d+/g) || []).map(Number).forEach(v =>
      ok(v > -60 && v < 620, label + ' coordinate in range: ' + v));
  });
}
let combos = 0;
for (const body of O.body) for (const build of O.build)
  for (const height of O.height) for (const hair of O.hairStyle) {
    valid(Q.characterSVG({ ...E, top: 'top-hoodie', bag: 'bag-sling' },
      { appearance: { ...D, body: body.id, build: build.id,
          height: height.id, hairStyle: hair.id } }),
      [body.id, build.id, height.id, hair.id].join('/'));
    combos++;
  }
ok(combos === 189, 'every body x build x height x hair rendered');
O.skin.forEach(t => {
  const svg = Q.characterSVG({ ...E }, { appearance: { ...D, skin: t.id } });
  ok(svg.includes(t.base) && svg.includes(t.shade) && svg.includes(t.lip),
     t.id + ' base, shading, and lips all used');
});
O.hairColor.forEach(c =>
  ok(Q.characterSVG({ ...E }, { appearance: { ...D, hairColor: c.id, hairStyle: 'long' } })
    .includes(c.main), 'hair colour ' + c.id));
/* Facial hair on, off, and hidden under a hijab whatever was picked. */
const beard = 'opacity=".26"';
ok(Q.characterSVG({ ...E }, { appearance: D }).includes(beard), 'facial hair on');
ok(!Q.characterSVG({ ...E }, { appearance: { ...D, facialHair: false } }).includes(beard),
   'facial hair off');
ok(!Q.characterSVG({ ...E }, { appearance: { ...D, hairStyle: 'hijab' } }).includes(beard),
   'facial hair hidden under a hijab');
/* Every one of the 160 items on a changed body, rotating through
   bodies, builds, heights, and hair, plus every top on every body. */
Q.SHOP_ITEMS.forEach((item, i) => {
  valid(Q.characterSVG({ ...E, [item.slot]: item.id }, { appearance: { ...D,
    body: O.body[i % 3].id, build: O.build[(i + 1) % 3].id,
    height: O.height[(i + 2) % 3].id, hairStyle: O.hairStyle[i % 7].id,
    skin: O.skin[i % 8].id } }), item.id + ' on a changed body');
});
Q.SHOP_ITEMS.filter(i => i.slot === 'top' || i.slot === 'bottom').forEach(item =>
  O.body.forEach(b => valid(Q.characterSVG({ ...E, [item.slot]: item.id },
    { appearance: { ...D, body: b.id, build: 'fuller', height: 'shorter' } }),
    item.id + '/' + b.id)));

/* ---- wiring ---- */
const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const calls = [...app.matchAll(/characterSVG\((?:save\.equipped|preview), \{[^}]*\}/g)];
ok(calls.length === 4 && calls.every(m => m[0].includes('appearance: save.appearance')),
   'home, profile, shop, and previews all show the picked athlete');
ok(app.includes('appearancePicker()') && app.includes("action === 'appearance'"),
   'picker in the shop, with a handler');
ok(app.includes('heightShiftAt(shift, box[1] + box[3] / 2)'),
   'preview crops follow a shorter or taller athlete');
ok(fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8').includes('.swatch.selected'),
   'swatch styles');
ok(fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8').includes('nasm-quiz-v8'),
   'service worker cache bumped');

console.log(n + ' checks passed · 189 body/build/height/hair combinations · ' +
  '160 items on changed bodies · default byte-identical to the pre-feature site');
