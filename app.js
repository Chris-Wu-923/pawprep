/*
 * PawPrep 毛孩看診前助手（參賽原型）
 * 規則式初篩：體態評分、每日熱量估算、症狀分級、看診摘要。
 * 這不是診斷工具。預設離線，經使用者同意才可啟用模型。
 */
(function (root) {
  'use strict';

  // ---------- 核心邏輯（純函式，可單獨測試） ----------

  var SPECIES_LABEL = { dog: '狗', cat: '貓' };

  // 維持期熱量係數（乘上 RER）。數值是常見的起始參考，每隻個體差很多。
  var STAGES = {
    dog: [
      { id: 'young', label: '幼犬，未滿 4 個月', factor: 3.0 },
      { id: 'growing', label: '幼犬，4 個月到成年', factor: 2.0 },
      { id: 'adult_neutered', label: '成犬，已結紮', factor: 1.6 },
      { id: 'adult_intact', label: '成犬，未結紮', factor: 1.8 },
      { id: 'adult_low', label: '成犬，活動量低或容易胖', factor: 1.4 },
      { id: 'senior', label: '老犬（8 歲以上）', factor: 1.4 },
      { id: 'repro', label: '懷孕或哺乳中', factor: null }
    ],
    cat: [
      { id: 'kitten', label: '幼貓，未滿 1 歲', factor: 2.5 },
      { id: 'adult_neutered', label: '成貓，已結紮', factor: 1.2 },
      { id: 'adult_intact', label: '成貓，未結紮', factor: 1.4 },
      { id: 'adult_low', label: '成貓，室內不太動或容易胖', factor: 1.0 },
      { id: 'senior', label: '老貓（11 歲以上）', factor: 1.1 },
      { id: 'repro', label: '懷孕或哺乳中', factor: null }
    ]
  };

  // 減重期：以「估計理想體重」算 RER 再乘這個係數。
  var LOSS_FACTOR = { dog: 1.0, cat: 0.8 };
  // 每週建議減重速度（佔目前體重的比例）。
  var LOSS_PACE = { dog: [0.01, 0.02], cat: [0.005, 0.01] };
  var SENIOR_AGE = { dog: 8, cat: 11 };

  function round(n, d) {
    var p = Math.pow(10, d || 0);
    return Math.round(n * p) / p;
  }

  function rer(kg) {
    return 70 * Math.pow(kg, 0.75);
  }

  function ageInMonths(years, months) {
    var y = Number(years || 0);
    var m = Number(months || 0);
    if (!Number.isInteger(y) || !Number.isInteger(m) || y < 0 || y > 30 || m < 0 || m > 11) return '';
    return y * 12 + m;
  }

  function suggestStage(species, ageMonths, neutered) {
    if (ageMonths === '' || ageMonths == null) return '';
    if (species === 'dog') {
      if (ageMonths < 4) return 'young';
      if (ageMonths < 12) return 'growing';
      if (ageMonths >= SENIOR_AGE.dog * 12) return 'senior';
      return neutered == null ? '' : neutered ? 'adult_neutered' : 'adult_intact';
    }
    if (ageMonths < 12) return 'kitten';
    if (ageMonths >= SENIOR_AGE.cat * 12) return 'senior';
    return neutered == null ? '' : neutered ? 'adult_neutered' : 'adult_intact';
  }

  function findStage(species, id) {
    var list = STAGES[species] || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  // ---------- 體態評分 BCS（9 分制） ----------

  var BCS_TEXT = {
    1: '非常瘦。肋骨、脊椎和骨盆遠遠就看得到，摸不到脂肪，肌肉明顯變少。',
    2: '很瘦。肋骨和脊椎很明顯，幾乎沒有脂肪。',
    3: '偏瘦。肋骨很容易摸到，可能看得到，上面幾乎沒脂肪；腰身和肚子上收很明顯。',
    4: '稍瘦。肋骨容易摸到，有薄薄一層脂肪；從上面看腰身很清楚。',
    5: '理想。肋骨摸得到但不突出，有一層薄脂肪；從上看有腰身，側看肚子微微往上收。',
    6: '稍胖。肋骨要稍微用力才摸得到；腰身還看得出來，但不明顯。',
    7: '過重。肋骨被厚脂肪蓋住，要用力才摸得到；幾乎看不到腰身，腰和尾巴根部有脂肪。',
    8: '肥胖。肋骨幾乎摸不到；沒有腰身，肚子明顯變圓或往下垂。',
    9: '嚴重肥胖。脖子、四肢、背上都有大量脂肪；肚子明顯下垂，背又寬又平。'
  };

  var BCS_QUIZ = [
    {
      id: 'ribs',
      q: '用手掌平貼胸側，摸肋骨的感覺像哪一個？',
      weight: 2,
      options: [
        { t: '看得到肋骨，摸起來幾乎沒有肉', v: 2 },
        { t: '輕輕摸就摸得到，蓋著一層薄脂肪', v: 4.5 },
        { t: '要稍微用力壓才摸得到', v: 6.5 },
        { t: '用力壓也很難摸到', v: 8.5 }
      ]
    },
    {
      id: 'waist',
      q: '從正上方往下看，腰身像哪一個？',
      weight: 1,
      options: [
        { t: '很明顯的沙漏形，骨頭突出', v: 2 },
        { t: '看得出腰身', v: 4.5 },
        { t: '腰身不太明顯', v: 6.5 },
        { t: '沒有腰身，背又寬又平', v: 8.5 }
      ]
    },
    {
      id: 'belly',
      q: '從側面看肚子的線條？',
      weight: 1,
      options: [
        { t: '肚子往上縮得很明顯', v: 2 },
        { t: '肚子微微往上收', v: 4.5 },
        { t: '肚子平平的', v: 6.5 },
        { t: '肚子圓鼓鼓或往下垂', v: 8.5 }
      ]
    }
  ];

  // answers: { ribs: index, waist: index, belly: index }
  function bcsFromQuiz(answers) {
    var sum = 0;
    var w = 0;
    for (var i = 0; i < BCS_QUIZ.length; i++) {
      var item = BCS_QUIZ[i];
      var idx = answers ? answers[item.id] : undefined;
      if (idx === undefined || idx === null || idx === '') return null;
      var opt = item.options[Number(idx)];
      if (!opt) return null;
      sum += opt.v * item.weight;
      w += item.weight;
    }
    var score = Math.round(sum / w);
    return Math.min(9, Math.max(1, score));
  }

  function bcsCategory(bcs) {
    if (bcs <= 3) return { id: 'thin', label: '過瘦' };
    if (bcs <= 5) return { id: 'ideal', label: '理想' };
    if (bcs <= 7) return { id: 'over', label: '過重' };
    return { id: 'obese', label: '肥胖' };
  }

  // 每高於 5 分約多 10% 體重（常見估法，只是粗估）。
  function idealWeight(kg, bcs) {
    if (!(kg > 0) || !(bcs > 5)) return kg;
    return kg / (1 + 0.1 * (bcs - 5));
  }

  // ---------- 每日熱量 ----------

  function nutrition(input) {
    var species = input.species;
    var kg = Number(input.kg);
    var bcs = Number(input.bcs) || null;
    var stage = findStage(species, input.stageId);
    var notes = [];
    if (!SPECIES_LABEL[species]) return { ok: false, error: '請先選狗或貓。' };
    if (!(kg >= 0.3 && kg <= 100)) return { ok: false, error: '請輸入 0.3 到 100 公斤之間的體重。' };
    if (!stage) return { ok: false, error: '請選生命階段。' };

    if (stage.factor === null) {
      return {
        ok: true,
        mode: 'special',
        notes: ['懷孕或哺乳期的熱量需求變化很大，會隨週數增加。這段時間請直接請獸醫訂量。']
      };
    }

    var result = { ok: true, rer: rer(kg), factor: stage.factor, mode: 'maintain', currentKg: kg };
    var isYoung = stage.id === 'young' || stage.id === 'growing' || stage.id === 'kitten';

    if (bcs && bcs <= 3) {
      result.mode = 'underweight';
      result.mer = rer(kg) * stage.factor;
      notes.push('體態偏瘦。先給獸醫看，排除生病造成的變瘦，再決定怎麼增重。下面的數字只是維持目前體重的量。');
    } else if (bcs && bcs >= 6 && !isYoung) {
      result.mode = 'loss';
      var ideal = idealWeight(kg, bcs);
      result.idealKg = ideal;
      result.factor = LOSS_FACTOR[species];
      result.rer = rer(ideal);
      result.mer = result.rer * result.factor;
      var pace = LOSS_PACE[species];
      result.weeklyLossKg = [kg * pace[0], kg * pace[1]];
      notes.push('體態偏胖，用「估計理想體重」算減重期熱量。理想體重只是粗估，請和獸醫一起確認。');
      if (species === 'cat') {
        notes.push('貓不能一下子少吃太多或斷食，可能傷肝。減量要慢，貓整天不吃就要看醫生。');
      }
      notes.push('每 2 到 4 週量一次體重，掉太快或沒變化都要調整。');
    } else {
      result.mer = rer(kg) * stage.factor;
      if (bcs && bcs >= 6 && isYoung) {
        notes.push('成長期的毛孩不要自己減量，體態問題請交給獸醫處理。');
      }
      notes.push('這是起始參考值，每隻個體差很多。依體重和體態每 2 到 4 週調整一次。');
    }

    result.low = result.mer * 0.9;
    result.high = result.mer * 1.1;

    var treatPct = input.treats ? 0.1 : 0;
    result.treatKcal = result.mer * treatPct;
    result.foodKcal = result.mer - result.treatKcal;
    if (input.treats) notes.push('零食、肉條、肉泥都算在內，最多佔每日熱量 1 成，正餐要跟著減。');

    var kcal100 = Number(input.kcalPer100g);
    if (kcal100 >= 50 && kcal100 <= 700) {
      result.gramsPerDay = (result.foodKcal / kcal100) * 100;
    } else if (input.kcalPer100g !== undefined && input.kcalPer100g !== '' && input.kcalPer100g !== null) {
      notes.push('飼料熱量看起來不太對，請看包裝上的「每 100 公克大卡」或「每公斤大卡 ÷ 10」。');
    }

    result.notes = notes;
    return result;
  }

  // ---------- 症狀初篩 ----------

  // level: 3 立即急診、2 24 小時內就診、1 這幾天預約門診
  var SYMPTOMS = [
    // 第 3 級
    { id: 'breath', level: 3, label: '呼吸很喘、很費力，或張口呼吸（貓張口呼吸一律當急診）', kw: ['喘', '呼吸困難', '呼吸費力', '呼吸很費力', '無法呼吸', '張口呼吸', '呼吸急促', '吸不到氣', '張嘴呼吸'] },
    { id: 'gums', level: 3, label: '牙齦或舌頭發紫、發灰，或白得像紙', kw: ['牙齦白', '牙齦紫', '舌頭紫', '牙齦發白', '牙齦蒼白', '舌頭發紫'] },
    { id: 'collapse', level: 3, label: '突然倒下、叫不醒、站不起來', kw: ['昏倒', '叫不醒', '倒下', '昏迷', '站不起來'] },
    { id: 'seizure', level: 3, label: '抽搐或癲癇發作', kw: ['抽搐', '癲癇', '抽筋', '口吐白沫'] },
    { id: 'urine_block', level: 3, label: '一直蹲廁所但尿不出來，或只尿幾滴（公貓特別危險）', kw: ['尿不出', '沒尿', '排不出尿', '無法排尿', '沒有尿', '只尿幾滴', '尿不太出'] },
    { id: 'bloat', level: 3, species: 'dog', label: '肚子很快脹大，一直想吐卻吐不出東西', kw: ['肚子脹', '乾嘔', '吐不出', '肚子變大'] },
    { id: 'toxin', level: 3, label: '可能吃到有毒的東西：巧克力、木糖醇、葡萄或葡萄乾、洋蔥、人吃的藥、老鼠藥；貓碰到百合', kw: ['巧克力', '木糖醇', '葡萄', '洋蔥', '百合', '老鼠藥', '吃到藥', '普拿疼', '誤食', '吃了藥', '吞了'] },
    { id: 'trauma', level: 3, label: '大量出血，或車禍、從高處摔落等嚴重外傷', kw: ['流血不止', '大量出血', '車禍', '摔下', '被撞', '骨折', '高處掉'] },
    { id: 'blood_gi', level: 3, label: '吐血，或拉出大量鮮血、黑色柏油狀的便', kw: ['吐血', '大量血便', '黑便', '柏油'] },
    { id: 'hind', level: 3, label: '後腳突然癱軟、拖著走，或腳掌摸起來冰冷', kw: ['後腳無力', '拖著走', '癱瘓', '後腳不能動', '腳冰'] },
    { id: 'heat', level: 3, label: '天熱後大喘、狂流口水、站不穩', kw: ['中暑', '熱衰竭', '狂流口水'] },
    { id: 'birth', level: 3, label: '生產時用力超過 30 分鐘還生不出來', kw: ['難產', '生不出'] },
    { id: 'eye_injury', level: 3, label: '眼睛受傷、眼球突出，或突然看不見', kw: ['眼睛受傷', '眼球突出', '看不見', '失明'] },
    // 第 2 級
    { id: 'vomit_many', level: 2, label: '24 小時內吐 3 次以上，或一直吐', kw: ['一直吐', '吐很多次', '狂吐', '吐了好幾次', '吐三次'] },
    { id: 'blood_streak', level: 2, label: '便便有一點血絲或黏液', kw: ['血絲', '黏液', '便便有血', '大便有血'] },
    { id: 'no_eat_cat', level: 2, species: 'cat', label: '超過 24 小時完全不吃東西', kw: ['不吃', '沒吃', '不吃飯', '都不吃', '食慾不振', '不進食', '吃不下', '不想吃'] },
    { id: 'no_eat_dog', level: 2, species: 'dog', label: '超過 48 小時完全不吃東西', kw: ['不吃', '沒吃', '不吃飯', '都不吃', '食慾不振', '不進食', '吃不下', '不想吃'] },
    { id: 'lethargy', level: 2, label: '精神很差、一直躲起來、叫也不太理人', kw: ['沒精神', '精神差', '精神不好', '躲起來', '不想動', '懶洋洋', '很虛弱'] },
    { id: 'limp_severe', level: 2, label: '跛腳，那隻腳完全不敢著地', kw: ['不敢著地', '腳不敢踩', '舉著腳'] },
    { id: 'eye_red', level: 2, label: '眼睛紅、瞇眼、一直流淚，或變混濁', kw: ['眼睛紅', '瞇眼', '流淚', '眼睛混濁', '眼睛霧'] },
    { id: 'urine_blood', level: 2, label: '尿裡有血、尿尿會痛或一直舔下面（但尿得出來）', kw: ['血尿', '尿血', '尿尿痛', '尿有血'] },
    { id: 'cough', level: 2, label: '咳嗽一天比一天嚴重，或咳到吐', kw: ['咳嗽', '一直咳', '咳到吐'] },
    { id: 'pain', level: 2, label: '碰到某個地方會叫、會咬人，或一直弓著背', kw: ['會痛', '哀叫', '弓背', '碰會叫', '一碰就叫'] },
    { id: 'swelling', level: 2, label: '臉或身體突然腫起來', kw: ['臉腫', '腫起來', '突然腫', '被蜂叮'] },
    // 第 1 級
    { id: 'vomit_few', level: 1, label: '吐了 1 到 2 次，吐完精神和食慾正常', kw: ['吐了', '嘔吐', '吐過', '吐一次', '吐毛球'] },
    { id: 'diarrhea', level: 1, label: '軟便或拉肚子，但精神和食慾正常', kw: ['軟便', '拉肚子', '腹瀉', '水便', '稀便'] },
    { id: 'drink_more', level: 1, label: '喝水和尿量明顯比以前多', kw: ['喝很多水', '喝水變多', '尿很多', '尿量變多', '一直喝水'] },
    { id: 'weight_loss', level: 1, label: '沒在減肥，體重卻一直掉', kw: ['變瘦', '體重下降', '瘦了', '體重掉'] },
    { id: 'itch', level: 1, label: '一直抓、舔或咬皮膚，掉毛、皮膚紅', kw: ['抓癢', '很癢', '一直抓', '掉毛', '皮膚紅', '紅疹', '一直舔'] },
    { id: 'ear', level: 1, label: '耳朵臭、耳垢多、一直甩頭或抓耳朵', kw: ['耳朵臭', '甩頭', '抓耳朵', '耳垢', '耳朵癢'] },
    { id: 'teeth', level: 1, label: '口臭、牙結石，或吃東西只咬一邊、掉飼料', kw: ['口臭', '牙結石', '牙齦紅', '牙齒', '嘴巴臭'] },
    { id: 'sneeze', level: 1, label: '打噴嚏、流清鼻水', kw: ['噴嚏', '鼻水'] },
    { id: 'lump', level: 1, label: '摸到慢慢變大的腫塊', kw: ['腫塊', '硬塊', '腫瘤', '一顆'] },
    { id: 'behavior', level: 1, label: '最近個性或作息變了，例如半夜亂叫、在廁所外尿尿', kw: ['亂尿', '亂叫', '半夜叫', '作息', '個性變'] },
    { id: 'limp_mild', level: 1, label: '走路有點怪，但那隻腳還會用', kw: ['跛', '瘸', '走路怪', '走路怪怪'] }
  ];

  var LEVELS = {
    3: {
      title: '立即送急診',
      action: '現在就出發。路上先打電話給急診動物醫院，說你們在路上和大概的狀況。不要等網路建議或觀察一晚。'
    },
    2: {
      title: '24 小時內就診',
      action: '今天或明天去看獸醫。等待時注意下方「直接改去急診」的狀況。'
    },
    1: {
      title: '這幾天預約門診',
      action: '請聯絡獸醫確認門診時間。症狀變嚴重就提早去。'
    },
    0: {
      title: '目前沒有勾選症狀',
      action: '持續觀察食慾、精神、喝水、大小便。有任何不對勁就回來勾選，或直接問獸醫。'
    }
  };

  var ESCALATE_IF = [
    '呼吸變喘、變費力，或牙齦發紫發白',
    '叫不醒、站不起來、抽搐',
    '一直蹲廁所卻尿不出來',
    '一直吐又喝不下水',
    '吐血或拉出黑色、大量帶血的便'
  ];

  function symptomsFor(species) {
    return SYMPTOMS.filter(function (s) {
      return !s.species || s.species === species;
    });
  }

  function findSymptom(id) {
    for (var i = 0; i < SYMPTOMS.length; i++) if (SYMPTOMS[i].id === id) return SYMPTOMS[i];
    return null;
  }

  // 關鍵字前面緊接著這些字，就當作「沒有」這個症狀。
  var NEGATIONS = ['沒有再', '沒有', '不太', '不會', '不再', '沒再', '沒', '不', '無', '未'];

  function isNegated(text, idx) {
    var before = text.slice(Math.max(0, idx - 4), idx);
    for (var i = 0; i < NEGATIONS.length; i++) {
      var w = NEGATIONS[i];
      if (before.length >= w.length && before.slice(before.length - w.length) === w) return true;
    }
    return false;
  }

  // 示範版的文字解析：把飼主的白話描述對到症狀清單。
  // 本機規則先處理，之後才合併模型結果。
  function gumAlert(raw) {
    const t=String(raw).normalize('NFKC').replace(/\s/g,'');
    const matches=t.matchAll(/(?:牙齦|牙肉|舌頭|舌色|舌)(?:的?顏色|現在|今天|突然|開始|有點|看起來|都|變得|變成|呈現|呈|變|發|泛|很|偏|是|暗|慘|蒼|灰|深){0,6}(?:紫|青|白|灰|藍)/g);
    for(const m of matches) {
      if(!/(?:沒有|沒|無|未曾|未|不是|並非|不會|不再|否認)(?:看到|出現|發現|明顯)?$/.test(t.slice(0,m.index))) return m[0];
    }
    return '';
  }
  function parseText(text, species) {
    var found = [];
    var hits = {};
    if (!text) return found;
    var t = String(text).normalize('NFKC').replace(/\s+/g, '');
    const alert=gumAlert(t);
    if(alert) {found.push({id:'gums',keyword:alert});hits.gums=true;}
    var counts = /(?:嘔)?吐(?:了)?(\d+|[一二兩三四五六七八九十]+)次/g;
    var count;
    while ((count = counts.exec(t))) {
      if (isNegated(t, count.index)) continue;
      var many = Number(count[1]) >= 3 || /[三四五六七八九十]/.test(count[1]);
      var id = many ? 'vomit_many' : 'vomit_few';
      if (!many && !/^(?:[12一二兩])$/.test(count[1])) continue;
      if (!hits[id]) found.push({ id: id, keyword: count[0] });
      hits[id] = true;
    }
    var list = symptomsFor(species);
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if(s.id==="gums") continue;
      for (var k = 0; k < s.kw.length; k++) {
        var kw = s.kw[k];
        var from = 0;
        var idx;
        var matched = false;
        while ((idx = t.indexOf(kw, from)) !== -1) {
          if (!isNegated(t, idx)) {
            matched = true;
            break;
          }
          from = idx + 1;
        }
        if (matched) {
          if (!hits[s.id]) {
            hits[s.id] = true;
            found.push({ id: s.id, keyword: kw });
          }
          break;
        }
      }
    }
    // 同時抓到「一直吐」和「吐了」時，只留比較嚴重的那個
    if (hits.vomit_many && hits.vomit_few) {
      found = found.filter(function (f) { return f.id !== 'vomit_few'; });
    }
    // 「大量血便」已抓到時，不再多抓「血絲」
    if (hits.blood_gi && hits.blood_streak) {
      found = found.filter(function (f) { return f.id !== 'blood_streak'; });
    }
    // 「拖著走」「不敢著地」已抓到時，不再多抓輕微跛腳
    if ((hits.limp_severe || hits.hind) && hits.limp_mild) {
      found = found.filter(function (f) { return f.id !== 'limp_mild'; });
    }
    return found;
  }

  // ctx: { species, ageMonths, sex: 'male'|'female'|'', bcs, duration: 'today'|'1-2d'|'3-7d'|'7d+' }
  function triage(selectedIds, ctx) {
    ctx = ctx || {};
    var species = ctx.species;
    var reasons = [];
    var notes = [];
    var level = 0;
    var picked = [];
    var allowed = {};
    symptomsFor(species).forEach(function (s) { allowed[s.id] = true; });

    (selectedIds || []).forEach(function (id) {
      var s = findSymptom(id);
      if (s && allowed[id]) picked.push(s);
    });

    picked.forEach(function (s) {
      if (s.level > level) level = s.level;
    });
    // 自動比對只引用飼主寫的字，不把清單上的其他情況當成已發生的事。
    function labelFor(s) {
      var keyword = ctx.parsed && ctx.parsed[s.id];
      return keyword ? '文字比對「' + keyword + '」（待確認）' : s.label;
    }
    picked.forEach(function (s) {
      if (s.level === level && level > 0) reasons.push(labelFor(s));
    });

    var ids = {};
    picked.forEach(function (s) { ids[s.id] = true; });

    var ageM = Number(ctx.ageMonths);
    var hasAge = ctx.ageMonths !== undefined && ctx.ageMonths !== null && ctx.ageMonths !== '' && !isNaN(ageM);
    var young = hasAge && ageM < 6;
    var senior = hasAge && species && ageM >= SENIOR_AGE[species] * 12;
    var gi = ids.vomit_few || ids.diarrhea;

    if (level < 2 && gi && (young || senior)) {
      level = 2;
      reasons = [young ? '未滿 6 個月的幼小毛孩出現腸胃症狀，比較容易脫水' : '年長毛孩出現腸胃症狀，比較容易脫水或有潛在疾病'];
    }
    if (level < 2 && ids.vomit_few && ids.diarrhea) {
      level = 2;
      reasons = ['同時有嘔吐和拉肚子，容易脫水'];
    }
    if (level < 2 && ids.diarrhea && (ctx.duration === '3-7d' || ctx.duration === '7d+')) {
      level = 2;
      reasons = ['拉肚子已經持續至少 3 天'];
    }

    if (level === 1 && (ctx.duration === '3-7d' || ctx.duration === '7d+')) {
      notes.push('症狀已經持續好幾天，建議這週內就安排門診。');
    }
    if (species === 'cat' && ctx.sex === 'male' && (ids.urine_blood || ids.behavior)) {
      notes.push('公貓尿道比較細。只要變成一直蹲卻尿不出來，就立刻去急診。');
    }
    if (species === 'cat' && ids.no_eat_cat && Number(ctx.bcs) >= 6) {
      notes.push('偏胖的貓不吃東西，發生脂肪肝的風險更高，不要拖。');
    }
    if (ids.toxin) {
      notes.push('如果知道吃了什麼，把包裝或剩下的東西一起帶去，並記下大概的時間和份量。不要自己催吐。');
    }
    if (picked.length >= 3 && level < 3) {
      notes.push('同時有好幾個症狀，看診時一項一項講給獸醫聽。');
    }

    return {
      level: level,
      title: LEVELS[level].title,
      action: LEVELS[level].action,
      reasons: reasons,
      notes: notes,
      escalateIf: level === 3 ? [] : ESCALATE_IF.slice(),
      picked: picked.map(function (s) { return { id: s.id, label: labelFor(s), level: s.level }; })
    };
  }

  // ---------- 看診摘要 ----------

  var DURATION_LABEL = {
    today: '今天才開始',
    '1-2d': '1 到 2 天',
    '3-7d': '3 到 7 天',
    '7d+': '超過一週'
  };

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function formatAge(ageMonths) {
    if (ageMonths === null || ageMonths === undefined || ageMonths === '' || isNaN(Number(ageMonths))) return '未填';
    var m = Number(ageMonths);
    var y = Math.floor(m / 12);
    var r = m % 12;
    if (y === 0) return r + ' 個月';
    return r ? y + ' 歲 ' + r + ' 個月' : y + ' 歲';
  }

  function buildSummary(data, now) {
    var d = now || new Date();
    var lines = [];
    var p = data.pet || {};
    lines.push('【看診前摘要】飼主自填，僅供獸醫參考');
    lines.push('日期：' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()));
    lines.push('');
    lines.push('■ 基本資料');
    var sexTxt = p.sex === 'male' ? '公' : p.sex === 'female' ? '母' : '未填';
    var neuTxt = p.neutered === true ? '已結紮' : p.neutered === false ? '未結紮' : '結紮未填';
    lines.push((p.name ? '名字：' + p.name + '｜' : '') + '物種：' + (SPECIES_LABEL[p.species] || '未填') + '｜年齡：' + formatAge(p.ageMonths));
    lines.push('性別：' + sexTxt + '、' + neuTxt + '｜體重：' + (p.kg >= 0.3 && p.kg <= 100 ? p.kg + ' 公斤' : '未填'));
    if (p.diet) lines.push('目前吃的：' + p.diet);

    lines.push('');
    lines.push('■ 體態');
    if (data.bcs) {
      lines.push('飼主自評 BCS ' + data.bcs + '/9（' + bcsCategory(data.bcs).label + '）');
    } else {
      lines.push('未評估');
    }

    var n = data.nutrition;
    if (n && n.ok && n.mode !== 'special') {
      lines.push('');
      lines.push('■ 熱量參考（公式估算，請獸醫確認）');
      lines.push('每日約 ' + Math.round(n.mer) + ' 大卡' + (n.mode === 'loss' ? '（減重期，估計理想體重 ' + round(n.idealKg, 1) + ' 公斤）' : ''));
    }

    lines.push('');
    lines.push('■ 症狀');
    var t = data.triage;
    if (t && t.picked && t.picked.length) {
      t.picked.forEach(function (s) { lines.push('・' + s.label); });
      lines.push('開始多久：' + (DURATION_LABEL[data.duration] || '未填'));
    } else {
      lines.push('沒有勾選症狀');
    }
    if (data.freeText) lines.push('飼主描述：' + data.freeText);

    if (t) {
      lines.push('');
      lines.push('■ 初篩結果（規則式工具，非診斷）');
      lines.push(t.title);
      t.reasons.forEach(function (r) { lines.push('依據：' + r); });
    }

    if (data.questions) {
      lines.push('');
      lines.push('■ 想問獸醫的問題');
      lines.push(data.questions);
    }
    lines.push('估算示例，不是餵食或減重指示，請帶給獸醫確認','本作品提供之資訊僅供輔助參考，不能取代獸醫師之診斷、治療或專業建議。貓犬之健康與營養需求可能因個體狀況而異，如有健康疑慮或需要調整飲食與照護方式，請諮詢合格獸醫師。'); return lines.join('\n');
  }

  // 離線示例由團隊撰寫。用字元雙連詞的 Dice 相似度做最近鄰分類，低分不猜。
  const examples = {
    urine_block:['跑了好多趟砂盆卻一滴都擠不出來','蹲了半天砂盆裡還是乾的'],
    breath:['吸氣的時候肚子很用力','張著嘴巴很用力在呼吸'],
    vomit_few:['把剛吃的飼料都吐回來了','早餐全都吐回來了'],
    lethargy:['整天趴著不肯起來玩','平常愛玩的球都不理了'],
    diarrhea:['大便像水一樣','便便變得水水的'],
    drink_more:['水碗一下子就見底了','最近一直跑去喝水']
  };
  const en = Object.fromEntries(SYMPTOMS.map((s,i)=>[s.id,[
    'breathing difficulty','abnormal gum colour','collapse','seizure','difficulty passing urine',
    'abdominal distension or retching','possible toxin exposure','trauma or bleeding','GI bleeding',
    'hind limb weakness','heat stress','labour difficulty','eye injury or vision loss',
    'repeated vomiting','blood or mucus in stool','reduced appetite','reduced appetite','lethargy',
    'severe limping','eye changes','urinary signs','cough','pain','swelling','vomiting',
    'loose stools','increased drinking or urination','weight loss','skin signs','ear signs',
    'dental signs','sneezing','lump','behaviour change','limping'
  ][i]]));
  const asks = {
    onset:['最早何時發生？','When did it start?'], count:['共發生幾次？','How many episodes?'],
    intake:['吃喝和平常有何不同？','Any change in intake?'], urine:['上次正常排尿時間？','Last normal urination?'],
    exposure:['近期用藥或可能誤食？','Medication or possible exposure?'],
    verify:['請核對症狀與時間','Verify signs and timing']
  };
  const unique = a=>[...new Set(a)];
  function nearest(part) {
    if (/沒有|並未|不曾|沒再|不再|不是|無此/.test(part)) return;
    const grams = s=>new Set(Array.from(s.slice(1),(_,i)=>s.slice(i,i+2)));
    const a=grams(part);
    let score=0.56, best;
    for(const [id,list] of Object.entries(examples)) for(const sample of list) {
      const b=grams(sample);
      const value=2*[...a].filter(g=>b.has(g)).length/(a.size+b.size);
      if(value>score){score=value; best=id;}
    }
    return best;
  }

  function extract(text,species) {
    const raw=text.normalize('NFKC');
    const hits=parseText(raw,species);
    const symptoms=hits.map(h=>h.id);
    const denials=[];
    for(const part of raw.split(/[，。！？、；,;!?\n]/)) {
      const id=nearest(part.trim());
      if(id && id!=='gums' && !symptoms.includes(id)) symptoms.push(id);
      for(const s of symptomsFor(species)) for(const word of s.kw.concat(s.id==='vomit_few'?['吐']:[])) {
        const i=part.indexOf(word);
        if(i>=0 && isNegated(part,i) && !(word==='吐' && part.slice(i).startsWith('吐血'))) denials.push(s.id);
      }
    }
    const duration=raw.match(/(?:過去|持續|已經|這)?[0-9一二兩三四五六七八九十半幾]+(?:個)?(?:小時|分鐘|天|週|星期|月)|(?:昨天|今天|前天|昨晚|今早|早上|剛剛|今晚)/)?.[0]||'';
    const frequency=unique(raw.match(/(?:每[日天週]|一天)?[0-9一二兩三四五六七八九十好幾]+(?:次|回|趟)|反覆|一直/g)||[]).join('、');
    const pending=[];
    if(!duration) pending.push('onset');
    if(!frequency) pending.push('count');
    if(symptoms.includes('urine_block')) pending.push('urine');
    if(!/吃|食慾|喝水/.test(raw)) pending.push('intake');
    pending.push('verify');
    return {symptoms,duration,frequency,negations:unique(denials).filter(id=>!symptoms.includes(id)),pending,risk:0};
  }

  // 同一份 JSON Schema 供兩家模型使用。禁止帶入任意建議、藥名或 HTML。
  function schemaFor(species) {
    const arr=values=>({type:'array',items:{type:'string',enum:values}});
    const codes=symptomsFor(species).map(s=>s.id);
    const properties={symptoms:arr(codes),duration:{type:'string'},frequency:{type:'string'},
      negations:arr(codes),pending:arr(Object.keys(asks)),risk:{type:'integer',enum:[0,1,2,3]}};
    return {type:'object',additionalProperties:false,required:Object.keys(properties),properties};
  }
  function parseModel(json,species,source) {
    const x=JSON.parse(json), schema=schemaFor(species);
    if(!x || Object.keys(x).length!==schema.required.length || ![0,1,2,3].includes(x.risk)) throw Error('schema');
    for(const k of ['symptoms','negations','pending']) {
      if(!Array.isArray(x[k]) || x[k].length>35 || x[k].some(v=>!schema.properties[k].items.enum.includes(v))) throw Error('codes');
      x[k]=unique(x[k]);
    }
    for(const k of ['duration','frequency']) {
      const v=x[k];
      if(typeof v!=='string'||v.length>24||!source.includes(v)|| /[\r\n<>]/.test(v)) throw Error('evidence');
    }
    if(x.negations.some(id=>x.symptoms.includes(id))) throw Error('conflict');
    return x;
  }
  function guard(base,risk) {
    const level=Math.max(base.level,[0,1,2,3].includes(risk)?risk:0);
    if(level===base.level) return base;
    return {...base,level,...LEVELS[level],reasons:['模型提示較高急迫性，請立即向獸醫核對。',...base.reasons],
      escalateIf:level===3?[]:base.escalateIf};
  }
  function mergeFacts(local,live) {
    if(!live) return local;
    const symptoms=unique([...local.symptoms,...live.symptoms]);
    return {symptoms, duration:live.duration||local.duration, frequency:live.frequency||local.frequency,
      negations:unique([...local.negations,...live.negations]).filter(id=>!symptoms.includes(id)),
      pending:unique([...live.pending,...local.pending]),risk:live.risk};
  }

  // 恆速模型 x=[kg, kg/week]，每週一步，H=[1,0]，Q=q*[.5,1]'*[.5,1]。
  function kalman(values,noise=0.05) {
    if(!Array.isArray(values)||values.some(v=>!Number.isFinite(v)||v<0.3||v>100) ||
        !Number.isFinite(noise)||noise<=0) throw RangeError('measurements');
    let w=values[0],v=0, a=noise**2,b=0,c=(w*.02)**2;
    const r=noise**2,q=(w*.003)**2;
    return values.map((z,i)=>{
      let outlier=false;
      if(i) {
        w+=v;
        a+=2*b+c+q/4; b+=c+q/2; c+=q;
        const residual=z-w,S=a+r;
        outlier=Math.abs(residual)>3*Math.sqrt(S);
        if(!outlier) {
          w+=a/S*residual; v+=b/S*residual;
          c-=b*b/S; b*=r/S; a*=r/S;
        }
      }
      return {raw:z,weight:w,velocity:v,outlier,variance:a};
    });
  }
  function adjustment(points,grams,eligible) {
    if(!eligible || !(grams>0) || points.length<4 || points.slice(-2).some(p=>p.outlier) ||
       points.filter(p=>!p.outlier).length<4) return null;
    const p=points.at(-1),ratio=p.velocity/p.weight;
    if(!Number.isFinite(ratio)||Math.abs(ratio)>=.01) return null;
    const delta=Math.abs(ratio)<.002?0:-Math.sign(ratio)*Math.floor(grams*.03);
    return {grams:Math.round(grams)+delta,delta};
  }

  function timeEN(v) {
    return (v||'').replace(/昨天/g,'yesterday').replace(/今天/g,'today').replace(/前天/g,'two days ago')
      .replace(/昨晚/g,'last night').replace(/今早|早上/g,'this morning').replace(/剛剛/g,'just now').replace(/今晚/g,'tonight')
      .replace(/過去|持續|已經|這|個/g,'').replace(/十([一二三四五六七八九])?/g,(_,d)=>String(10+(d?'一二三四五六七八九'.indexOf(d)+1:0)))
      .replace(/[一二兩三四五六七八九]/g,d=>'1223456789'['一二兩三四五六七八九'.indexOf(d)])
      .replace(/半/g,'0.5').replace(/好?幾/g,'several').replace(/每天|每日/g,'daily ').replace(/小時/g,' h')
      .replace(/天/g,' d').replace(/分鐘/g,' min').replace(/週|星期/g,' wk').replace(/月/g,' mo')
      .replace(/次|回|趟/g,' times').replace(/一直|反覆/g,'repeatedly').replace(/、/g,', ')||'unknown';
  }
  function sbar(data,now) {
    const p=data.pet, t=data.triage, f=data.facts||extract(data.freeText||'',p.species), n=data.nutrition;
    const age=formatAge(p.ageMonths), kg=p.kg>=.3&&p.kg<=100?p.kg+' kg':'—';
    const labels=t.picked.map(s=>shortLabel(s.id)).join('、')||'待確認';
    const denied=f.negations.filter(id=>!t.picked.some(s=>s.id===id));
    const pending=f.pending.length?f.pending:['verify'];
    const duration=DURATION_LABEL[data.duration]||f.duration||'未填';
    const engDuration=({'today':'today','1-2d':'1–2 d','3-7d':'3–7 d','7d+':'>1 wk'})[data.duration]||timeEN(f.duration);
    const trend=data.trend;
    const lines=['PawPrep  /  SBAR     '+(now||new Date()).toLocaleDateString('sv-SE'),
      '非醫療診斷，緊急狀況請直接就醫','',
      'S　主訴  /  Situation'];
    const segments=(data.freeText||'').split(/[。！；!?;\n]/).filter(Boolean).map(v=>extract(v,p.species));
    const history=segments.filter(seg=>seg.symptoms.some(id=>t.picked.some(item=>item.id===id)));
    if(history.length>1) {
      const mentioned=new Set();
      for(const seg of history) {
        const ids=seg.symptoms.filter(id=>t.picked.some(item=>item.id===id));
        ids.forEach(id=>mentioned.add(id));
        lines.push('待核對　'+ids.map(shortLabel).join('、')+'｜'+(seg.duration||'時間待補')+' · '+(seg.frequency||'次數待補'),
          'Verify: '+ids.map(id=>en[id]).join(', ')+' · '+timeEN(seg.duration)+' · '+timeEN(seg.frequency));
      }
      for(const {id} of t.picked) if(!mentioned.has(id)) lines.push('待核對　'+shortLabel(id)+' / Verify: '+en[id]);
      if(data.duration) lines.push('自填時間 / Reported onset: '+duration+' · '+engDuration);
    } else lines.push('待核對　'+labels+'｜'+duration+'｜'+(f.frequency||'次數待確認'),
      'Reported / verify: '+(t.picked.map(s=>en[s.id]).join(', ')||'unclear')+' · '+engDuration+' · '+timeEN(f.frequency));
    if(denied.length) lines.push('否認（待核對） / Denied: '+denied.map(id=>shortLabel(id)+' · '+en[id]).join('、'));
    if(data.freeText) lines.push('飼主原話 / Original: '+data.freeText);
    lines.push('','B　背景  /  Background',
      [p.name,SPECIES_LABEL[p.species]+' / '+p.species,age+' / '+(age==='未填'?'—':p.ageMonths+' mo'),
       {male:'公 / M',female:'母 / F'}[p.sex],p.neutered===null?'':p.neutered?'已結紮 / neutered':'未結紮 / intact',kg,
       data.bcs?'BCS '+data.bcs+'/9':'',n?.mer?'估計 / est. '+Math.round(n.mer)+' kcal/day':''].filter(Boolean).join(' · '));
    if(p.diet) lines.push('飲食 / Diet: '+p.diet);
    if(trend) lines.push('濾波估計 / Estimate: '+trend.weight.toFixed(2)+' kg · '+trend.velocity.toFixed(3)+' kg/week'+(trend.outlier?'（待複測 / recheck）':''));
    lines.push('','A　初篩  /  Assessment', t.title+'  /  '+['Unclassified','Book a visit','See a vet within 24 h','Emergency care now'][t.level??0],
      t.level===null?'尚未分級':'規則 '+t.floor+' → 最終 '+t.level+'  /  Rule floor → final · '+data.source,
      '','R　就醫與待確認事項  /  Recommendation',
      ['請洽獸醫確認 / Contact a vet','預約門診 / Arrange a visit','今天聯絡獸醫 / Call a vet today','立即出發，勿等摘要 / Go now, do not wait'][t.level??0],
      ...pending.map(k=>asks[k].join(' / ')));
    if(data.questions) lines.push('飼主提問 / Questions: '+data.questions);
    lines.push('估算示例，不是餵食或減重指示，請帶給獸醫確認','本作品提供之資訊僅供輔助參考，不能取代獸醫師之診斷、治療或專業建議。貓犬之健康與營養需求可能因個體狀況而異，如有健康疑慮或需要調整飲食與照護方式，請諮詢合格獸醫師。'); return lines.join('\n');
  }
  function shortLabel(id) {
    return ({breath:'呼吸異常',urine_block:'排尿困難',vomit_few:'嘔吐',vomit_many:'頻繁嘔吐',lethargy:'精神變差',
      no_eat_cat:'食慾下降',no_eat_dog:'食慾下降',diarrhea:'腹瀉',toxin:'疑似誤食'})[id]||findSymptom(id).label.split(/[、，（：]/)[0];
  }
  var Core = {
    schemaFor,parseModel,extract,guard,mergeFacts,kalman,adjustment,sbar,
    STAGES: STAGES,
    BCS_TEXT: BCS_TEXT,
    BCS_QUIZ: BCS_QUIZ,
    SYMPTOMS: SYMPTOMS,
    LEVELS: LEVELS,
    DURATION_LABEL: DURATION_LABEL,
    rer: rer,
    round: round,
    ageInMonths: ageInMonths,
    suggestStage: suggestStage,
    findStage: findStage,
    bcsFromQuiz: bcsFromQuiz,
    bcsCategory: bcsCategory,
    idealWeight: idealWeight,
    nutrition: nutrition,
    symptomsFor: symptomsFor,
    parseText: parseText,
    triage: triage,
    formatAge: formatAge,
    buildSummary: buildSummary
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  root.PawCore = Core;

  // ---------- 介面 ----------

  if (typeof document === 'undefined') return;

  var state = {
    species: 'dog',
    bcs: null,
    quiz: {},
    selected: {},
    parsed: {},
    stageTouched: false
  };

  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function readPet() {
    var sexEl = document.querySelector('input[name="sex"]:checked');
    var neuEl = document.querySelector('input[name="neutered"]:checked');
    var years = $('ageYears').value;
    var months = $('ageMonths').value;
    var hasAge = years !== '' || months !== '';
    return {
      name: $('petName').value.trim(),
      species: state.species,
      ageMonths: hasAge ? ageInMonths(years, months) : '',
      sex: sexEl ? sexEl.value : '',
      neutered: neuEl ? neuEl.value === 'yes' : null,
      kg: $('weight').value === '' ? '' : Number($('weight').value),
      diet: $('diet').value.trim()
    };
  }

  // 分頁
  function showTab(name) {
    var tabs = document.querySelectorAll('[data-tab]');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-tab') === name;
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
      tabs[i].tabIndex = on ? 0 : -1;
      if (on) {
        var bar = tabs[i].parentElement;
        bar.scrollLeft += tabs[i].getBoundingClientRect().left - bar.getBoundingClientRect().left - (bar.clientWidth - tabs[i].offsetWidth) / 2;
      }
    }
    var panels = document.querySelectorAll('[data-panel]');
    for (var j = 0; j < panels.length; j++) {
      panels[j].hidden = panels[j].getAttribute('data-panel') !== name;
    }
    if (name === 'summary') renderSummary();
    if (name === 'trend') renderTrend();
    if (name !== 'symptoms') $('secret').value='';
    if (name === 'food') renderNutrition();
  }

  function setupTabs() {
    var tabs = document.querySelectorAll('[data-tab]');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function (e) {
        showTab(e.currentTarget.getAttribute('data-tab'));
      });
    }
    var nexts = document.querySelectorAll('[data-go]');
    for (var k = 0; k < nexts.length; k++) {
      nexts[k].addEventListener('click', function (e) {
        showTab(e.currentTarget.getAttribute('data-go'));
        var top = $('tabs');
        if (top && top.scrollIntoView) top.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  // 基本資料
  function renderStages() {
    var sel = $('stage');
    var current = sel.value;
    clear(sel);
    var blank = el('option', null, '請選生命階段');
    blank.value = '';
    sel.appendChild(blank);
    STAGES[state.species].forEach(function (s) {
      var o = el('option', null, s.label);
      o.value = s.id;
      sel.appendChild(o);
    });
    if (state.stageTouched && findStage(state.species, current)) sel.value = current;
    else autoStage();
  }

  function autoStage() {
    var p = readPet();
    $('stage').value = suggestStage(state.species, p.ageMonths, p.neutered);
  }

  function setSpecies(sp) {
    var changed = state.species !== sp;
    if (changed) state.stageTouched = false;
    state.species = sp;
    var btns = document.querySelectorAll('button[data-species]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-pressed', btns[i].getAttribute('data-species') === sp ? 'true' : 'false');
    }
    document.body.setAttribute('data-species', sp);
    renderStages();
    // 換物種時，拿掉不適用的症狀
    var allowed = {};
    symptomsFor(sp).forEach(function (s) { allowed[s.id] = true; });
    Object.keys(state.selected).forEach(function (id) { if (!allowed[id]) delete state.selected[id]; });
    if (changed && state.bcs) setBcs(state.bcs, state.bcsSource);
    if (changed) {
      series=[];sampled=false;localUpdate(false);
      return;
    }
    renderSymptoms();
    renderTriage();
    renderNutrition();
  }

  // 體態
  function renderBcsScale() {
    var wrap = $('bcsScale');
    clear(wrap);
    for (var i = 1; i <= 9; i++) {
      var b = el('button', 'bcs-dot bcs-' + bcsCategory(i).id, String(i));
      b.type = 'button';
      b.setAttribute('data-bcs', i);
      b.setAttribute('aria-pressed', state.bcs === i ? 'true' : 'false');
      b.setAttribute('aria-label', 'BCS ' + i + ' 分，' + bcsCategory(i).label);
      b.addEventListener('click', function (e) {
        setBcs(Number(e.currentTarget.getAttribute('data-bcs')), 'manual');
      });
      wrap.appendChild(b);
    }
  }

  function renderQuiz() {
    var wrap = $('bcsQuiz');
    clear(wrap);
    BCS_QUIZ.forEach(function (item) {
      var fs = el('fieldset', 'quiz-item');
      fs.appendChild(el('legend', null, item.q));
      item.options.forEach(function (opt, idx) {
        var lab = el('label', 'choice');
        var inp = document.createElement('input');
        inp.type = 'radio';
        inp.name = 'quiz_' + item.id;
        inp.value = idx;
        inp.checked = state.quiz[item.id] === idx;
        inp.addEventListener('change', function () {
          state.quiz[item.id] = idx;
          var s = bcsFromQuiz(state.quiz);
          if (s) setBcs(s, 'quiz');
        });
        lab.appendChild(inp);
        lab.appendChild(el('span', null, opt.t));
        fs.appendChild(lab);
      });
      wrap.appendChild(fs);
    });
  }

  function setBcs(score, source) {
    state.bcs = score;
    state.bcsSource = source;
    var dots = document.querySelectorAll('[data-bcs]');
    for (var i = 0; i < dots.length; i++) {
      dots[i].setAttribute('aria-pressed', Number(dots[i].getAttribute('data-bcs')) === score ? 'true' : 'false');
    }
    var out = $('bcsResult');
    clear(out);
    var cat = bcsCategory(score);
    var head = el('p', 'result-head cat-' + cat.id);
    head.appendChild(el('strong', null, 'BCS ' + score + ' / 9　' + cat.label));
    out.appendChild(head);
    out.appendChild(el('p', null, BCS_TEXT[score]));
    if (source === 'quiz') out.appendChild(el('p', 'muted', '這是從三個問題推算的分數，可以直接點上方數字修正。'));
    if (state.species === 'cat') {
      out.appendChild(el('p', 'muted', '貓肚子下方常有一塊鬆鬆會晃的皮，不一定是胖。以肋骨和腰身為主來判斷。'));
    }
    if (score <= 3) out.appendChild(el('p', 'warn', '偏瘦可能是生病的訊號，特別是最近才瘦下來的。建議讓獸醫看一下。'));
    if (score >= 8) out.appendChild(el('p', 'warn', '肥胖會增加關節、糖尿病等問題的風險。建議和獸醫訂一個慢慢減的計畫。'));
    renderNutrition();
    renderTriage();
  }

  // 熱量
  function renderNutrition() {
    var p = readPet();
    var out = $('foodResult');
    if (!out) return;
    clear(out);
    if (p.kg === '') {
      out.appendChild(el('p', 'muted', '先在「基本資料」填體重，這裡就會算出來。'));
      return;
    }
    var r = nutrition({
      species: state.species,
      kg: p.kg,
      stageId: $('stage').value,
      bcs: state.bcs,
      kcalPer100g: $('kcal100').value,
      treats: $('treats').checked
    });
    state.lastNutrition = r;
    if (!r.ok) {
      out.appendChild(el('p', 'warn', r.error));
      return;
    }
    if (r.mode === 'special') {
      r.notes.forEach(function (n) { out.appendChild(el('p', 'warn', n)); });
      return;
    }
    var big = el('div', 'big-number');
    big.appendChild(el('span', 'num', String(Math.round(r.mer))));
    big.appendChild(el('span', 'unit', '大卡／天'));
    out.appendChild(big);
    out.appendChild(el('p', 'muted', '可在 ' + Math.round(r.low) + '–' + Math.round(r.high) + ' 大卡之間調整'));

    var dl = el('dl', 'facts');
    function row(k, v) { dl.appendChild(el('dt', null, k)); dl.appendChild(el('dd', null, v)); }
    if (r.mode === 'loss') {
      row('模式', '減重期');
      row('估計理想體重', round(r.idealKg, 1) + ' 公斤（目前 ' + r.currentKg + ' 公斤）');
      row('建議每週減', round(r.weeklyLossKg[0], 2) + '–' + round(r.weeklyLossKg[1], 2) + ' 公斤');
    } else if (r.mode === 'underweight') {
      row('模式', '先看醫生，暫時維持');
    } else {
      row('模式', '維持目前體重');
    }
    row('靜止能量 RER', Math.round(r.rer) + ' 大卡（70 × 體重^0.75）');
    row('乘上係數', String(r.factor));
    if (r.treatKcal) row('零食上限', Math.round(r.treatKcal) + ' 大卡');
    if (r.gramsPerDay) row('正餐份量', Math.round(r.gramsPerDay) + ' 公克／天（約 ' + Math.round(r.gramsPerDay / 2) + ' 公克 × 2 餐）');
    out.appendChild(dl);
    r.notes.forEach(function (n) { out.appendChild(el('p', 'note', n)); });
  }

  // 症狀
  var GROUPS = [
    { level: 3, title: '這些是急症', hint: '有任何一項就直接去急診' },
    { level: 2, title: '盡快就診', hint: '24 小時內看獸醫' },
    { level: 1, title: '可以預約門診', hint: '這幾天安排看診' }
  ];

  function renderSymptoms() {
    var wrap = $('symptomList');
    clear(wrap);
    var list = symptomsFor(state.species);
    GROUPS.forEach(function (g) {
      var fs = el('fieldset', 'sym-group lv' + g.level);
      var lg = el('legend');
      lg.appendChild(el('span', 'lv-title', g.title));
      lg.appendChild(el('span', 'lv-hint', g.hint));
      fs.appendChild(lg);
      list.filter(function (s) { return s.level === g.level; }).forEach(function (s) {
        var lab = el('label', 'choice sym');
        var inp = document.createElement('input');
        inp.type = 'checkbox';
        inp.value = s.id;
        inp.id = 'sym_' + s.id;
        inp.checked = !!state.selected[s.id];
        inp.addEventListener('change', function (e) {
          delete state.parsed[s.id];
          if (e.currentTarget.checked) state.selected[s.id] = true;
          else delete state.selected[s.id];
          renderTriage();
        });
        lab.appendChild(inp);
        lab.appendChild(el('span', null, s.label));
        fs.appendChild(lab);
      });
      wrap.appendChild(fs);
    });
  }

  function currentTriage() {
    var p = readPet();
    var dur = document.querySelector('input[name="duration"]:checked');
    const raw=parseText($('freeText').value,state.species);
    const parsed={...state.parsed};
    const ids=Object.keys(state.selected);
    for(const h of raw) if(findSymptom(h.id).level===3 && !ids.includes(h.id)){
      ids.push(h.id);parsed[h.id]=h.keyword;
    }
    const base=triage(ids, {
      species: state.species,
      ageMonths: p.ageMonths,
      sex: p.sex,
      bcs: state.bcs,
      parsed,
      duration: dur ? dur.value : ''
    });
    if(!ids.length && !aiRisk) {
      const uncertain=$('freeText').value.trim();
      return {...base,level:null,floor:null,title:uncertain?'尚未可靠辨識症狀，不能排除急症，請聯絡獸醫':'尚未輸入症狀',action:'請補充症狀或勾選下方項目。如有急症，請立即就醫。'};
    }
    return {...guard(base,aiRisk),floor:base.level};
  }

  function renderTriage() {
    var out = $('triageResult');
    if (!out) return;
    clear(out);
    var t = currentTriage();
    const lock=$('guard');
    lock.className='level-'+t.level;
    lock.textContent=t.level===null?'尚未分級':t.level||facts?'規則 '+t.floor+' 級　'+(aiRisk?(source.startsWith('Live')?'模型 ':'模擬模型 ')+aiRisk+' 級　':'')+'→　'+t.title+(t.floor>aiRisk&&aiRisk?'　·　已阻擋降級':t.floor===3?'　·　急症鎖定':''):'';
    const pre=$('parseResult').querySelector('pre');
    if(pre&&facts) pre.textContent=JSON.stringify({...facts,risk:t.level===null?null:aiRisk,ruleFloor:t.floor,finalRisk:t.level},null,2);
    out.className = 'triage-card level-' + t.level;
    out.appendChild(el('p', 'triage-level', t.title));
    out.appendChild(el('p', 'triage-action', t.action));
    if (t.reasons.length) {
      out.appendChild(el('p', 'sub', '判斷依據'));
      var ul = el('ul');
      t.reasons.forEach(function (r) { ul.appendChild(el('li', null, r)); });
      out.appendChild(ul);
    }
    t.notes.forEach(function (n) { out.appendChild(el('p', 'note', n)); });
    if (t.escalateIf.length && t.level > 0) {
      out.appendChild(el('p', 'sub', '出現下面任何一項，直接改去急診'));
      var ul2 = el('ul');
      t.escalateIf.forEach(function (r) { ul2.appendChild(el('li', null, r)); });
      out.appendChild(ul2);
    }
    var bar = $('stickyLevel');
    if (bar) {
      bar.textContent = t.level > 0 ? '目前初篩：' + t.title : '';
      bar.className = 'sticky-level level-' + t.level;
      bar.hidden = !t.level;
    }
  }

  let job=0, pendingRequest, facts=null, source='Demo', aiRisk=0;
  let series=[], sampled=false;
  const relay=location.origin==='http://127.0.0.1:8765';
  function clearJob(){
    job++;
    pendingRequest?.abort();
    $('parseBtn').disabled=false;
    $('secret').value='';
  }
  function localUpdate(show) {
    clearJob();
    const text=$('freeText').value.trim();
    source='Demo'; aiRisk=0;
    facts=text?extract(text,state.species):null;
    syncFacts(text);
    if(!show) clear($('parseResult'));
    else displayFacts();
    renderTriage();
  }
  function syncFacts(text) {
    for(const id of Object.keys(state.parsed)) delete state.selected[id];
    state.parsed={};
    const raw=new Map(parseText(text,state.species).map(h=>[h.id,h.keyword]));
    for(const id of facts?.symptoms||[]) {
      if(!state.selected[id]) state.parsed[id]=raw.get(id)||shortLabel(id);
      state.selected[id]=true;
    }
    renderSymptoms();
    renderTriage();
    if(!$('panel-summary').hidden) renderSummary();
    if(!$('panel-trend').hidden) renderTrend();
  }
  function displayFacts(){
    const box=$('parseResult');
    clear(box);
    if(!facts){box.textContent='先寫下觀察到的狀況，或直接勾選下方清單。';return;}
    box.appendChild(el('strong','source',source+'　·　請對照原話核對'));
    const dl=el('dl','extracted');
    for(const [k,v] of [['症狀線索',facts.symptoms.map(shortLabel).join('、')||'請手動勾選'],
      ['時間／頻率',unique([facts.duration,...($('freeText').value.match(/昨天|今天|前天|昨晚|今早/g)||[])]).filter(Boolean).join('、').replace(/^$/,'時間待補')+'  ·  '+(facts.frequency||'次數待補')],
      ['否定描述',facts.negations.map(shortLabel).join('、')||'未提及'],
      ['待確認',facts.pending.map(k=>asks[k][0]).join('　')]]) {
      dl.append(el('dt',null,k),el('dd',null,v));
    }
    box.append(dl);
    const details=el('details');
    details.append(el('summary',null,'查看結構化 JSON'),el('pre',null,JSON.stringify({...facts,risk:aiRisk,ruleFloor:currentTriage().floor,finalRisk:currentTriage().level},null,2)));
    box.append(details);
    const action=el('button','btn primary','查看雙語摘要 →');
    action.type='button'; action.id='toSummary';action.onclick=()=>{showTab('summary');window.scrollTo(0,0);};
    box.append(action);
  }
  async function runParser() {
    const provider=$('provider').value, secret=$('secret').value.trim(), text=$('freeText').value.trim();
    const consent=$('consent').checked;
    $('consent').checked=false;
    localUpdate(true);
    if(!facts) return;
    if(provider==='demo') {
      aiRisk=Number($('simulate').value);
      source='Demo · 離線近鄰比對';
    } else if(!relay||!secret||!consent) {
      source='Demo · 未連線，請確認本機服務、金鑰及同意欄';
    } else {
      const request=job, species=state.species;
      pendingRequest=new AbortController();
      const controller=pendingRequest;
      const timer=setTimeout(()=>controller.abort(),20000);
      $('parseBtn').disabled=true;
      source='Demo · 等候模型，急症請立即就醫';
      displayFacts();
      try {
        const response=await fetch('/extract',{method:'POST',signal:pendingRequest.signal,redirect:'error',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({provider,key:secret,species,text})});
        if(!response.ok) throw Error('provider');
        const result=parseModel(await response.text(),species,text);
        if(request!==job) return;
        source=provider==='gemini'?'Live · Gemini':'Live · OpenAI';
        facts=mergeFacts(facts,result);
        aiRisk=result.risk;
        syncFacts(text);
      } catch {
        if(request!==job) return;
        source='Demo · 連線或格式異常，已改用離線結果';
      } finally {clearTimeout(timer); if(request===job) $('parseBtn').disabled=false;}
    }
    displayFacts(); renderTriage();
    if(!$('panel-summary').hidden) renderSummary();
    if(!$('panel-trend').hidden) renderTrend();
  }
  function trendPoints() {return kalman(series,Number($('noise').value)/1000);}
  function graph(points) {
    const canvas=$('chart'),dpr=window.devicePixelRatio||1,W=canvas.clientWidth,H=canvas.clientHeight;
    if(!W||!H)return;
    canvas.width=W*dpr;canvas.height=H*dpr;
    const c=canvas.getContext('2d');
    c.scale(dpr,dpr);
    const values=points.flatMap(p=>[p.raw,p.weight]);
    const low=Math.min(...values), high=Math.max(...values), pad=Math.max(.05,(high-low)*.14);
    const X=i=>50+(W-70)*i/Math.max(1,points.length-1);
    const Y=v=>14+(H-43)*(high+pad-v)/(high-low+2*pad);
    c.font='12px Arial'; c.fillStyle='#51625f';c.textAlign='right';
    for(let i=0;i<5;i++){
      const v=low-pad+i*(high-low+2*pad)/4;
      c.strokeStyle='#e2e8e4';c.beginPath();c.moveTo(46,Y(v));c.lineTo(W-10,Y(v));c.stroke();c.fillText(v.toFixed(2),40,Y(v)+4);
    }
    c.textAlign='center';
    points.forEach((p,i)=>{if(i%Math.ceil(points.length/(W/52))===0)c.fillText('W'+(i+1),X(i),H-5);});
    for(const [key,color] of [['raw','#b77d4c'],['weight','#146e65']]){
      c.beginPath();c.strokeStyle=color;c.lineWidth=key==='raw'?1.6:3.5;c.setLineDash(key==='raw'?[4,5]:[]);
      points.forEach((p,i)=>c.lineTo(X(i),Y(p[key])));c.stroke();c.setLineDash([]);
      points.forEach((p,i)=>{
        const odd=p.outlier&&key==='raw';
        c.beginPath();c.arc(X(i),Y(p[key]),odd?6:4,0,Math.PI*2);
        c.fillStyle=odd?'#b3261e':key==='raw'?'white':color;c.fill();c.lineWidth=2;c.strokeStyle=odd?'#b3261e':color;c.stroke();
      });
    }
  }
  function renderTrend() {
    const pts=trendPoints(),p=pts.at(-1),pet=readPet();
    $('noiseValue').textContent=$('noise').value+' g';
    $('plot').hidden=!p;
    $('removeWeek').disabled=!p;
    $('trendTitle').textContent=(sampled?'示例':'我的紀錄')+' · '+pts.length+' 週';
    $('weights').textContent=series.join('  /  ')||'每週量一次，盡量固定時段與同一台秤。';
    if(!p) return;
    graph(pts);
    const odd=pts.map((v,i)=>v.outlier?'W'+(i+1):'').filter(Boolean);
    $('anomaly').textContent=odd.length?odd.join('、')+' 超過 3σ，保留原值並跳過這次校正。請複測，若持續異常請就醫。':'未偵測到超過 3σ 的量測。';
    $('estimate').textContent=p.weight.toFixed(2)+' kg';
    $('velocity').textContent=(p.velocity>0?'+':'')+Math.round(1000*p.velocity)+' g／週';
    const n=nutrition({species:state.species,kg:pet.kg,stageId:$('stage').value,bcs:state.bcs,kcalPer100g:$('kcal100').value,treats:$('treats').checked});
    const safe=n.mode==='maintain' && /^adult_/.test($('stage').value) && [4,5].includes(state.bcs) &&
      pet.ageMonths>=12 && pet.ageMonths<SENIOR_AGE[state.species]*12 && !currentTriage().level &&
      !$('freeText').value.trim() && Math.abs(p.weight-pet.kg)<.05*pet.kg;
    const adj=adjustment(pts,n.gramsPerDay,safe);
    $('portion').textContent=adj?adj.grams+' g／日':'暫緩';
    $('feedNote').textContent=adj?(sampled?'示例試算':'與獸醫討論')+'　正餐 '+Math.round(n.gramsPerDay)+' → '+adj.grams+' g／日（'+(adj.delta>0?'+':'')+adj.delta+' g）。先請獸醫確認，再調整餵食。':
      '需有 4 週有效資料、成年維持期、BCS 4–5 及飼料熱量。若有症狀、近期讀值異常或體重明顯變化，請先洽獸醫。';
    $('chart').setAttribute('aria-label','每週量測公斤 '+series.join('、')+'，濾波估計 '+pts.map(v=>v.weight.toFixed(2)).join('、'));
  }
  function setupExtra(){
    $('provider').onchange=()=>{
      const demo=$('provider').value==='demo';
      $('liveFields').hidden=demo;
      $('keyFields').hidden=!relay;
      $('localHelp').hidden=relay;
      $('simField').hidden=!demo;
      $('consent').checked=false;
      $('parseBtn').textContent=demo?'整理症狀':'送出一次並整理';
      localUpdate(false);
    };
    $('simulate').onchange=()=>{if(facts)runParser();};
    $('freeText').oninput=()=>{ $('consent').checked=false;localUpdate(false); };
    $('sampleText').onclick=()=>{
      $('consent').checked=false;
      $('freeText').value='昨天吐了兩次，沒有拉肚子。今天蹲在砂盆很久，卻尿不出來。';
      localUpdate(false);
    };
    $('loadSample').onclick=()=>{
      if(series.length&&!sampled&&!confirm('要用示例取代本頁的量測嗎？'))return;
      const base=readPet().kg||5.2;
      series=[.948,.966,.955,.982,.972,1.118,.982,1.003,.991,1].map(x=>Math.max(.3,Math.min(100,round(x*base,2))));
      sampled=true;renderTrend();
    };
    $('weekly').onsubmit=e=>{
      e.preventDefault(); const input=$('newWeight');
      if(!input.checkValidity())return;
      if(series.length>=52){alert('本次最多記錄 52 週。');return;}
      series.push(Number(input.value));input.value='';renderTrend();
    };
    $('removeWeek').onclick=()=>{series.pop();if(!series.length)sampled=false;renderTrend();};
    $('emptyWeeks').onclick=()=>{
      if(!sampled&&series.length&&!confirm('清空本次量測紀錄？'))return;
      series=[];sampled=false;renderTrend();
    };
    $('noise').oninput=renderTrend;
    window.addEventListener('resize',()=>{if(!$('panel-trend').hidden)renderTrend();});
    window.addEventListener('pagehide',clearJob);
    $('exportBtn').onclick=()=>{
      const link=el('a');
      const url=URL.createObjectURL(new Blob(['\ufeff',collectSummary()],{type:'text/plain;charset=utf-8'}));
      link.href=url;link.download='PawPrep_SBAR.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
      $('copyMsg').textContent='已匯出 PawPrep_SBAR.txt，請核對內容後交給獸醫。';
    };
  }
  function collectSummary() {
    var dur = document.querySelector('input[name="duration"]:checked');
    var p = readPet();
    return sbar({
      facts,source:source.startsWith('Live')?source:'Demo / offline',trend:sampled?null:trendPoints().at(-1),
      pet: p,
      bcs: state.bcs,
      nutrition: p.kg === '' ? null : nutrition({
        species: state.species,
        kg: p.kg,
        stageId: $('stage').value,
        bcs: state.bcs,
        kcalPer100g: $('kcal100').value,
        treats: $('treats').checked
      }),
      triage: currentTriage(),
      duration: dur ? dur.value : '',
      freeText: $('freeText').value.trim(),
      questions: $('questions').value.trim()
    });
  }

  function renderSummary() {
    $('summaryText').textContent = collectSummary();
    $('copyMsg').textContent = '';
  }

  function copySummary() {
    var text = collectSummary();
    var msg = $('copyMsg');
    function done(ok) {
      msg.textContent = ok ? '已複製，可以貼到 LINE 或給櫃台。' : '沒辦法自動複製，請手動選取上面的文字。';
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
    } else {
      done(fallbackCopy(text));
    }
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand && document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) {
      return false;
    }
  }

  function resetAll() {
    if (!window.confirm('要清空這次填的所有內容嗎？')) return;
    window.location.reload();
  }

  function init() {
    setupTabs();
    $('tabs').addEventListener('keydown',e=>{
      const tabs=[...$('tabs').children],i=tabs.indexOf(e.target);
      if(i<0||!['ArrowRight','ArrowLeft'].includes(e.key))return;
      e.preventDefault();
      const next=tabs[(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];
      next.click();next.focus();
    });
    var spBtns = document.querySelectorAll('button[data-species]');
    for (var i = 0; i < spBtns.length; i++) {
      spBtns[i].addEventListener('click', function (e) { setSpecies(e.currentTarget.getAttribute('data-species')); });
    }
    ['ageYears', 'ageMonths'].forEach(function (id) {
      $(id).addEventListener('input', function () {
        if (!state.stageTouched) autoStage();
        renderNutrition();
        renderTriage();
      });
    });
    var radios = document.querySelectorAll('input[name="neutered"], input[name="sex"]');
    for (var r = 0; r < radios.length; r++) {
      radios[r].addEventListener('change', function () {
        if (!state.stageTouched) autoStage();
        renderNutrition();
        renderTriage();
      });
    }
    $('stage').addEventListener('change', function () { state.stageTouched = true; renderNutrition(); });
    ['weight', 'kcal100'].forEach(function (id) { $(id).addEventListener('input', renderNutrition); });
    $('treats').addEventListener('change', renderNutrition);
    var durs = document.querySelectorAll('input[name="duration"]');
    for (var d = 0; d < durs.length; d++) durs[d].addEventListener('change', renderTriage);
    $('parseBtn').addEventListener('click', runParser);
    setupExtra();
    $('questions').addEventListener('input', renderSummary);
    window.addEventListener('beforeprint', renderSummary);
    $('copyBtn').addEventListener('click', copySummary);
    $('printBtn').addEventListener('click', function () { renderSummary(); window.print(); });
    $('resetBtn').addEventListener('click', resetAll);
    $('emergencyBtn').addEventListener('click', function () {
      showTab('symptoms');
      var g = document.querySelector('.sym-group.lv3');
      if (g && g.scrollIntoView) g.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    renderBcsScale();
    renderQuiz();
    setSpecies('dog');
    showTab('pet');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : this);
