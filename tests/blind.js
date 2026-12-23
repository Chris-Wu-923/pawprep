// 第二份盲測：定稿後才跑。node tests/blind.js
const fs = require('fs'), path = require('path');
const C = require(path.join(__dirname, '..', 'app.js'));
const rows = fs.readFileSync(path.join(__dirname, '..', 'ml', 'blind.tsv'), 'utf8').split(/\r?\n/).filter(l => l && !l.startsWith('#')).map(l => l.split('\t'));
const EM = new Set(C.SYMPTOMS.filter(s => s.level === 3).map(s => s.id));
const labels = (x, sp) => new Set((x || '').split(',').map(a => a.trim()).filter(a => a && a !== 'none').map(a => a === 'no_eat' ? 'no_eat_' + sp : a));
const urgent = ids => [...ids].some(id => EM.has(id));
function score(read) {
  const r = { split: 0, em: 0, hit: 0, other: 0, red: 0, gold: 0, tp: 0, none: 0, noneWrong: 0 };
  for (const [l1, l2, sp, text] of rows) {
    const a = labels(l1, sp), b = labels(l2, sp), got = new Set(read(text, sp));
    if (urgent(a) !== urgent(b)) { r.split++; continue; }      // 兩個標的人對急不急看法不同，不計分
    if (urgent(a)) { r.em++; if (urgent(got)) r.hit++; } else { r.other++; if (urgent(got)) r.red++; }
    for (const id of a) if (b.has(id)) { r.gold++; if (got.has(id)) r.tp++; }
    if (!a.size && !b.size) { r.none++; if (got.size) r.noneWrong++; }
  }
  return r;
}
const pct = (a, b) => (100 * a / b).toFixed(1) + '%';
for (const [name, read] of [['只用關鍵字', (t, s) => C.parseText(t, s).map(h => h.id)], ['關鍵字＋模型', (t, s) => C.analyze(t, s).symptoms]]) {
  const r = score(read);
  console.log(`${name}：共 ${rows.length} 句（${r.split} 句標法不一不計）  急症 ${r.hit}/${r.em} ${pct(r.hit, r.em)}  非急症誤亮紅燈 ${r.red}/${r.other} ${pct(r.red, r.other)}  症狀抓到 ${r.tp}/${r.gold} ${pct(r.tp, r.gold)}  沒生病卻讀出症狀 ${r.noneWrong}/${r.none}`);
}
