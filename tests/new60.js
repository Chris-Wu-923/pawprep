// 60 句新題，走完整流程（讀句子＋分級），看急迫度對不對。node tests/new60.js [new60b.tsv]
const fs = require('fs'), path = require('path');
const C = require(path.join(__dirname, '..', 'app.js'));
const rows = fs.readFileSync(path.join(__dirname, '..', 'ml', process.argv[2] || 'new60.tsv'), 'utf8').split(/\r?\n/).filter(l => l && !l.startsWith('#')).map(l => l.split('\t'));
function level(text, species) {
  const a = C.analyze(text, species);
  const overDay = a.items.some(it => ['vomit_few', 'diarrhea', 'limp_mild'].includes(it.id) && C.LONG.test(it.time || ''));
  return C.triage([...new Set([...a.symptoms, ...C.parseText(text, species).filter(h => C.SYMPTOMS.find(s => s.id === h.id).level === 3).map(h => h.id)])], { species, raw: text, overDay }).level;
}
const n = { red: 0, hit: 0, notRed: 0, falseRed: 0, day: 0, dayOk: 0, plain: 0, plainWrong: 0, same: 0 };
for (const [g, sp, topic, text] of rows) {
  const want = Number(g), got = level(text, sp);
  if (want === got) n.same++;
  if (want === 3) { n.red++; if (got === 3) n.hit++; } else { n.notRed++; if (got === 3) n.falseRed++; }
  if (want === 2) { n.day++; if (got >= 2) n.dayOk++; }
  if (want === 0) { n.plain++; if (got > 0) n.plainWrong++; }
  if (want !== got) console.log(`  應為 ${want} 讀成 ${got}（${topic}）${text}　→ ${C.analyze(text, sp).items.map(i => C.shortLabel(i.id)).join('、') || '沒讀到'}`);
}
console.log(`共 ${rows.length} 句：急症亮紅燈 ${n.hit}/${n.red}；不急卻亮紅燈 ${n.falseRed}/${n.notRed}；該一天內就診的有排到 ${n.dayOk}/${n.day}；沒有症狀卻讀出症狀 ${n.plainWrong}/${n.plain}；四級完全一致 ${n.same}/${rows.length}`);
