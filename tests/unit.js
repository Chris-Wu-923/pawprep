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
  assert.strictEqual(C.suggestStage('dog',130,true),'adult_neutered');
  assert.strictEqual(C.suggestStage('cat',6,false),'kitten');
  assert.strictEqual(C.suggestStage('cat',40,false),'adult_intact');
  assert.strictEqual(C.suggestStage('cat',140,true),'adult_neutered');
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
  assert.strictEqual(C.bcsCategory(4,'dog').label,'理想');
  assert.strictEqual(C.bcsCategory(4,'cat').label,'稍瘦');
});
// nutrition
t('maint dog', ()=>{
  const r=C.nutrition({species:'dog',kg:10,stageId:'adult_neutered',bcs:5});
  assert.ok(r.ok); assert.strictEqual(r.mode,'maintain'); assert.strictEqual(Math.round(r.mer),Math.round(394.*1.6) ); 
});
t('loss cat', ()=>{
  const r=C.nutrition({species:'cat',kg:6,stageId:'adult_neutered',bcs:7,kcalPer100g:400,treats:true});
  assert.strictEqual(r.mode,'special'); assert.strictEqual(r.mer,undefined);
  assert.ok(r.notes[0].includes('脂肪肝') && r.notes[0].includes('獸醫訂'));
  const fit=C.nutrition({species:'cat',kg:5,stageId:'adult_neutered',bcs:5,kcalPer100g:400,treats:true});
  assert.ok(Math.abs(fit.gramsPerDay - fit.mer*0.9/4) < 0.01 && Math.abs(fit.high/fit.mer-1.3)<1e-9);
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
t('cat belly swelling is not dog bloat', ()=> assert.deepStrictEqual(ids('肚子脹','cat'), ['belly_cat']));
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
// 手機上的模型和規則合起來讀飼主的白話
t('cat urine sentence',()=>{
  const a=C.analyze('昨天吐了兩次，沒有拉肚子。今天蹲在砂盆很久，卻尿不出來。','cat');
  assert.deepStrictEqual(a.items.map(i=>i.id),['urine_block','vomit_few']);
  assert.deepStrictEqual(a.negations,['diarrhea']);
  assert.deepStrictEqual(C.followups(a.symptoms).map(q=>q.key),['urine_block','vomit']);
});
t('colloquial dog sentence',()=>{
  const a=C.analyze('狗狗今天軟趴趴的，飼料聞一聞就走掉，還挫賽。','dog');
  assert.deepStrictEqual(a.symptoms.slice().sort(),['diarrhea','lethargy','no_eat_dog']);
});
t('healthy statements stay quiet',()=>{
  for(const s of ['呼吸很平穩','沒再打噴嚏','眼睛沒有紅，耳朵也不臭','食慾很好，一下子就吃完','大便尿尿都正常','不再尿在外面了'])
    assert.deepStrictEqual(C.analyze(s,'dog').symptoms,[],s);
  assert.ok(!C.analyze('沒有尿血','cat').symptoms.includes('urine_block'));
  assert.ok(C.analyze('吃完飯肚子突然鼓得像氣球','dog').symptoms.includes('bloat'));
});
t('swallowed objects are an emergency',()=>{
  for(const x of ['他今天吞了一條線','嘴巴有一條線拉不出來','狗狗把襪子吞下去了'])
    assert.ok(C.analyze(x,'cat').symptoms.includes('foreign'),x);
  assert.ok(!C.analyze('想問什麼時候要打預防針','cat').symptoms.includes('foreign'));
  const r=C.triage(['foreign'],{species:'cat'});
  assert.strictEqual(r.level,3); assert.ok(r.notes.join('').includes('不要用手拉'));
});
t('frequent small urination is not drinking more',()=>{
  const a=C.analyze('一直跑砂盆每次只尿一點點','cat');
  assert.ok(a.symptoms.includes('urine_blood')&&!a.symptoms.includes('drink_more'));
  assert.ok(C.analyze('尿塊變得很大顆','cat').symptoms.includes('drink_more'));
});
t('young pet off food and flat goes to emergency',()=>{
  assert.strictEqual(C.triage(['no_eat_cat','lethargy'],{species:'cat',ageMonths:3}).level,3);
  assert.strictEqual(C.triage(['no_eat_cat','lethargy'],{species:'cat',ageMonths:36}).level,2);
  assert.ok(C.triage(['no_eat_dog'],{species:'dog',ageMonths:4}).notes.join('').includes('未滿 6 個月'));
});
t('household poisons, toads and bites are emergencies',()=>{
  for(const x of ['在院子舔了蟾蜍一直流口水','喝到汽車水箱精','牠咬破樟腦丸','喝了漂白水','吃了口香糖','被蛇咬到腳腫起來','掉到水池裡差點淹死','被熱水燙到背上起水泡'])
    assert.ok(C.analyze(x,'dog').symptoms.some(id=>id==='toxin'||id==='trauma'),x);
  for(const x of ['院子有蟾蜍，牠一直叫','用漂白水拖地，牠跑來跑去很開心','沒有舔到蟾蜍'])
    assert.ok(!C.analyze(x,'dog').symptoms.includes('toxin'),x);
  assert.ok(C.triage(['toxin'],{species:'dog',raw:'舔了蟾蜍'}).notes.join('').includes('由內往外沖'));
  assert.ok(C.triage(['trauma'],{species:'dog',raw:'被蛇咬'}).notes.join('').includes('不要綁止血帶'));
});
t('constipation asks whether the cat is passing urine',()=>{
  const a=C.analyze('三天沒大便','cat');
  assert.deepStrictEqual(a.symptoms,['constipation']);
  assert.deepStrictEqual(C.followups(a.symptoms).map(q=>q.key),['stool_urine']);
  assert.ok(C.applyAnswers({stool_urine:1}).add.includes('urine_block'));
  assert.ok(C.analyze('頭一直歪一邊，走路轉圈圈站不穩','dog').symptoms.includes('balance'));
});
// 分級對照 MSD「When to See a Veterinarian」與 AVMA「13 Animal Emergencies」
const lv=(a,c)=>C.triage(a,c).level;
t('sources: immediate',()=>{
  for(const id of ['limp_severe','balance','urine_block','blood_gi','seizure','heat','discharge','prolapse'])assert.strictEqual(lv([id],{species:'dog'}),3,id);
  assert.strictEqual(lv(['constipation'],{species:'cat',raw:'一直用力大不出來'}),3);
  assert.strictEqual(lv(['constipation'],{species:'cat',raw:'三天沒大便'}),2);
  assert.strictEqual(lv(['urine_blood'],{species:'cat',sex:'male'}),3);
  assert.strictEqual(lv(['urine_blood'],{species:'cat',sex:'female'}),2);
  assert.strictEqual(C.applyAnswers({no_eat:2}).min,3);
});
t('sources: 24 hours',()=>{
  for(const id of ['drink_more','eye_red','vomit_many','jaundice','nosebleed'])assert.strictEqual(lv([id],{species:'dog'}),2,id);
  for(const id of ['diarrhea','vomit_few','limp_mild']){
    assert.strictEqual(lv([id],{species:'dog',ageMonths:40,duration:'today'}),1);
    assert.strictEqual(lv([id],{species:'dog',ageMonths:40,duration:'1-2d'}),2);
    assert.strictEqual(lv([id],{species:'dog',ageMonths:40,overDay:true}),2);
  }
  for(const x of ['三天','兩天','一個禮拜','前天'])assert.ok(C.LONG.test(x),x);
  for(const x of ['今天','昨天','剛剛','一天'])assert.ok(!C.LONG.test(x),x);
  assert.ok(C.LEVELS[2].action.includes('先打電話'));
});
t('pyometra: intact female drinking more and unwell',()=>{
  const c={species:'dog',ageMonths:96,sex:'female',neutered:false};
  assert.strictEqual(lv(['drink_more','lethargy'],c),3);
  assert.strictEqual(lv(['drink_more','lethargy'],{...c,neutered:true}),2);
  assert.ok(C.triage(['drink_more'],c).notes.join('').includes('子宮蓄膿'));
  assert.ok(C.analyze('沒結紮的母狗陰部流膿','dog').symptoms.includes('discharge'));
});
t('first aid notes',()=>{
  assert.ok(C.triage(['heat'],{species:'dog'}).notes.join('').includes('先降溫'));
  assert.ok(C.triage(['toxin'],{species:'cat',raw:'咬了百合'}).notes.join('').includes('花粉'));
  assert.ok(C.triage(['drink_more'],{species:'cat'}).notes.join('').includes('不要限制喝水'));
  assert.strictEqual(lv(['no_eat_cat'],{species:'cat',ageMonths:1}),3);
});
t('new keyword signs',()=>{
  for(const [x,id] of [['眼白有點黃','jaundice'],['牙齦變黃','jaundice'],['突然流鼻血','nosebleed'],['被狗咬到流血','trauma'],['屁股有肉跑出來','prolapse']])
    assert.ok(C.analyze(x,'cat').symptoms.includes(id),x);
});
t('not exposed is not poisoning, but real exposure still counts',()=>{
  const red=x=>C.analyze(x,'dog').symptoms.some(id=>id==='toxin'||id==='foreign');
  for(const x of ['家裡沒有放百合，想問還有哪些花要避開','襪子沒被吞下去，虛驚一場'])assert.ok(!red(x),x);
  for(const x of ['吞了兩顆不明藥丸，晚餐也沒吃','巧克力沒收好被牠吃掉半包'])assert.ok(red(x),x);
});
// 難產：Merck Veterinary Manual「Dystocia in Small Animals」，用力超過 30 分鐘、間隔超過 2 小時、4 小時沒有第一隻。
t('labour: pushing over 30 minutes, stuck, or a long gap',()=>{
  const got=(x,sp='dog')=>C.analyze(x,sp).symptoms.includes('birth');
  for(const x of ['狗在生，已經用力快一小時了都沒出來','第一胎，一直用力 40 分鐘，看到一點點但卡住','母狗生產用力半個多小時還沒看到小狗',
    '生了兩隻以後，兩個多小時都沒動靜，肚子裡還有','小狗的頭出來一半卡住了，正在生','羊水破了四個小時一隻都沒生','還沒生就流出墨綠色的水']) assert.ok(got(x),x);
  assert.ok(got('貓咪生第一隻，頭卡在外面','cat'));
  for(const x of ['昨天順利生了五隻，每隔 20 分鐘一隻','醫生說下週要複診','大便用力半小時大不出來','學生問門診時間']) assert.ok(!got(x),x);
  assert.strictEqual(lv(['birth'],{species:'dog'}),3);
});
// 站不穩、繞圈：MSD「When to See a Veterinarian」立即欄；VCA「Vestibular Disease in Dogs」。
t('balance: circling and wobbling, not happy spinning',()=>{
  const got=x=>C.analyze(x,'dog').symptoms.includes('balance');
  for(const x of ['老狗今天走路會轉圈，站著也晃','牠一直往左邊繞圈','站不住，走兩步就歪一邊','走路歪歪的像喝醉','眼睛一直左右跳']) assert.ok(got(x),x);
  for(const x of ['我回家牠開心到轉圈','睡覺前都會原地轉圈','一直追自己的尾巴轉圈圈','看到牽繩就原地打轉']) assert.ok(!got(x),x);
});
t('general questions stay calm, real signs in the same message do not',()=>{
  for(const x of ['停車場在哪裡','那邊好停車嗎','醫生明天幾點有門診','請問你們幾點關門','結紮要多少錢','疫苗多久打一次','要先預約嗎','可以刷卡嗎','住院可以探病嗎','急診的入口在哪裡'])
    for(const sp of ['dog','cat']){const a=C.analyze(x,sp);assert.deepStrictEqual(a.symptoms,[],x);assert.strictEqual(a.ask,'admin',x);}
  assert.ok(C.analyze('停車場在哪裡，牠現在喘得很厲害','dog').symptoms.includes('breath'));
  assert.ok(C.analyze('你們幾點關門？牠尿不出來','cat').symptoms.includes('urine_block'));
});
t('asking whether a food is safe is not an exposure',()=>{
  assert.strictEqual(C.analyze('狗可以吃巧克力嗎','dog').ask,'food');
  assert.strictEqual(C.analyze('貓可以吃葡萄嗎','cat').symptoms.length,0);
  for(const x of ['牠剛剛吃了一片巧克力，會怎樣嗎','巧克力被牠偷吃了，可以催吐嗎','不小心吃到葡萄可以等明天嗎']) assert.ok(C.analyze(x,'dog').symptoms.includes('toxin'),x);
  assert.ok(!C.analyze('上次開的藥吃完了，還要回診嗎','dog').symptoms.includes('toxin'));
  assert.ok(C.analyze('把一整排藥都吃了','dog').symptoms.includes('toxin'));
});
// 幼小或疫苗沒打完：VCA「Parvovirus in Dogs」「Feline Panleukopenia」「Vomiting in Dogs」。
t('young or unvaccinated stomach signs are never just a booking',()=>{
  const go=(x,sp='dog',c={})=>{const a=C.analyze(x,sp);return C.triage(a.symptoms,{species:sp,raw:x,...c}).level;};
  for(const x of ['三個月大的小狗，拉肚子一次','幼犬吐了一次','疫苗還沒打完，今天軟便','才兩個月，剛剛吐了','只打了一劑，今天拉肚子','十週大，吐過一次']) assert.ok(go(x)>=2,x);
  assert.ok(go('幼貓拉肚子','cat')>=2);
  assert.strictEqual(go('三個月大的小狗，吐了又拉肚子，沒精神'),3);
  assert.strictEqual(go('疫苗沒打完，拉肚子又不吃'),3);
  assert.strictEqual(go('五歲，疫苗都打完了，今天吐了一次'),1);
  assert.strictEqual(go('今天吐了一次','dog',{vaccinated:false}),2);
  assert.strictEqual(go('今天吐了一次','dog',{ageMonths:4}),2);
  assert.strictEqual(go('十二歲的老狗，今天吐了一次'),2);
  assert.strictEqual(C.applyAnswers({young:2}).min,2);
  assert.strictEqual(C.applyAnswers({young:1}).frail,true);
});
t('age is read from the text and not mistaken for duration',()=>{
  const r=C.readOwner;
  assert.strictEqual(r('三個月大的柴犬').ageMonths,3); assert.strictEqual(r('才兩個月').ageMonths,2);
  assert.strictEqual(r('一歲半').ageMonths,18); assert.strictEqual(r('十二歲').ageMonths,144);
  assert.strictEqual(r('拉肚子拉了三個月').ageMonths,''); assert.strictEqual(r('吐了三個月').young,false);
  assert.strictEqual(r('幼犬飼料換了三天').young,false);
  assert.strictEqual(C.analyze('三個月大的小狗，今天拉肚子','dog').items[0].time,'今天');
  assert.ok(r('只打了第一劑').unvaccinated&&!r('疫苗都打完了').unvaccinated);
});
t('fixes from the first 60 new sentences',()=>{
  const see=(x,sp='dog')=>C.triage(C.analyze(x,sp).symptoms,{species:sp,raw:x}).level;
  assert.strictEqual(see('小狗兩個月，一直吐又拉肚子，有血'),3);
  assert.strictEqual(see('小貓三個禮拜大，軟軟的沒什麼力氣，身體摸起來冷冷的','cat'),3);
  assert.strictEqual(see('貓貓四個月，昨晚吐一次今天早上又吐一次','cat'),2);
  assert.strictEqual(see('小貓兩個多月，今天大便軟軟的不成形，會吃會玩','cat'),2);
  assert.strictEqual(see('昨天開始左後腳一跛一跛，還是會踩地，今天還沒好'),2);
  assert.strictEqual(see('跑完公園回來在喘，休息一下就好了'),0);
  assert.strictEqual(see('跑完公園回來一直喘，休息了還在喘'),3);
  assert.strictEqual(see('上禮拜又吐又拉，現在已經完全好了'),0);
  assert.ok(see('上禮拜吐，已經好了，可是今天又吐')>0);
  assert.strictEqual(C.readOwner('狗狗兩個月沒洗澡了').ageMonths,'');
});
t('fixes from the second 60 new sentences',()=>{
  const ids=(x,sp='dog')=>C.analyze(x,sp).symptoms;
  assert.ok(ids('走路歪腰歪腰的像喝醉，叫他也沒什麼反應').includes('balance'));
  assert.ok(!ids('嘴巴好臭，打哈欠我都快暈倒','cat').includes('collapse'));
  assert.ok(ids('牠突然暈倒，叫不醒','cat').includes('collapse'));
  assert.ok(!ids('睡覺的時候腳一抖一抖，叫名字就醒來，應該是在作夢','cat').includes('seizure'));
  assert.ok(ids('睡到一半全身抽搐，叫不醒','cat').includes('seizure'));
  assert.ok(ids('右後腳掰咖，會點地可是不太敢出力').includes('limp_mild'));
  assert.ok(!ids('摸到一顆花生米大小、會滑動的東西').includes('birth'));
});
console.log('unit tests passed:', n);