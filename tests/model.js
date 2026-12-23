// 用沒放進訓練的句子量讀得準不準，順便和只用關鍵字比較。
const assert = require('assert');
const fs = require('fs'), path = require('path');
const C = require(path.join(__dirname, '..', 'app.js'));
const rows = fs.readFileSync(path.join(__dirname, '..', 'ml', 'holdout.tsv'), 'utf8')
  .split(/\r?\n/).filter(l => l && !l.startsWith('#')).map(l => l.split('\t'));
const EMERGENCY = new Set(C.SYMPTOMS.filter(s => s.level === 3).map(s => s.id));
function score(predict) {
  let tp = 0, gold = 0, em = 0, hit = 0, other = 0, red = 0;
  for (const [labels, species, text] of rows) {
    const want = new Set(labels === 'none' ? [] : labels.split(',').map(x => x === 'no_eat' ? 'no_eat_' + species : x));
    const got = new Set(predict(text, species));
    for (const id of got) if (want.has(id)) tp++;
    gold += want.size;
    const flagged = [...got].some(id => EMERGENCY.has(id));
    if ([...want].some(id => EMERGENCY.has(id))) { em++; if (flagged) hit++; }
    else { other++; if (flagged) red++; }
  }
  return { recall: tp / gold, emergency: hit / em, falseRed: red / other, hit, em, red, other };
}
const keywords = score((t, s) => C.parseText(t, s).map(h => h.id));
const full = score((t, s) => C.analyze(t, s).symptoms);
const pct = x => (100 * x).toFixed(1) + '%';
console.log('句子', rows.length);
console.log('只用關鍵字：症狀抓到', pct(keywords.recall), ' 急症句抓到', pct(keywords.emergency), `(${keywords.hit}/${keywords.em})`);
console.log('關鍵字＋手機上的模型：症狀抓到', pct(full.recall), ' 急症句抓到', pct(full.emergency), `(${full.hit}/${full.em})`,
  ' 非急症誤亮紅燈', pct(full.falseRed), `(${full.red}/${full.other})`);
assert.ok(full.recall >= 0.9 && full.emergency >= 0.94 && full.falseRed <= 0.03);
