const assert = require('assert');
const C = require(require('path').join(__dirname, '..', 'app.js'));
let n=0; function t(name,fn){ fn(); n++; }
// RER
t('rer10', ()=> assert.strictEqual(Math.round(C.rer(10)), 394));
t('rer1', ()=> assert.strictEqual(Math.round(C.rer(1)), 70));
// stage suggestion
t('stage', ()=>{
  assert.strictEqual(C.suggestStage('dog',2,false),'young');
  assert.strictEqual(C.suggestStage('dog',8,false),'growing');
  assert.strictEqual(C.suggestStage('dog',36,true),'adult_neutered');
  assert.strictEqual(C.suggestStage('dog',100,true),'senior');
  assert.strictEqual(C.suggestStage('cat',6,false),'kitten');
  assert.strictEqual(C.suggestStage('cat',40,false),'adult_intact');
  assert.strictEqual(C.suggestStage('cat',140,true),'senior');
});
// BCS quiz
t('quiz', ()=>{
  assert.strictEqual(C.bcsFromQuiz({ribs:1,waist:1,belly:1}),5);
  assert.strictEqual(C.bcsFromQuiz({ribs:0,waist:0,belly:0}),2);
  assert.strictEqual(C.bcsFromQuiz({ribs:3,waist:3,belly:3}),9);
  assert.strictEqual(C.bcsFromQuiz({ribs:2,waist:2,belly:2}),7);
  assert.strictEqual(C.bcsFromQuiz({ribs:2,waist:1,belly:1}),6);
  assert.strictEqual(C.bcsFromQuiz({ribs:1,waist:1}),null);
});
t('ideal', ()=>{
  assert.strictEqual(C.round(C.idealWeight(6,7),2), 5);
  assert.strictEqual(C.idealWeight(5,5), 5);
});
// nutrition
t('maint dog', ()=>{
  const r=C.nutrition({species:'dog',kg:10,stageId:'adult_neutered',bcs:5});
  assert.ok(r.ok); assert.strictEqual(r.mode,'maintain'); assert.strictEqual(Math.round(r.mer),Math.round(394.*1.6) ); 
});
t('loss cat', ()=>{
  const r=C.nutrition({species:'cat',kg:6,stageId:'adult_neutered',bcs:7,kcalPer100g:400,treats:true});
  assert.strictEqual(r.mode,'loss'); assert.strictEqual(C.round(r.idealKg,2),5);
  assert.strictEqual(Math.round(r.mer), Math.round(70*Math.pow(5,0.75)*0.8));
  assert.ok(r.gramsPerDay>0 && Math.abs(r.gramsPerDay - r.mer*0.9/4) < 0.01);
  assert.ok(r.notes.some(x=>x.includes('傷肝')));
});
t('young overweight no loss', ()=>{
  const r=C.nutrition({species:'dog',kg:8,stageId:'growing',bcs:7});
  assert.strictEqual(r.mode,'maintain'); assert.strictEqual(r.factor,2.0);
});
t('underweight', ()=> assert.strictEqual(C.nutrition({species:'dog',kg:8,stageId:'adult_intact',bcs:2}).mode,'underweight'));
t('repro', ()=> assert.strictEqual(C.nutrition({species:'cat',kg:4,stageId:'repro',bcs:5}).mode,'special'));
t('bad weight', ()=> assert.strictEqual(C.nutrition({species:'dog',kg:0,stageId:'adult_intact'}).ok,false));
t('bad kcal note', ()=> assert.ok(C.nutrition({species:'dog',kg:10,stageId:'adult_intact',kcalPer100g:5}).notes.some(x=>x.includes('不太對'))));
// triage
t('none', ()=> assert.strictEqual(C.triage([],{species:'dog'}).level,0));
t('emergency', ()=> assert.strictEqual(C.triage(['itch','breath'],{species:'cat'}).level,3));
t('l1', ()=> assert.strictEqual(C.triage(['itch'],{species:'dog',ageMonths:36}).level,1));
t('young gi', ()=> { const r=C.triage(['vomit_few'],{species:'dog',ageMonths:3}); assert.strictEqual(r.level,2); assert.ok(r.reasons[0].includes('6 個月'));});
t('senior gi', ()=> assert.strictEqual(C.triage(['diarrhea'],{species:'cat',ageMonths:150}).level,2));
t('adult gi', ()=> assert.strictEqual(C.triage(['diarrhea'],{species:'cat',ageMonths:40}).level,1));
t('vomit+diarrhea', ()=> assert.strictEqual(C.triage(['diarrhea','vomit_few'],{species:'dog',ageMonths:40}).level,2));
t('diarrhea long', ()=> assert.strictEqual(C.triage(['diarrhea'],{species:'dog',ageMonths:40,duration:'3-7d'}).level,2));
t('species filter', ()=> assert.strictEqual(C.triage(['bloat'],{species:'cat'}).level,0));
t('bloat dog', ()=> assert.strictEqual(C.triage(['bloat'],{species:'dog'}).level,3));
t('male cat note', ()=> assert.ok(C.triage(['urine_blood'],{species:'cat',sex:'male'}).notes.some(x=>x.includes('公貓'))));
t('fat cat no eat', ()=> assert.ok(C.triage(['no_eat_cat'],{species:'cat',bcs:7}).notes.some(x=>x.includes('脂肪肝'))));
t('l3 no escalate list', ()=> assert.strictEqual(C.triage(['seizure'],{species:'dog'}).escalateIf.length,0));
// parser
function ids(txt,sp){ return C.parseText(txt,sp).map(f=>f.id).sort(); }
t('parse1', ()=> assert.deepStrictEqual(ids('昨天吐了兩次，今天沒精神，也不想吃','cat'), ['lethargy','no_eat_cat','vomit_few']));
t('parse neg', ()=> assert.deepStrictEqual(ids('沒有吐，也不喘，精神不錯','dog'), []));
t('parse dog no eat', ()=> assert.deepStrictEqual(ids('兩天都不吃','dog'), ['no_eat_dog']));
t('parse many vomit', ()=> assert.deepStrictEqual(ids('一直吐，吐了好幾次','dog'), ['vomit_many']));
t('parse seizure not negated by 不停', ()=> assert.deepStrictEqual(ids('不停抽搐','dog'), ['seizure']));
t('parse toxin', ()=> assert.deepStrictEqual(ids('剛剛偷吃巧克力','dog'), ['toxin']));
t('parse limp', ()=> assert.deepStrictEqual(ids('跛腳而且不敢著地','dog'), ['limp_severe']));
t('parse bloat cat excluded', ()=> assert.deepStrictEqual(ids('肚子脹','cat'), []));
t('parse empty', ()=> assert.deepStrictEqual(ids('','cat'), []));
// summary
t('summary', ()=>{
  const tri=C.triage(['vomit_few','diarrhea'],{species:'cat',ageMonths:40});
  const s=C.buildSummary({pet:{species:'cat',ageMonths:40,sex:'male',neutered:true,kg:5.2},bcs:6,nutrition:C.nutrition({species:'cat',kg:5.2,stageId:'adult_neutered',bcs:6}),triage:tri,duration:'1-2d',freeText:'吐兩次',questions:'要不要驗血'}, new Date(2026,11,16));
  assert.ok(s.includes('2026-12-16')); assert.ok(s.includes('3 歲 4 個月')); assert.ok(s.includes('BCS 6/9（過重）'));
  assert.ok(s.includes('24 小時內就診')); assert.ok(s.includes('1 到 2 天')); assert.ok(s.includes('要不要驗血'));
  assert.ok(!s.includes('undefined') && !s.includes('NaN'));
});
t('summary empty', ()=>{ const s=C.buildSummary({pet:{species:'dog',ageMonths:''},triage:C.triage([],{species:'dog'})}); assert.ok(!s.includes('undefined')&&!s.includes('NaN')); assert.ok(s.includes('年齡：未填'));});
t('age fmt', ()=>{ assert.strictEqual(C.formatAge(5),'5 個月'); assert.strictEqual(C.formatAge(24),'2 歲'); });
// every symptom has keywords & valid level
t('catalog', ()=> C.SYMPTOMS.forEach(s=>{ assert.ok([1,2,3].includes(s.level)); assert.ok(s.kw.length); }));
t('invalid age or missing stage input', ()=>{
  assert.strictEqual(C.ageInMonths(-1,0),'');
  assert.strictEqual(C.ageInMonths(3,12),'');
  assert.strictEqual(C.ageInMonths(3,4),40);
  assert.strictEqual(C.suggestStage('dog','',false),'');
  assert.strictEqual(C.suggestStage('cat',36,null),'');
});
t('vomit counts', ()=>{
  for(const s of ['吐了三次','嘔吐３次','吐 10 次']) assert.deepStrictEqual(ids(s,'dog'),['vomit_many']);
  for(const s of ['吐2次','吐兩次']) assert.deepStrictEqual(ids(s,'cat'),['vomit_few']);
});
t('only one GI symptom', ()=>{
  const r=C.triage(['vomit_few'],{species:'dog',ageMonths:3});
  assert.ok(!r.reasons.join('').includes('又吐又拉'));
});
t('summary preserves original wording for suggestions', ()=>{
  const freeText='昨天吐了兩次，今天沒精神，也不想吃';
  const parsed=Object.fromEntries(C.parseText(freeText,'cat').map(x=>[x.id,x.keyword]));
  const triage=C.triage(Object.keys(parsed),{species:'cat',ageMonths:36,parsed});
  const s=C.buildSummary({pet:{species:'cat',kg:-1},freeText,triage});
  assert.strictEqual(triage.level,2);
  assert.ok(s.includes(freeText)&&s.includes('待確認'));
  assert.ok(!/精神和食慾正常|超過 24 小時完全不吃|躲起來|-1 公斤/.test(s));
});
// 安全不變量、結構化輸入與訊號處理
const riskBase=l=>C.triage([['','itch','lethargy','breath'][l]],{species:'cat'});
t('all risk pairs',()=>{for(let a=0;a<=3;a++)for(let b=0;b<=3;b++)
  assert.strictEqual(C.guard(riskBase(a),b).level,Math.max(a,b));});
t('all emergencies locked',()=>{for(const s of C.SYMPTOMS.filter(s=>s.level===3)){
  const base=C.triage([s.id],{species:s.species||'cat'});
  for(const r of [1,0,2,3,null,NaN,-1,{},'0',99])assert.strictEqual(C.guard(base,r).title,'立即送急診');
}});
t('escalation changes instructions',()=>assert.deepStrictEqual(C.guard(riskBase(1),3).escalateIf,[]));
const raw='昨天吐了兩次，沒有拉肚子。蹲很久卻尿不出來。';
const fact=C.extract(raw,'cat');
const parsed=o=>C.parseModel(JSON.stringify({...fact,...o}),'cat',raw);
t('symptoms',()=>assert.deepStrictEqual(fact.symptoms,['vomit_few','urine_block']));
t('timing',()=>assert.deepStrictEqual([fact.duration,fact.frequency],['昨天','兩次']));
t('negation',()=>assert.deepStrictEqual(fact.negations,['diarrhea']));
t('unknowns',()=>assert.ok(C.extract('沒精神','cat').pending.includes('onset')));
t('nearest',()=>assert.ok(C.extract('牠整天趴著不肯起來玩','dog').symptoms.includes('lethargy')));
t('json round trip',()=>assert.deepStrictEqual(parsed({}),fact));
t('bad syntax',()=>assert.throws(()=>C.parseModel('{','dog','')));
t('unknown code',()=>assert.throws(()=>parsed({symptoms:['invalid']})));
t('cross species',()=>assert.throws(()=>parsed({symptoms:['bloat']})));
t('extra advice',()=>assert.throws(()=>parsed({advice:'x'})));
t('hallucinated timing',()=>assert.throws(()=>parsed({duration:'三週'})));
t('wrong risk type',()=>assert.throws(()=>parsed({risk:'1'})));
t('contradiction',()=>assert.throws(()=>parsed({negations:['urine_block']})));
t('denials cannot erase red flags',()=>{
  const f=C.mergeFacts(fact,parsed({negations:['urine_block'],symptoms:[],risk:1}));
  assert.ok(f.symptoms.includes('urine_block')&&!f.negations.includes('urine_block'));
});
t('SBAR',()=>{
  const triage={...riskBase(3),floor:3};
  const r=C.sbar({triage,pet:{species:'cat',ageMonths:12},facts:fact,freeText:raw,source:'Demo'});
  for(const k of ['Situation','Background','Assessment','Recommendation','Emergency care now',raw])assert.ok(r.includes(k));
  assert.ok(!/undefined|NaN/.test(r));
});
t('empty filter',()=>assert.deepStrictEqual(C.kalman([]),[]));
t('constant mass',()=>assert.ok(C.kalman(Array(50).fill(4)).every(p=>p.weight===4&&p.velocity===0&&p.variance>0)));
t('one prediction and update',()=>{
  const p=C.kalman([5,5.1],.05)[1],a=.0025+.01+.015**2/4;
  assert.ok(Math.abs(p.weight-(5+.1*a/(a+.0025)))<1e-10);
  assert.ok(Math.abs(p.velocity-.1*(.01+.015**2/2)/(a+.0025))<1e-10);
});
t('linear ramp',()=>assert.ok(Math.abs(C.kalman(Array.from({length:20},(_,i)=>5+.03*i)).at(-1).velocity-.03)<.001));
t('outlier removed',()=>{const a=C.kalman([5,5,5,7,5]);assert.ok(a[3].outlier&&a[4].weight===5&&!a[4].outlier);});
t('noise controls gain',()=>assert.ok(C.kalman([5,5.1],.03)[1].weight>C.kalman([5,5.1],.2)[1].weight));
t('invalid noise or input',()=>{for(const x of [NaN,0,-1]){assert.throws(()=>C.kalman([x]));assert.throws(()=>C.kalman([5],x));}});
const ramp=C.kalman([5,5.03,5.06,5.09,5.12]);
t('adjustment capped',()=>assert.strictEqual(C.adjustment(ramp,100,true).delta,-3));
t('recent spike suppresses adjustment',()=>assert.strictEqual(C.adjustment(C.kalman([5,5,5,5,8]),100,true),null));
t('insufficient or ineligible',()=>{assert.strictEqual(C.adjustment(ramp.slice(0,3),100,true),null);assert.strictEqual(C.adjustment(ramp,100,false),null);});
console.log('unit tests passed:', n);