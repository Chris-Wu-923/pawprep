/*
 * PawPrep 看診前助手
 * 飼主口語 → 手機上的症狀分類模型＋急症字詞 → 急迫度、時間軸、追問、雙語 SBAR 摘要。
 * 另有體態評分、每日熱量估算、體重趨勢（卡爾曼濾波）。全部在瀏覽器裡執行。
 */
(function (root) {
  'use strict';

  // ---------- 核心邏輯（純函式，可單獨測試） ----------

  var SPECIES_LABEL = { dog: '狗', cat: '貓' };

  // 維持期熱量係數（乘上 RER）。出處：Merck Veterinary Manual, Daily Maintenance Energy Requirements。
  var STAGES = {
    dog: [
      { id: 'young', label: '幼犬，未滿 4 個月', factor: 3.0 },
      { id: 'growing', label: '幼犬，4 個月到成年', factor: 2.0 },
      { id: 'adult_neutered', label: '成犬，已結紮', factor: 1.6 },
      { id: 'adult_intact', label: '成犬，未結紮', factor: 1.8 },
      { id: 'adult_low', label: '成犬，活動量低或容易胖', factor: 1.4 },
      { id: 'repro', label: '懷孕或哺乳中', factor: null }
    ],
    cat: [
      { id: 'kitten', label: '幼貓，未滿 1 歲', factor: 2.5 },
      { id: 'adult_neutered', label: '成貓，已結紮', factor: 1.2 },
      { id: 'adult_intact', label: '成貓，未結紮', factor: 1.4 },
      { id: 'adult_low', label: '成貓，室內不太動或容易胖', factor: 1.0 },
      { id: 'repro', label: '懷孕或哺乳中', factor: null }
    ]
  };

  // 熟齡：AAHA 犬、AAHA/AAFP 貓生命階段指引都從 10 歲算起。只用來判斷腸胃症狀急不急，不改熱量。
  var SENIOR_AGE = { dog: 10, cat: 10 };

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
      return neutered == null ? '' : neutered ? 'adult_neutered' : 'adult_intact';
    }
    if (ageMonths < 12) return 'kitten';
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
    4: '狗屬於理想，貓算稍瘦。肋骨容易摸到，有薄薄一層脂肪；從上面看腰身很清楚。',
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

  // WSAVA 9 分制：狗 4 到 5 分理想，貓 5 分理想。
  function bcsCategory(bcs, species) {
    if (bcs <= 3) return { id: 'thin', label: '過瘦' };
    if (bcs === 4 && species === 'cat') return { id: 'lean', label: '稍瘦' };
    if (bcs <= 5) return { id: 'ideal', label: '理想' };
    if (bcs <= 7) return { id: 'over', label: '過重' };
    return { id: 'obese', label: '肥胖' };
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
      // 減重要換處方、逐週追蹤，不給飼主自己減的數字。
      return { ok: true, mode: 'special', notes: [
        '體態偏胖。減重的熱量和飼料要請獸醫訂，直接把現在的飼料減量，容易缺營養。' +
        (species === 'cat' ? '貓突然吃很少或不吃，可能引發脂肪肝。' : '')
      ] };
    } else {
      result.mer = rer(kg) * stage.factor;
      if (bcs && bcs >= 6 && isYoung) {
        notes.push('成長期的毛孩不要自己減量，體態問題請交給獸醫處理。');
      }
      notes.push('這是起始參考值，同體重的毛孩可能差到三成，要看體重和體態調整。');
    }

    result.low = result.mer * 0.7;
    result.high = result.mer * 1.3;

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

  // level: 3 立即急診、2 先打電話並在 24 小時內就診、1 今天打電話約門診。
  // 對照 MSD Veterinary Manual「When to See a Veterinarian」和 AVMA「13 Animal Emergencies」。
  var SYMPTOMS = [
    // 第 3 級
    { id: 'breath', level: 3, label: '呼吸很喘、很費力，或張口呼吸（貓張口呼吸一律當急診）', kw: ['喘', '呼吸困難', '呼吸費力', '呼吸很費力', '無法呼吸', '張口呼吸', '呼吸急促', '吸不到氣', '張嘴呼吸'] },
    { id: 'gums', level: 3, label: '牙齦或舌頭發紫、發灰，或白得像紙', kw: ['牙齦白', '牙齦紫', '舌頭紫', '牙齦發白', '牙齦蒼白', '舌頭發紫'] },
    { id: 'collapse', level: 3, label: '突然倒下、叫不醒、站不起來', kw: ['昏倒', '叫不醒', '倒下', '昏迷', '站不起來'] },
    { id: 'seizure', level: 3, label: '抽搐或癲癇發作', kw: ['抽搐', '癲癇', '抽筋', '口吐白沫'] },
    { id: 'urine_block', level: 3, label: '一直蹲廁所但尿不出來，或只尿幾滴（公貓特別危險）', kw: ['尿不出', '沒尿', '排不出尿', '無法排尿', '沒有尿', '只尿幾滴', '尿不太出'] },
    { id: 'bloat', level: 3, species: 'dog', label: '肚子很快脹大，一直想吐卻吐不出東西', kw: ['肚子脹', '乾嘔', '吐不出', '肚子變大'] },
    { id: 'toxin', level: 3, label: '可能吃到或舔到有毒的東西：巧克力、木糖醇、葡萄、洋蔥、人吃的藥、老鼠藥、清潔劑、蟾蜍；貓碰到百合', kw: ['巧克力', '木糖醇', '葡萄', '洋蔥', '百合', '老鼠藥', '吃到藥', '普拿疼', '誤食', '吃了藥', '吞藥', '吞了藥', '吞了人的藥'] },
    { id: 'foreign', level: 3, label: '吞了不能吃的東西（線、襪子、玩具、骨頭、電池、磁鐵），或嘴巴、屁股露出線', kw: ['吞線', '吞了線', '線頭', '露出線', '有線跑出來', '異物', '吞襪', '吞了襪', '吞玩具', '吞了玩具', '吞骨頭', '吞了骨頭', '吞電池', '吞了電池', '吞磁鐵', '吞了磁鐵', '吞橡皮筋', '吞了橡皮筋', '噎到', '噎住'] },
    { id: 'trauma', level: 3, label: '流血超過 5 分鐘止不住，或車禍、骨折、高處摔落、被咬傷、蛇咬、觸電、燙傷、溺水等嚴重傷害', kw: ['流血不止', '大量出血', '車禍', '摔下', '被撞', '骨折', '高處掉', '蛇咬', '被電到', '燙傷', '燙到', '溺水', '淹到', '淹死', '差點淹', '嗆水', '被狗咬', '被貓咬', '咬傷'] },
    { id: 'blood_gi', level: 3, label: '吐血，或拉出大量鮮血、黑色柏油狀的便', kw: ['吐血', '大量血便', '黑便', '柏油'] },
    { id: 'hind', level: 3, label: '後腳突然癱軟、拖著走，或腳掌摸起來冰冷', kw: ['後腳無力', '拖著走', '癱瘓', '後腳不能動', '腳冰'] },
    { id: 'heat', level: 3, label: '天熱後大喘、狂流口水、站不穩', kw: ['中暑', '熱衰竭', '狂流口水'] },
    { id: 'birth', level: 3, label: '生產時用力超過 30 分鐘還生不出來，或隔 2 小時沒有下一隻', kw: ['難產', '生不出', '沒有下一隻'] },
    { id: 'eye_injury', level: 3, label: '眼睛受傷、眼球突出，或突然看不見', kw: ['眼睛受傷', '眼球突出', '看不見', '失明'] },
    // 第 2 級
    { id: 'vomit_many', level: 2, label: '24 小時內吐 3 次以上，或一直吐', kw: ['一直吐', '吐很多次', '狂吐', '吐了好幾次', '吐三次'] },
    { id: 'blood_streak', level: 2, label: '便便有一點血絲或黏液', kw: ['血絲', '黏液', '便便有血', '大便有血'] },
    { id: 'no_eat_cat', level: 2, species: 'cat', label: '一天不吃東西，或吃得比平常少很多', kw: ['不吃', '沒吃', '不吃飯', '都不吃', '食慾不振', '不進食', '吃不下', '不想吃'] },
    { id: 'no_eat_dog', level: 2, species: 'dog', label: '一天不吃東西，或吃得比平常少很多', kw: ['不吃', '沒吃', '不吃飯', '都不吃', '食慾不振', '不進食', '吃不下', '不想吃'] },
    { id: 'lethargy', level: 2, label: '精神很差、一直躲起來、叫也不太理人', kw: ['沒精神', '精神差', '精神不好', '躲起來', '不想動', '懶洋洋', '很虛弱'] },
    { id: 'limp_severe', level: 3, label: '突然跛得很厲害，那隻腳完全不敢著地', kw: ['不敢著地', '腳不敢踩', '舉著腳'] },
    { id: 'eye_red', level: 2, label: '眼睛紅、瞇眼、一直流淚，或變混濁', kw: ['眼睛紅', '瞇眼', '流淚', '眼睛混濁', '眼睛霧'] },
    { id: 'urine_blood', level: 2, label: '尿裡有血、一直跑廁所每次只尿一點、尿尿會痛或一直舔下面（但尿得出來）', kw: ['血尿', '尿血', '尿尿痛', '尿有血', '頻尿', '尿一點點', '每次尿一點', '都尿一點', '尿塊很小', '小小的尿塊'] },
    { id: 'cough', level: 2, label: '咳嗽一天比一天嚴重，或咳到吐', kw: ['咳嗽', '一直咳', '咳到吐'] },
    { id: 'pain', level: 2, label: '碰到某個地方會叫、會咬人，或一直弓著背', kw: ['會痛', '哀叫', '弓背', '碰會叫', '一碰就叫'] },
    { id: 'swelling', level: 2, label: '臉或身體突然腫起來', kw: ['臉腫', '腫起來', '突然腫', '被蜂叮'] },
    // 第 1 級
    { id: 'vomit_few', level: 1, label: '吐了 1 到 2 次，吐完精神和食慾正常', kw: ['吐了', '嘔吐', '吐過', '吐一次', '吐毛球'] },
    { id: 'diarrhea', level: 1, label: '軟便或拉肚子，但精神和食慾正常', kw: ['軟便', '拉肚子', '腹瀉', '水便', '稀便'] },
    { id: 'drink_more', level: 2, label: '喝水和尿量明顯比以前多', kw: ['喝很多水', '喝水變多', '尿很多', '尿量變多', '一直喝水'] },
    { id: 'weight_loss', level: 1, label: '沒在減肥，體重卻一直掉', kw: ['變瘦', '體重下降', '瘦了', '體重掉'] },
    { id: 'itch', level: 1, label: '一直抓、舔或咬皮膚，掉毛、皮膚紅', kw: ['抓癢', '很癢', '一直抓', '愛抓', '掉毛', '毛變稀', '變禿', '皮膚紅', '紅疹', '一直舔'] },
    { id: 'ear', level: 1, label: '耳朵臭、耳垢多、一直甩頭或抓耳朵', kw: ['耳朵臭', '甩頭', '抓耳朵', '耳垢', '耳朵癢'] },
    { id: 'teeth', level: 1, label: '口臭、牙結石，或吃東西只咬一邊、掉飼料', kw: ['口臭', '牙結石', '牙齦紅', '牙齒', '嘴巴臭'] },
    { id: 'sneeze', level: 1, label: '打噴嚏、流清鼻水', kw: ['噴嚏', '鼻水'] },
    { id: 'lump', level: 1, label: '摸到慢慢變大的腫塊', kw: ['腫塊', '硬塊', '腫瘤', '一顆'] },
    { id: 'behavior', level: 1, label: '最近個性或作息變了，例如半夜亂叫、在廁所外尿尿', kw: ['亂尿', '亂叫', '半夜叫', '作息', '個性變'] },
    { id: 'limp_mild', level: 1, label: '走路有點怪，但那隻腳還會用', kw: ['跛', '瘸', '走路怪', '走路怪怪'] },
    { id: 'balance', level: 3, label: '站不穩、走路轉圈或一直歪頭', kw: ['頭歪一邊', '頭一直歪', '一直歪頭', '走路轉圈', '走不穩', '走路不穩', '站不穩', '眼睛一直晃', '眼球一直轉'] },
    { id: 'constipation', level: 2, label: '兩天以上沒大便，或一直用力大不出來', kw: ['便秘', '大不出'] },
    { id: 'discharge', level: 3, label: '沒結紮的母犬貓陰部流出膿或帶血的分泌物（可能是子宮蓄膿）', kw: ['子宮蓄膿', '陰部流膿', '陰部有膿', '陰部流血', '下面流膿', '下體流膿', '陰部有分泌物', '陰部流出'] },
    { id: 'prolapse', level: 3, label: '肛門有一團紅紅的肉跑出來（脫肛）', kw: ['脫肛', '肛門有肉跑出來', '屁股有肉跑出來', '肛門跑出一團', '屁股跑出一團'] },
    { id: 'jaundice', level: 2, label: '牙齦、眼白或耳朵內側變黃（黃疸）', kw: ['黃疸', '眼白變黃', '眼白黃', '眼白有點黃', '牙齦變黃', '牙齦黃', '牙齦有點黃', '皮膚變黃', '耳朵變黃'] },
    { id: 'nosebleed', level: 2, label: '沒有撞到卻流鼻血', kw: ['流鼻血', '鼻子流血'] },
    { id: 'belly_cat', level: 2, species: 'cat', label: '肚子變大或摸起來很脹', kw: ['肚子脹', '肚子變大', '肚子很大', '肚子鼓'] }
  ];

  var LEVELS = {
    3: {
      title: '立即送急診',
      action: '現在就出發。路上先打電話給急診動物醫院，說你們在路上和大概的狀況。不要等網路建議或觀察一晚。'
    },
    2: {
      title: '24 小時內就診',
      action: '現在先打電話給動物醫院說狀況，24 小時內帶去看。醫院說要馬上來，就馬上去。'
    },
    1: {
      title: '今天打電話約門診',
      action: '打電話給動物醫院，說明症狀，約最近的門診。變嚴重就提早去。'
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
    '一天沒吃也沒喝',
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
    // 否定詞和症狀中間常夾一個動詞，例如「沒再打噴嚏」「沒有流鼻水」。
    var before = text.slice(Math.max(0, idx - 6), idx).replace(/(?:打|流|發|出現|看到|有|在|拉|再|放|養|種|買)+$/, '');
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
  const CONTACT = [
    ['toxin', /(?:舔|咬|吃|喝|吞|含|叼|沾|誤食)(?:了|破|到)?[^，。！？]{0,6}(?:蟾蜍|癩蛤蟆|漂白|清潔劑|通樂|鹽酸|樟腦|除草劑|農藥|水箱精|防凍液|殺蟲|防蚊|精油|口香糖|咖啡豆|咖啡粉|香菸|菸蒂)|(?:蟾蜍|癩蛤蟆)[^，。！？]{0,4}(?:咬|舔|吞|含)/],
    ['blood_gi', /(?:拉|吐|嘔|大便|便便)[^，。！？]{0,8}(?:番茄汁|番茄醬|草莓醬|洗肉水|咖啡渣|瀝青)/],
    ['discharge', /(?:下面|下體|陰部|尿尿的地方)[^，。！？]{0,3}流[^，。！？]{0,8}(?:膿|血)/],
    ['urine_block', /(?:砂盆|貓砂|尿)[^。！？]{0,24}沒有?(?:半個)?(?:結塊|尿塊)/],
    // 站不穩、走路歪斜、往一邊繞圈：MSD 就醫警訊列在「立即」（Staggering or other problems walking）；VCA 前庭疾病。
    ['balance', /(?:站|走|腳步)[^，。！？]{0,5}(?:會晃|在晃|也晃|也會晃|一直晃|晃來晃去|晃晃的|搖晃|搖搖晃晃|東倒西歪|歪歪斜斜|歪歪的|歪一邊|不太穩|不穩|踉蹌|像喝醉|像酒醉|一直倒|快要倒|往旁邊倒|往一邊倒)|站不(?:住|直|太穩|太住)|眼(?:球|睛)[^，。！？]{0,6}(?:左右|上下|快速|不停)[^，。！？]{0,3}(?:晃|跳|抖|飄|動)/],
    ['balance', /(?:走|站|歪|晃|腳步)[^。！？]{0,10}(?:像|跟)[^，。！？]{0,4}(?:喝醉|酒醉|喝酒|茫)/],
    ['balance', /(?:走|一直|原地|不停|不斷|(?:往|朝|向)(?:同)?(?:一|左|右)邊?)[^，。！？]{0,6}(?:轉圈|轉圓圈|繞圈|繞圓圈|打轉|畫圈|兜圈)/],
    ['urine_block', /(?:尿|抬腳|砂盆|廁所)[^。！？]{0,12}(?:只有?|剩)(?:尿|擠|滴)?(?:出)?(?:一|兩|一兩|幾|二|三|兩三)滴/],
    ['foreign', /(?:布|棉花|塑膠|袋子|繩|緞帶|石頭|牙籤|竹籤|針|釘|硬幣|瓶蓋|耳塞|海綿|玩偶|娃娃|球|鈕扣|襪|骨頭|玩具)[^，。！？]{0,8}(?<!沒|沒有|沒被|沒有被|不會)吞(?:進|到|下|了|掉)/],
    ['blood_gi', /血[^。！？]{0,6}(?:牠|他|她|狗|貓)?(?:剛)?吐(?:的|出來)/],
    ['collapse', /(?:躺|趴|倒|癱)[^，。！？]{0,6}(?:動不了|起不來|爬不起來|沒反應)/],
    ['constipation', /(?:[兩二三四五六七]天|好幾天|很多天)(?:以上)?(?:都)?(?:沒|沒有)(?:大便|便便|排便)/]
  ];
  // 開心、睡前、上廁所前轉圈是平常動作。
  const HAPPY_SPIN = /開心|興奮|高興|歡迎|迎接|追(?:著)?(?:自己的?)?尾巴|(?:睡覺?|躺下|趴下|大便|便便|尿尿|上廁所)(?:之)?前|討(?:食|吃|零食|抱)|(?:要|準備|等)吃|看到(?:飼料|零食|罐頭|牽繩|我)|出門|散步前|我(?:回家|下班|回來)/;

  // ---- 整段話一起看的規則：情境寫在前一句、時間寫在後一句 ----
  const DIGIT = { 半: 0.5, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 幾: 3 };
  function toNumber(w) {
    if (/^\d+$/.test(w)) return Number(w);
    const m = w.replace(/^好/, '').match(/^([一二兩三四五六七八九幾])?(十)?([一二三四五六七八九半])?$/);
    if (!m) return NaN;
    if (m[2]) return (m[1] ? DIGIT[m[1]] : 1) * 10 + (m[3] && m[3] !== '半' ? DIGIT[m[3]] : 0);
    return DIGIT[m[1] || m[3]];
  }
  // 一段話裡最長的分鐘數：「40 分鐘」「快一小時」「半個鐘頭」「一個半小時」
  function longestMinutes(t) {
    let max = 0;
    for (const m of t.matchAll(/(\d+|好?[一二兩三四五六七八九十半幾]+)(個)?(半)?(?:多)?(分鐘|分|小時|鐘頭)(半)?/g)) {
      const n = toNumber(m[1]);
      if (!n) continue;
      max = Math.max(max, (n + (m[3] || m[5] ? 0.5 : 0)) * (/分/.test(m[4]) ? 1 : 60));
    }
    return max;
  }
  // 難產。門檻照 Merck Veterinary Manual「Dystocia in Small Animals」：
  // 明顯用力超過 30 分鐘、兩隻間隔超過 2 小時、開始生 4 小時還沒有第一隻、生之前流深綠色分泌物。
  // 「看得到、卡住」手冊沒有寫分鐘數，這裡取保守做法，一律當急症。
  const NOT_BIRTH = /醫生|學生|先生|衛生|出生|生日|生肉|生食|生骨|生病|生氣|生活|發生|生長|花生|生理|陌生/g;
  function labour(t) {
    const x = t.replace(NOT_BIRTH, '□□');
    const ctx = /(?:在|要|快|準備|開始|正在|已經|還沒|今天|昨晚|半夜)生|生(?:產|小|寶|狗|貓|第|了|出|不|完|到|下|一隻|兩隻|很久)|分娩|臨盆|待產|接生|羊水|破水|陣痛|宮縮|胎|產道|第[一二三四五六七八\d]隻/.exec(x);
    if (!ctx) return null;
    const stuck = /卡(?:住|在|著|到|很久)|(?:出|生|推|擠|拉|產)不(?:出來|下來|出去|來)|(?:頭|腳|尾巴|屁股|身體|一半|一點點?|水泡)[^，。！？]{0,6}(?:沒有?(?:再)?(?:動|出來|進展)|不動)/.exec(x);
    const push = /用力|使力|出力|陣痛|宮縮|很努力|推|掙扎/.exec(x);
    const mins = longestMinutes(x);
    const waiting = /沒有?(?:再)?(?:動靜|下一|出來|生|看到|東西|第)|還沒|一隻都沒|不出來|都沒/.test(x);
    const done = /順利|平安|都生完|全部生完|(?:就|都|才)(?:生|出)(?:了|來|出來)/.test(x) && !waiting && !stuck;
    if (done) return { done: true };
    const green = /(?:墨|深|黑|暗)?綠(?:色)?(?:的)?[^，。！？]{0,3}(?:水|分泌物|液|東西)/.exec(x);
    const hit = stuck || (push && mins >= 30 && push) || (mins >= 120 && waiting && ctx) || (green && !/生(?:了|出)/.test(x) && green);
    return hit ? { id: 'birth', keyword: t.slice(hit.index, hit.index + hit[0].length), at: hit.index } : null;
  }
  // 狗運動後喘，休息就好，是正常散熱；還在喘、舌頭變色、站不穩照樣算急症。
  function restedPant(t, species) {
    return species === 'dog' && /跑|玩|散步|運動|爬山/.test(t) && /休息[^，。！？]{0,6}(?:就|後|已經)?(?:好了|不喘|沒事)|(?:已經|現在)不喘/.test(t) &&
      !/還在喘|一直喘|喘不停|狂喘|舌頭[^，。]{0,3}(?:紫|白|灰|藍)|站不|倒/.test(t);
  }
  // 「可以吃巧克力嗎」是在問能不能餵，還沒吃到。
  const TOXIC_FOOD = /巧克力|木糖醇|葡萄|洋蔥|百合|老鼠藥|普拿疼|口香糖|咖啡|精油|酒/;
  function foodQuestion(t) {
    const ask = /(?:可以|可不可以|能不能|能|可否|適不適合|適合|敢)(?:讓牠|給牠|餵牠)?[^，。！？]{0,4}(?:吃|喝|餵|給|碰|聞)|(?:吃|喝|餵|給|碰)[^，。！？]{1,8}(?:可以嗎|好嗎|會怎樣|會不會|有毒嗎|沒關係嗎|會中毒嗎)/.test(t) && /嗎|呢|可不可以|能不能|會不會|怎樣|\?|？/.test(t);
    return ask && !/(?:吃|喝|舔|咬|吞|碰|啃|嗑)(?:了|到|掉|進|下|完|過)|偷吃|偷喝|誤食|剛剛?吃|不小心|已經/.test(t);
  }
  // 停車、門診時間、費用這類問題：不讓模型猜成症狀，字詞規則照算。
  const ADMIN = /停車|車位|停機車|門診|看診|掛號|預約|幾點|營業|開門|關門|休診|休息|多少錢|費用|價錢|價格|價位|收費|便宜|刷卡|付款|付現|分期|支付|發票|收據|地址|怎麼(?:去|走|過去|搭)|電話|加賴|加LINE|捷運|公車|火車|洗澡|美容|剪毛|剪指甲|寄宿|住宿|旅館|晶片|登記|保險|探病|推薦|可以帶|能帶|帶(?:幾|兩|三)隻|有沒有?(?:賣|開|在)|(?:結紮|疫苗|預防針|驅蟲|健檢)[^，。！？]{0,8}(?:多久|什麼時候|何時|幾|多少|要|可以|嗎)|(?:多久|什麼時候|何時|幾歲|幾個月)[^，。！？]{0,6}(?:結紮|疫苗|預防針|驅蟲|健檢)|(?:醫院|診所|櫃[台檯]|入口|急診|你們|門口|廁所|位置|批價|藥局|公園)[^，。！？]{0,6}哪/i;
  const ASKING = /嗎|呢|哪|幾|多少|什麼時候|何時|多久|怎麼|如何|有沒有|可不可以|能不能|可以|好停|請問|想問|\?|？/;
  const SIGN = /[吐拉血喘抖抽腫痛咳癢瘸跛膿暈燒倒撞摔流卡軟怪吞咬舔傷毒]|不舒服|不(?:吃|喝|尿|動|理)|沒(?:吃|喝|尿|精神|力|反應)|吃了|尿不|大不|誤食/;
  function adminQuestion(c) { return ADMIN.test(c) && ASKING.test(c) && !SIGN.test(c.replace(/流浪|物流|流程|抽血|血檢|刷卡|會員卡|狗狗|貓咪/g, '')); }

  // 從原話讀年齡和疫苗。沒填背景資料也能用；「吐了三個月」是病程，不是年齡。
  function readOwner(text) {
    const t = normalize(text).replace(/\s/g, '');
    const out = { ageMonths: '', words: [], unvaccinated: false, young: false, senior: false, span: '' };
    const N = '(\\d+|[一二兩三四五六七八九十]+)';
    let m = t.match(new RegExp(N + '(?:個)?(半)?(?:多)?歲(半)?'));
    if (m) { out.ageMonths = Math.round(toNumber(m[1]) * 12 + (m[2] || m[3] ? 6 : 0)); out.span = m[0]; }
    const PET = '(?:的)?(?:小|幼|奶)?(?:狗|貓|犬|柴|咪|毛孩|寶寶)';
    if (!m && (m = t.match(new RegExp(N + '個(半)?(?:多)?月(半)?(?:多)?(?:大|齡|' + PET + ')')) ||
      t.match(new RegExp('(?:才|剛滿|剛|未滿|不到|今年|快)' + N + '個(半)?(?:多)?月(半)?(?:多)?(?!前|後|沒|以|都|了|來)')) ||
      t.match(new RegExp('(?:狗狗?|貓貓?|貓咪|犬|柴|咪咪|毛孩|寶寶)(?:大概|大約|差不多|應該|現在|目前|今年|才|剛滿|快|約)?' + N + '個(半)?(?:多)?月(半)?(?:多)?(?!前|後|沒|以|都|了|來|不|一直|一次)')))) {
      out.ageMonths = Math.floor(toNumber(m[1])); out.span = m[0];
    }
    if (!m && (m = t.match(new RegExp(N + '(?:週|周|個?禮拜|個?星期)(?:大|齡|' + PET + ')')))) { out.ageMonths = Math.floor(toNumber(m[1]) / 4.35); out.span = m[0]; }
    if (Number.isNaN(out.ageMonths)) { out.ageMonths = ''; out.span = ''; }
    if (out.span) out.words.push(out.span);
    const baby = t.match(/幼(?:犬|貓)(?!飼料|糧|罐|乾|專用|奶粉)|小?奶(?:貓|狗)|剛(?:斷奶|離乳)|還在喝奶/);
    if (baby && (out.ageMonths === '' || out.ageMonths < 12)) { out.young = true; if (!out.words.some(w => w.includes(baby[0]))) out.words.push(baby[0]); }
    if (out.ageMonths !== '') out.young = out.ageMonths < 6;
    const old = t.match(/老(?:狗|貓|犬)|高齡/);
    if (old && out.ageMonths === '') { out.senior = true; out.words.push(old[0]); }
    const vax = t.match(/(?:疫苗|預防針)[^，。！？]{0,6}(?:沒有?|未|不)(?:有)?(?:打|完|施打|齊|補)|(?:沒有?|未|不)(?:打|施打|注射)(?:過|完|到|滿|齊)?[^，。！？]{0,4}(?:疫苗|預防針)|(?:疫苗|預防針)?[^，。！？]{0,3}(?:只|才|剛)(?:有)?打(?:了|過|完|到)?第?[一二兩12](?:劑|針|支)/);
    if (vax) { out.unvaccinated = true; out.words.push(vax[0]); }
    return out;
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
          // 「沒有尿血」「沒尿在床上」不是尿不出來。
          var other = s.id === 'urine_block' && /尿$/.test(kw) && /^(?:血|痛|味|在(?:床|沙發|外))/.test(t.slice(idx + kw.length));
          // 「一直抓耳朵」「一直舔下面」不算皮膚癢。
          if (s.id === 'itch' && /^(?:耳|下面|尿|生殖)/.test(t.slice(idx + kw.length))) other = true;
          // 「掉毛也正常」「牙齒很健康」是在說沒事。
          var rest = t.slice(idx + kw.length).split(/[，。！？,.!?；;]/)[0];
          var fine = rest.match(/(?:正常|很健康|沒問題)/);
          if (fine && !/[不沒]$/.test(rest.slice(0, fine.index))) other = true;
          if (s.id === 'collapse' && /我(?:們|都|快|也|真的|差點|要){0,3}$/.test(t.slice(Math.max(0, idx - 5), idx))) other = true; // 「我快暈倒」說的是人
          if (s.id === 'breath' && restedPant(t, species)) other = true;
          if (s.id === 'toxin' && TOXIC_FOOD.test(kw) && foodQuestion(t)) other = true;
          // 「開心到轉圈」是平常動作，「走路轉圈」才算。
          if (s.id === 'balance' && /轉圈/.test(kw) && HAPPY_SPIN.test(t)) other = true;
          if (!other && !isNegated(t, idx)) {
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
    // 這些東西要碰到才算，光是看到或拿來打掃不算。
    for (const [id, re] of CONTACT) {
      const m = re.exec(t);
      if (m && id === 'balance' && /圈|轉$/.test(m[0]) && HAPPY_SPIN.test(t)) continue;
      if (m && !hits[id] && !isNegated(t, m.index)) { hits[id] = true; found.push({ id: id, keyword: m[0] }); }
    }
    const birth = labour(t);
    if (birth && !birth.done && !hits.birth) { hits.birth = true; found.push({ id: 'birth', keyword: birth.keyword }); }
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
      var hit = ctx.parsed && ctx.parsed[s.id];
      if (!hit) return s.label;
      var ai = typeof hit === 'object' && hit.ai;
      return (ai ? 'AI 讀到' : '原話') + '「' + (typeof hit === 'object' ? hit.text : hit) + '」（待確認）';
    }
    picked.forEach(function (s) {
      if (s.level === level && level > 0) reasons.push(labelFor(s));
    });

    var ids = {};
    picked.forEach(function (s) { ids[s.id] = true; });

    var ageM = Number(ctx.ageMonths);
    var hasAge = ctx.ageMonths !== undefined && ctx.ageMonths !== null && ctx.ageMonths !== '' && !isNaN(ageM);
    // 背景頁沒填年齡時，用原話裡讀到的（「三個月大的幼犬」「疫苗還沒打完」）。
    var owner = readOwner(ctx.raw || '');
    if (!hasAge && owner.ageMonths !== '') { ageM = owner.ageMonths; hasAge = true; }
    var young = hasAge ? ageM < 6 : owner.young;
    var senior = hasAge ? !!species && ageM >= SENIOR_AGE[species] * 12 : owner.senior;
    var unvaccinated = ctx.vaccinated === false || (ctx.vaccinated !== true && owner.unvaccinated);
    var frail = young || unvaccinated;
    var frailWhy = [young ? '未滿 6 個月' : '', unvaccinated ? '疫苗還沒打完' : ''].filter(Boolean).join('、');
    var gi = ids.vomit_few || ids.diarrhea;

    var noEat = ids.no_eat_cat || ids.no_eat_dog;
    var overDay = ctx.overDay === true || ctx.duration === '1-2d' || ctx.duration === '3-7d' || ctx.duration === '7d+';
    var intactFemale = ctx.sex === 'female' && ctx.neutered === false;
    function raise(to, why) { if (level < to) { level = to; reasons = [why]; } }

    // 立即送急診
    if (young && noEat && ids.lethargy) raise(3, '未滿 6 個月的幼犬貓不吃又沒精神，要當低血糖急症處理');
    if (hasAge && ageM < 2 && noEat) raise(3, '未滿 2 個月的幼犬貓不吃東西，半天就可能有生命危險');
    if (species === 'cat' && ctx.sex === 'male' && ids.urine_blood) raise(3, '公貓血尿、頻尿或排尿會痛，尿道隨時可能塞住');
    if (intactFemale && ids.drink_more && (noEat || ids.lethargy || ids.vomit_few || ids.vomit_many)) raise(3, '沒結紮的母犬貓喝多尿多又不舒服，可能是子宮蓄膿');
    if (ids.constipation && /用力|大不出|擠不出|蹲很久/.test(ctx.raw || '')) raise(3, '一直用力卻大不出來，也可能是尿不出來');
    // 幼小或疫苗沒打完，又吐又拉或加上沒精神、不吃、帶血：犬小病毒、貓瘟會這樣開始，惡化很快。
    // 出處：VCA「Parvovirus in Dogs」「Feline Panleukopenia」；VCA「Vomiting in Dogs」列嘔吐加上沒精神、不吃、拉肚子要立即就醫。
    var stomach = gi || ids.vomit_many || ids.blood_streak;
    if (frail && stomach && (ids.lethargy || noEat || ids.blood_streak || (ids.diarrhea && (ids.vomit_few || ids.vomit_many))))
      raise(3, frailWhy + '，吐或拉又合併其他症狀，惡化很快');
    if (ids.lethargy && /(?:身體|全身|四肢|手腳|摸起來)[^，。！？]{0,6}(?:冷|冰)/.test(ctx.raw || '')) raise(3, '沒力氣又全身發冷');
    // 24 小時內就診
    if (gi && frail) raise(2, frailWhy + '，出現腸胃症狀很快就會脫水，也要排除傳染病');
    if (gi && senior) raise(2, '年長毛孩出現腸胃症狀，比較容易脫水或有潛在疾病');
    if (ids.vomit_few && ids.diarrhea) raise(2, '同時有嘔吐和拉肚子，容易脫水');
    if (gi && overDay) raise(2, '嘔吐或拉肚子已經超過 24 小時');
    if ((gi || ids.limp_mild) && /昨[天晚][\s\S]*(?:(?:今天|今早|現在|早上)[^，。！？]{0,6}(?:又|還|也|仍|繼續)|還沒好|到現在)/.test(ctx.raw || '')) raise(2, '從昨天到今天都還沒好');
    if (ids.limp_mild && /昨[天晚][\s\S]*今天/.test(ctx.raw || '')) raise(2, '從昨天到今天走路都怪');
    if (ids.limp_mild && overDay) raise(2, '跛腳已經超過 24 小時');

    if (level === 1 && (ctx.duration === '3-7d' || ctx.duration === '7d+')) {
      notes.push('症狀已經持續好幾天，打電話時請對方排最近的門診。');
    }
    if (species === 'cat' && ctx.sex === 'male' && (ids.urine_blood || ids.behavior)) {
      notes.push('公貓尿道比較細，很容易塞住。先摸摸看砂盆有沒有尿塊，一直蹲卻沒有尿就是急症。');
    }
    if (species === 'cat' && ids.no_eat_cat && Number(ctx.bcs) >= 6) {
      notes.push('偏胖的貓不吃東西，發生脂肪肝的風險更高，不要拖。');
    }
    if (ids.toxin) {
      notes.push('如果知道吃了什麼，把包裝或剩下的東西一起帶去，並記下大概的時間和份量。不要自己催吐。');
    }
    if (/蟾蜍|癩蛤蟆/.test(ctx.raw || '') && ids.toxin) {
      notes.push('舔或咬到蟾蜍：用清水把嘴巴由內往外沖，別讓牠把水吞下去；昏迷或抽搐時不要沖，直接出發。');
    }
    if (/蛇咬/.test(ctx.raw || '')) {
      notes.push('蛇咬：讓牠少走動，不要綁止血帶、切開傷口或冰敷，直接出發。不要去抓蛇。');
    }
    if (ids.swelling) {
      notes.push('臉腫加上喘、嘔吐或站不穩，可能是嚴重過敏，直接去急診。');
    }
    if (ids.constipation && species === 'cat') {
      notes.push('公貓蹲砂盆用力，很常是尿不出來被看成便秘。請先確認有沒有尿。');
    }
    if (ids.foreign) {
      notes.push('嘴巴或屁股露出線時不要用手拉，拉扯可能讓腸子穿孔。記下吞下去的時間和東西，不要自己催吐。');
    }
    if (ids.heat) {
      notes.push('先降溫再上車：用涼水淋頭、肚子、腋下和腳，開冷氣或電風扇吹，不要用冰塊，也不要用濕毛巾整隻包住。');
    }
    if (/百合/.test(ctx.raw || '') && species === 'cat') {
      notes.push('百合的花、葉、花粉和花瓶裡的水，對貓都有毒，三天內就可能腎衰竭。還沒有症狀也要馬上去。');
    }
    if (ids.drink_more) {
      notes.push('不要限制喝水。' + (intactFemale ? '沒結紮的母犬貓喝多尿多，要請獸醫排除子宮蓄膿。' : '帶一點新鮮的尿去驗，順便說有沒有在吃藥。'));
    }
    if (frail && stomach) {
      notes.push('打電話時先說年齡、疫苗打到第幾劑。到醫院先在外面等，聽醫院安排，別和其他動物接觸。');
    }
    if (ids.birth) {
      notes.push('不要用力拉小狗小貓。記下開始用力的時間、已經生了幾隻，路上先告訴醫院。');
    }
    if (young && noEat) {
      notes.push('未滿 6 個月的幼犬貓身體存的糖很少，不吃又開始發抖、沒精神，就直接去急診。');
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
      lines.push('飼主自評 BCS ' + data.bcs + '/9（' + bcsCategory(data.bcs, p.species).label + '）');
    } else {
      lines.push('未評估');
    }

    var n = data.nutrition;
    if (n && n.ok && n.mode !== 'special') {
      lines.push('');
      lines.push('■ 熱量參考（公式估算，請獸醫確認）');
      lines.push('每日約 ' + Math.round(n.mer) + ' 大卡');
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
    lines.push('本作品提供之資訊僅供輔助參考，不能取代獸醫師之診斷、治療或專業建議。貓犬之健康與營養需求可能因個體狀況而異，如有健康疑慮或需要調整飲食與照護方式，請諮詢合格獸醫師。'); return lines.join('\n');
  }

  // ---------- AI 分析：斷句 → 模型判讀＋急症字詞 → 否定、時間、次數 ----------

  const Model = typeof module !== 'undefined' && module.exports ? require('./model.js') : root.PawModel;
  const unique = a=>[...new Set(a)];
  const en = Object.fromEntries(SYMPTOMS.map((s,i)=>[s.id,[
    'breathing difficulty','abnormal gum colour','collapse','seizure','difficulty passing urine',
    'abdominal distension or retching','possible toxin exposure','possible foreign body ingestion','trauma or bleeding','GI bleeding',
    'hind limb weakness','heat stress','labour difficulty','eye injury or vision loss',
    'repeated vomiting','blood or mucus in stool','reduced appetite','reduced appetite','lethargy',
    'severe limping','eye changes','urinary signs','cough','pain','swelling','vomiting',
    'loose stools','increased drinking or urination','weight loss','skin signs','ear signs',
    'dental signs','sneezing','lump','behaviour change','limping',
    'loss of balance or head tilt','no stool or straining',
    'vulvar discharge','rectal prolapse','yellow gums or eyes','nosebleed','abdominal distension'
  ][i]]));
  const asks = {
    onset:['最早什麼時候開始？','Onset?'], count:['總共幾次？','How many episodes?'],
    intake:['吃喝跟平常比如何？','Intake vs. usual?'], urine:['上次正常排尿時間？','Last normal urination?'],
    exposure:['最近吃過藥或可能誤食？','Medication or possible exposure?'],
    verify:['核對症狀與時間','Verify signs and timing']
  };

  function normalize(text) {
    return Array.from(String(text || ''), ch => ch.normalize('NFKC')[0] || ch).join('');
  }

  // 依標點和轉折詞切成子句，保留在原文中的位置供畫面標示。
  function clauses(text) {
    const out = [], re = /[，,。．！!？?；;、\n…~～ ]+|但是|但|可是|不過|卻|然後/g;
    let start = 0, sentence = 0, m;
    const push = (a, b) => {
      if (text.slice(a, b).trim()) out.push({ text: text.slice(a, b), start: a, end: b, sentence });
    };
    while ((m = re.exec(text))) {
      const punct = /^[，,。．！!？?；;、\n…~～ ]/.test(m[0]);
      push(start, m.index);
      start = punct ? m.index + m[0].length : m.index;
      if (/[。！!？?\n]/.test(m[0])) sentence++;
    }
    push(start, text.length);
    return out;
  }

  const TIME = /(?:過去|持續|已經|這)?(?:[0-9一二兩三四五六七八九十半幾]+)(?:個)?(?:小時|分鐘|天|週|星期|禮拜|月)|今天早上|今天晚上|昨天晚上|大前天|前天|昨天|今天|昨晚|今早|早上|中午|下午|晚上|半夜|剛剛|剛才|今晚|這兩天|這幾天|最近/;
  const FREQ = /(?:[0-9一二兩三四五六七八九十好幾]+)(?:次|回|趟)|反覆|不停|一直/;

  function deniedIds(part, species) {
    const out = [];
    for (const s of symptomsFor(species)) {
      let pos = false, neg = false;
      for (const word of s.kw.concat(s.id === 'vomit_few' ? ['吐'] : [])) {
        const i = part.indexOf(word);
        if (i < 0) continue;
        if (word === '吐' && /^吐(?:血|舌)/.test(part.slice(i))) continue;
        if (isNegated(part, i)) neg = true; else pos = true;
      }
      if (neg && !pos) out.push(s.id);
    }
    // 「牙齦沒有發白」「舌頭沒變紫」
    if (/(?:牙齦|牙肉|舌頭|舌)[^，。]{0,3}(?:沒有|沒|未|不)(?:有)?(?:發|變|呈)?(?:紫|白|青|灰|藍)/.test(part) && !out.includes('gums')) out.push('gums');
    return out;
  }

  // 子句開頭就是「沒有／沒／不會」的否定句（吃喝、精神這類「沒」本身是症狀的除外）。
  const DENIAL_START = /^(?:牠|狗狗|狗|貓咪|貓|今天|昨天|最近|現在|目前|都|也|倒是|眼睛|耳朵|鼻子|皮膚)*(?:沒有|沒|並沒有|並未|不會|沒再|不再|沒在|未|不)(?!有?(?:精神|食慾|胃口|吃|喝|尿|力|活力|辦法|反應|動|敢|肯|能|舒服|對|正常|停|住|成形|順))/;

  // 子句在講正常、開心的事時，不讓模型猜成症狀（規則抓到的字照舊）。
  const NORMAL_END = /(?:正常|還好|還可以|沒問題|很好|超好|很棒|平穩|穩定|規律)(?:了|啊|喔|耶|的|呢|啦|欸|唷|哦|捏|~)*$/;
  const CHEERFUL = /喜歡|愛玩|想玩|陪玩|陪我玩|開心|高興|活潑|健康|乾淨|(?:就|都)吃完|吃光|吃得很|討(?:食|零食|肉泥|吃)|很乖|可愛|漂亮|好很多|好多了|恢復了/;
  const SYMPTOM_HINT = /[吐拉血喘抖抽腫痛咳抓舔癢瘸跛塊臭瘦鼓脹硬]/;
  const STOPPED = /(?:不再|沒再|不會再|沒有再)尿(?:在|到)(?:床|沙發|外|地|棉被)/;
  function calm(text) {
    if (STOPPED.test(text)) return true;
    const m = text.match(NORMAL_END) || text.match(CHEERFUL);
    if (!m || SYMPTOM_HINT.test(text)) return false;
    return !/[不沒無未]/.test(text);
  }
  // 提到危險的東西，但寫明沒碰到、收好了、找到了，模型的猜測不採用（字詞規則抓到的照算）。
  const SAFE_CLAUSE = /(?<!沒|没|沒有)(?:收|鎖)(?:得|的)?(?:很|超)?(?:好|高)|沒有?(?:放|養|種|買)|送人/;
  const SAFE_TEXT = /沒有?(?:碰到|舔到|吞到|咬到|被吃|被吞)|虛驚/;
  const TOAD = /蟾蜍|癩蛤蟆/, TOUCH = /舔|咬|吞|含|吃|玩/;
  // 照醫師開的藥在吃，不是誤食。
  const OWN_MED = /(?:開|領|拿)(?:回來)?的藥|藥(?:也|都|有|乖乖|按時|還是)+[^，。！？]{0,3}吃|按時吃藥|餵藥/;
  const THANKS = /謝謝|感謝|感恩|報平安|打擾|辛苦了|沒事了|活蹦亂跳/;
  function notExposed(clause, text, id) {
    if (id === 'toxin' && OWN_MED.test(clause) && !/整|一次|太多|過量|兩倍|別的|偷|誤|人/.test(clause)) return true;
    if (id !== 'toxin' && id !== 'foreign') return false;
    return SAFE_CLAUSE.test(clause) || SAFE_TEXT.test(text) || (TOAD.test(clause) && !TOUCH.test(clause));
  }
  function analyze(text, species) {
    const raw = normalize(text);
    const parts = clauses(raw);
    const owner = readOwner(raw);
    let carry = { time: '', sentence: -1 };
    for (const c of parts) {
      // 「三個月大」是年齡，不當成時間。
      const t = (owner.span ? c.text.replace(owner.span, '□'.repeat(owner.span.length)) : c.text).match(TIME);
      const f = c.text.match(FREQ);
      c.time = t ? t[0] : (c.sentence === carry.sentence ? carry.time : '');
      c.timeAt = t ? [c.start + t.index, c.start + t.index + t[0].length] : null;
      c.freq = f ? f[0] : '';
      if (t) carry = { time: t[0], sentence: c.sentence };
      c.denied = deniedIds(c.text, species);
      const rules = parseText(c.text, species);
      const hits = new Map(rules.map(h => [h.id, { id: h.id, rule: h.keyword }]));
      const negated = (DENIAL_START.test(c.text) && !rules.length) || adminQuestion(c.text) || foodQuestion(raw) || (THANKS.test(c.text) && !SIGN.test(c.text));
      if (DENIAL_START.test(c.text) && !rules.length) c.negatedClause = true;
      for (const r of (!negated && !calm(c.text) && c.text.trim().length > 1 ? Model.classify(c.text) : [])) {
        const id = r.id === 'no_eat' ? (species === 'cat' ? 'no_eat_cat' : 'no_eat_dog') : r.id;
        const s = findSymptom(id);
        if (!s || (s.species && s.species !== species) || c.denied.includes(id) || (!hits.has(id) && notExposed(c.text, raw, id))) continue;
        const hit = hits.get(id) || { id };
        hit.p = r.p;
        hits.set(id, hit);
      }
      c.hits = [...hits.values()];
    }
    // 模型猜難產，要有在生產的字才採用。
    if (!/生|胎|產|羊水|陣痛|宮縮|用力/.test(raw.replace(NOT_BIRTH, '').replace(/產品/g, ''))) for (const c of parts) c.hits = c.hits.filter(h => h.id !== 'birth' || h.rule);
    // 吐或拉的同時寫了「有血」，就算寫在下一句也要抓到。
    if (parts.some(c => c.hits.some(h => /^(?:vomit_|diarrhea)/.test(h.id))))
      for (const c of parts) if (/^(?:裡面|裡|都|還|也|好像|而且)*(?:有|帶|都是)(?:一點|一些|點)?血/.test(c.text.trim()) && !c.hits.some(h => h.id === 'blood_gi')) c.hits.push({ id: 'blood_streak', rule: c.text.trim() });
    if (restedPant(raw, species))
      for (const c of parts) c.hits = c.hits.filter(h => h.id !== 'breath');
    // 「上禮拜吐，現在完全好了」是在報平安；後面又寫今天有狀況就照算。
    if (/(?:已經|都|完全|全部)(?:完全|都)?(?:好了|痊癒|康復|恢復)/.test(raw) && /上(?:個?禮拜|週|周|個?月|次)|前幾天|之前/.test(raw) && !/(?:今天|現在|昨天|剛剛|早上|晚上)[^，。！？]{0,8}(?:又|還|開始)|但|可是|不過|復發/.test(raw))
      for (const c of parts) c.hits = c.hits.filter(h => findSymptom(h.id).level === 3 && h.rule);
    // 「我快暈倒」說的是人。
    if (/我(?:們|都|快|也|真的|差點|要){1,3}(?:暈倒|昏倒|昏過去)/.test(raw)) for (const c of parts) c.hits = c.hits.filter(h => h.id !== 'collapse' || h.rule);
    // 睡覺時腳抖、叫得醒，是在作夢；叫不醒、僵硬、失禁照樣算急症。
    if (/睡/.test(raw) && /叫[^，。！？]{0,8}(?:就|會|都)(?:會)?醒|作夢|做夢/.test(raw) && !/叫不醒|僵|失禁|口吐|白沫|漏尿|尿出來/.test(raw)) for (const c of parts) c.hits = c.hits.filter(h => h.id !== 'seizure' || h.rule);
    // 還會踩、還會點地，就不是整隻腳不能用。
    if (/(?:會|能|可以|有)(?:踩|點)(?:地|到)?|還能走|還會走/.test(raw) && !/拖|癱|冰|不會|不能/.test(raw)) for (const c of parts) for (const h of c.hits) if ((h.id === 'hind' || h.id === 'limp_severe') && !h.rule) h.id = 'limp_mild';
    // 整段在問門診、停車或道謝時，沒寫到任何身體狀況的句子要很確定才算。
    if (parts.some(c => adminQuestion(c.text) || THANKS.test(c.text)) || (labour(raw) || {}).done)
      for (const c of parts) if (!SIGN.test(c.text)) c.hits = c.hits.filter(h => h.rule || (h.p >= 0.98 && !(labour(raw) || {}).done));
    // 整段一起看才知道的難產，掛回寫到它的那一句。
    const birth = labour(raw);
    if (birth && birth.done) for (const c of parts) c.hits = c.hits.filter(h => h.id !== 'birth' || h.rule);
    else if (birth && !parts.some(c => c.hits.some(h => h.id === 'birth'))) {
      const c = parts.find(c => birth.at >= c.start && birth.at < c.end) || parts[0];
      if (c) c.hits.push({ id: 'birth', rule: birth.keyword });
    }
    const all = parts.flatMap(c => c.hits.map(h => h.id));
    const drop = new Set();
    if (all.includes('vomit_many')) drop.add('vomit_few');
    const smallVoid = /(?:尿|廁所|砂盆)[^。！？]{0,20}(?:一點點|一滴|幾滴|很少|小小|很小|每次(?:都)?(?:只)?(?:尿|擠)?(?:出)?一點)|(?:小小|很小)[^。！？]{0,4}尿塊/.test(raw);
    if (smallVoid && (all.includes('urine_blood') || all.includes('urine_block')) && !/喝|尿量(?:很多|變多|暴增)|尿很多(?!次)/.test(raw)) drop.add('drink_more');
    if (/熱水|燙到|燙傷|熱油/.test(raw) && !/中暑|熱衰竭|太陽|天氣|車裡|車內/.test(raw)) drop.add('heat');
    if (all.includes('blood_gi')) { drop.add('blood_streak'); }
    if (all.includes('limp_severe') || all.includes('hind')) drop.add('limp_mild');
    for (const c of parts) c.hits = c.hits.filter(h => !drop.has(h.id));
    const symptoms = unique(parts.flatMap(c => c.hits.map(h => h.id)));
    const items = symptoms.map(id => {
      const found = parts.filter(c => c.hits.some(h => h.id === id));
      const first = found[0], hit = first.hits.find(h => h.id === id);
      return {
        id, level: findSymptom(id).level,
        time: (found.find(c => c.time) || first).time,
        freq: found.map(c => c.freq).find(f => f && f !== '一直') || found.map(c => c.freq).find(Boolean) || '',
        rule: found.map(c => c.hits.find(h => h.id === id).rule).find(Boolean) || '',
        ai: found.some(c => c.hits.find(h => h.id === id).p !== undefined),
        evidence: first.text.trim(), at: first.start, hit
      };
    }).sort((a, b) => b.level - a.level || a.at - b.at);
    const negations = unique(parts.flatMap(c => c.denied)).filter(id => !symptoms.includes(id));
    const duration = ((owner.span ? raw.replace(owner.span, '') : raw).match(TIME) || [''])[0];
    const frequency = unique(raw.match(/(?:每[日天週]|一天)?[0-9一二兩三四五六七八九十好幾]+(?:次|回|趟)|反覆|一直/g) || []).join('、');
    const pending = [];
    if (!duration) pending.push('onset');
    if (!frequency) pending.push('count');
    if (symptoms.includes('urine_block')) pending.push('urine');
    if (!/吃|食慾|喝水/.test(raw)) pending.push('intake');
    pending.push('verify');
    return { text: raw, clauses: parts, items, symptoms, negations, duration, frequency, pending, owner,
      ask: symptoms.length ? '' : foodQuestion(raw) && TOXIC_FOOD.test(raw) ? 'food' : parts.some(c => adminQuestion(c.text)) ? 'admin' : '' };
  }

  function extract(text, species) {
    const a = analyze(text, species);
    return { symptoms: a.symptoms, duration: a.duration, frequency: a.frequency, negations: a.negations, pending: a.pending, risk: 0 };
  }

  // 依讀到的症狀追問一兩題；有些答案會直接提高急迫度。
  const FOLLOWUPS = {
    urine_block: { q: '上一次順利尿出來是什麼時候？', en: 'Last normal urination', options: [['今天早上', 'this morning'], ['昨天', 'yesterday'], ['超過一天', 'over a day ago'], ['不確定', 'unsure']] },
    stool_urine: { q: '有尿出來嗎？', en: 'Passing urine', options: [['有，正常', 'yes'], ['很少或沒有', 'little or none', { add: 'urine_block' }], ['不確定', 'unsure']] },
    vomit: { q: '吐出來的東西裡有血嗎？', en: 'Blood in vomit', options: [['沒有', 'no'], ['有血', 'yes', { add: 'blood_gi' }], ['看不出來', 'unsure']] },
    young: { q: '牠未滿 6 個月，或疫苗還沒打完嗎？', en: 'Under 6 months or vaccines incomplete', options: [['都不是', 'no'], ['是', 'yes', { min: 2, frail: true }], ['不確定', 'unsure', { min: 2 }]] },
    water: { q: '喝水喝得進去嗎？', en: 'Keeping water down', options: [['喝得下', 'yes'], ['一喝就吐', 'vomits after drinking', { min: 2 }]] },
    diarrhea: { q: '大便裡有血嗎？', en: 'Blood in stool', options: [['沒有', 'no'], ['有一點血絲', 'streaks', { add: 'blood_streak' }], ['很多血或黑色', 'large amount or black', { add: 'blood_gi' }]] },
    lethargy: { q: '叫牠、摸牠有反應嗎？', en: 'Response when called', options: [['有反應', 'responds'], ['反應很慢', 'slow to respond', { min: 2 }], ['叫不太醒', 'hard to wake', { add: 'collapse' }]] },
    no_eat: { q: '這一天有吃或喝進去嗎？', en: 'Intake in last 24 h', options: [['有吃一點', 'eating a little'], ['只喝水沒吃', 'drinking only'], ['沒吃也沒喝', 'no food or water', { min: 3 }]] },
    cough: { q: '呼吸會喘、很費力嗎？', en: 'Breathing effort', options: [['不會', 'normal'], ['會喘', 'laboured', { add: 'breath' }]] },
    swelling: { q: '呼吸有沒有變喘？', en: 'Breathing', options: [['沒有', 'normal'], ['有', 'laboured', { add: 'breath' }]] },
    limp: { q: '那隻腳可以踩地嗎？', en: 'Weight bearing', options: [['會踩', 'bears weight'], ['完全不敢', 'non weight-bearing', { add: 'limp_severe' }]] },
    urine_blood: { q: '尿得出來嗎？', en: 'Passing urine', options: [['尿得出來', 'yes'], ['只有幾滴或尿不出', 'drops or nothing', { add: 'urine_block' }]] },
    behavior: { q: '上廁所正常嗎？', en: 'Toileting', options: [['正常', 'normal'], ['一直蹲卻尿不出', 'straining, no urine', { add: 'urine_block' }]] },
    drink_more: { q: '體重有沒有變輕？', en: 'Weight change', options: [['沒注意到', 'unsure'], ['有變輕', 'losing weight', { add: 'weight_loss' }]] },
    toxin: { q: '大概多久前吃到的？', en: 'Time since exposure', options: [['一小時內', 'under 1 h'], ['一到六小時', '1 to 6 h'], ['更久或不確定', 'over 6 h or unsure']] },
    foreign: { q: '嘴巴或屁股有露出線或東西嗎？', en: 'Visible string or object', options: [['沒有看到', 'none seen'], ['有露出來', 'visible at mouth or anus']] },
    eye: { q: '眼睛睜得開嗎？', en: 'Eye opening', options: [['睜得開', 'opens'], ['睜不開', 'cannot open', { min: 2 }]] },
    itch: { q: '有抓到破皮或流血嗎？', en: 'Broken skin', options: [['沒有', 'no'], ['有', 'yes']] },
    ear: { q: '耳朵有分泌物或臭味嗎？', en: 'Ear discharge or odour', options: [['沒有', 'no'], ['有', 'yes']] }
  };
  const ASK_FOR = {
    urine_block: ['urine_block'], vomit_few: ['vomit', 'young', 'water'], vomit_many: ['vomit', 'young'], diarrhea: ['diarrhea', 'young'],
    lethargy: ['lethargy'], no_eat_cat: ['no_eat'], no_eat_dog: ['no_eat'], cough: ['cough'], swelling: ['swelling'],
    limp_mild: ['limp'], urine_blood: ['urine_blood'], behavior: ['behavior'], drink_more: ['drink_more'],
    toxin: ['toxin'], foreign: ['foreign'], eye_red: ['eye'], itch: ['itch'], ear: ['ear'], constipation: ['stool_urine']
  };
  function followups(ids, ageKnown) {
    const sorted = ids.map(findSymptom).filter(Boolean).sort((a, b) => b.level - a.level);
    const keys = [];
    for (const s of sorted) for (const k of ASK_FOR[s.id] || []) if (!keys.includes(k) && !(k === 'young' && ageKnown)) keys.push(k);
    return keys.slice(0, 2).map(key => ({ key, ...FOLLOWUPS[key] }));
  }
  // answers: { key: optionIndex }
  function applyAnswers(answers) {
    const add = [];
    let min = 0, frail = false;
    const lines = [];
    for (const [key, i] of Object.entries(answers || {})) {
      const f = FOLLOWUPS[key], o = f && f.options[i];
      if (!o) continue;
      lines.push({ q: f.q, a: o[0], en: f.en + ': ' + o[1] });
      if (o[2] && o[2].add) add.push(o[2].add);
      if (o[2] && o[2].min) min = Math.max(min, o[2].min);
      if (o[2] && o[2].frail) frail = true;
    }
    return { add, min, lines, frail };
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
  function timeEN(v) {
    return (v||'').replace(/大前天/g,'three days ago').replace(/前天/g,'two days ago').replace(/昨天晚上|昨晚/g,'last night')
      .replace(/昨天/g,'yesterday').replace(/今天早上|今早/g,'this morning').replace(/今天晚上|今晚/g,'tonight').replace(/今天/g,'today')
      .replace(/早上/g,'morning').replace(/中午/g,'noon').replace(/下午/g,'afternoon').replace(/晚上/g,'evening').replace(/半夜/g,'midnight')
      .replace(/剛剛|剛才/g,'just now').replace(/這兩天/g,'past 2 days').replace(/這幾天/g,'past few days').replace(/最近/g,'recently')
      .replace(/過去|持續|已經|這|個/g,'').replace(/十([一二三四五六七八九])?/g,(_,d)=>String(10+(d?'一二三四五六七八九'.indexOf(d)+1:0)))
      .replace(/[一二兩三四五六七八九]/g,d=>'1223456789'['一二兩三四五六七八九'.indexOf(d)])
      .replace(/半/g,'0.5').replace(/好?幾/g,'several').replace(/每天|每日/g,'daily ').replace(/小時/g,' h')
      .replace(/天/g,' d').replace(/分鐘/g,' min').replace(/週|星期|禮拜/g,' wk').replace(/月/g,' mo')
      .replace(/次|回|趟/g,' times').replace(/一直|反覆|不停/g,'repeatedly').replace(/、/g,', ')||'unknown';
  }
  function sbar(data,now) {
    const p=data.pet, t=data.triage, n=data.nutrition;
    const a=data.analysis||analyze(data.freeText||'',p.species);
    const f=data.facts||{negations:a.negations,pending:a.pending};
    const age=formatAge(p.ageMonths), kg=p.kg>=.3&&p.kg<=100?p.kg+' kg':'';
    const lines=['PawPrep 看診前摘要（SBAR）　'+(now||new Date()).toLocaleDateString('sv-SE'),
      '急迫度：'+t.title+' / '+['Unclassified','Call today to book','See a vet within 24 h','Emergency care now'][t.level??0],'',
      'S　主訴　Situation'];
    const listed=new Set();
    for(const it of a.items) {
      if(!t.picked.some(s=>s.id===it.id)) continue;
      listed.add(it.id);
      const when=it.time||DURATION_LABEL[data.duration]||'';
      lines.push('・'+[when,shortLabel(it.id),it.freq&&it.freq!=='一直'?it.freq:''].filter(Boolean).join(' ')
        +' / '+en[it.id]+[when&&' ('+timeEN(when)+')',it.freq&&it.freq!=='一直'?', '+timeEN(it.freq):''].filter(Boolean).join(''));
    }
    for(const s of t.picked) if(!listed.has(s.id)) lines.push('・'+shortLabel(s.id)+' / '+en[s.id]);
    if(!t.picked.length) lines.push('・待確認 / to be confirmed');
    const denied=(f.negations||[]).filter(id=>!t.picked.some(s=>s.id===id));
    if(denied.length) lines.push('・沒有：'+denied.map(shortLabel).join('、')+' / denies '+denied.map(id=>en[id]).join(', '));
    if(data.duration) lines.push('・飼主自填開始時間：'+DURATION_LABEL[data.duration]);
    if(data.freeText) lines.push('飼主原話 Original：'+data.freeText);
    lines.push('','B　背景　Background',
      [p.name,SPECIES_LABEL[p.species]+' '+p.species,age==='未填'?'':age,
       {male:'公 M',female:'母 F'}[p.sex],p.neutered===true?'已結紮 neutered':p.neutered===false?'未結紮 intact':'',
       p.vaccinated===true?'疫苗已打完 vaccinated':p.vaccinated===false?'疫苗還沒打完 vaccines incomplete':'',kg,
       data.bcs?'BCS '+data.bcs+'/9':'',n?.mer?'估計熱量 '+Math.round(n.mer)+' kcal/day':''].filter(Boolean).join('｜')||'（未填）');
    const said=readOwner(data.freeText||'').words;
    if(said.length) lines.push('飼主提到 Owner said：'+said.join('、'));
    if(p.diet) lines.push('飲食 Diet：'+p.diet);
    const trend=data.trend;
    if(trend) lines.push('體重紀錄 Weight：'+trend.weight.toFixed(2)+' kg，每週 '+(trend.velocity>0?'+':'')+Math.round(trend.velocity*1000)+' g'+(trend.outlier?'（最近一次讀值待複測）':''));
    lines.push('','A　初步分級　Assessment', t.title+' / '+['Unclassified','Call today to book','See a vet within 24 h','Emergency care now'][t.level??0]);
    if(t.reasons&&t.reasons.length) lines.push('依據：'+t.reasons.join('；'));
    lines.push('','R　建議與待確認　Recommendation',
      ['請洽獸醫確認 / Contact a vet','今天打電話約門診 / Call today to book','現在先打電話，24 小時內就診 / Call now, see a vet within 24 h','立即出發，路上先打電話 / Go now and call ahead'][t.level??0]);
    for(const q of data.answers||[]) lines.push('追問「'+q.q+'」'+q.a+' / '+q.en);
    const pending=(f.pending&&f.pending.length?f.pending:['verify']).filter(k=>!(data.answers||[]).length||k!=='urine');
    lines.push('請獸醫確認：'+pending.map(k=>asks[k].join(' ')).join('　'));
    if(data.questions) lines.push('飼主想問 Questions：'+data.questions);
    lines.push('','本作品提供之資訊僅供輔助參考，不能取代獸醫師之診斷、治療或專業建議。貓犬之健康與營養需求可能因個體狀況而異，如有健康疑慮或需要調整飲食與照護方式，請諮詢合格獸醫師。');
    return lines.join('\n');
  }
  function shortLabel(id) {
    return ({breath:'呼吸費力',gums:'牙齦舌頭顏色異常',collapse:'倒下叫不醒',seizure:'抽搐',urine_block:'尿不出來',bloat:'腹脹乾嘔',
      toxin:'疑似中毒',foreign:'吞下異物',trauma:'外傷出血',blood_gi:'吐血或血便',hind:'後腳突然無力',heat:'熱傷害',birth:'難產',eye_injury:'眼睛受傷',
      vomit_many:'頻繁嘔吐',blood_streak:'血絲或黏液便',no_eat_cat:'不吃',no_eat_dog:'不吃',lethargy:'精神變差',limp_severe:'腳不敢踩',
      eye_red:'眼睛紅或分泌物',urine_blood:'血尿、頻尿或排尿痛',cough:'咳嗽',pain:'疼痛',swelling:'腫脹',vomit_few:'嘔吐',diarrhea:'拉肚子',
      drink_more:'喝多尿多',weight_loss:'變瘦',itch:'皮膚搔癢',ear:'耳朵不舒服',teeth:'口腔問題',sneeze:'打噴嚏流鼻水',lump:'腫塊',
      behavior:'行為改變',limp_mild:'跛腳',balance:'走路不穩或歪頭',constipation:'便秘',discharge:'陰部流膿或流血',prolapse:'脫肛',jaundice:'黃疸',nosebleed:'流鼻血',belly_cat:'腹脹'})[id]||findSymptom(id).label.split(/[、，（：]/)[0];
  }
  var Core = {
    LONG: /(?:[2-9兩二三四五六七八九十幾]+)天|[週月]|星期|禮拜|前天/,
    schemaFor,parseModel,extract,analyze,readOwner,followups,applyAnswers,FOLLOWUPS,shortLabel,guard,mergeFacts,kalman,sbar,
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

  const MAPS = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('24小時 急診動物醫院');
  const LEVEL_TAG = { 3: '急症', 2: '一天內就診', 1: '預約門診' };
  const state = {
    species: 'dog', bcs: null, bcsSource: '', quiz: {}, stageTouched: false,
    manual: new Set(), removed: new Set(), answers: {}, analysis: null,
    cloud: { symptoms: [], risk: 0, source: '' }
  };
  let series = [], sampled = false, job = 0, pendingRequest = null, liveTimer = 0;
  const relay = location.origin === 'http://127.0.0.1:8765';

  const $ = id => document.getElementById(id);
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  const clear = node => node.replaceChildren();

  function readPet() {
    const sexEl = document.querySelector('input[name="sex"]:checked');
    const neuEl = document.querySelector('input[name="neutered"]:checked');
    const vaxEl = document.querySelector('input[name="vaccine"]:checked');
    const years = $('ageYears').value, months = $('ageMonths').value;
    return {
      name: $('petName').value.trim(), species: state.species,
      ageMonths: years !== '' || months !== '' ? ageInMonths(years, months) : '',
      sex: sexEl ? sexEl.value : '', neutered: neuEl ? neuEl.value === 'yes' : null, vaccinated: vaxEl ? vaxEl.value === 'yes' : null,
      kg: $('weight').value === '' ? '' : Number($('weight').value), diet: $('diet').value.trim()
    };
  }
  const freeText = () => $('freeText').value.trim();
  const duration = () => document.querySelector('input[name="duration"]:checked')?.value || '';

  function showTab(name) {
    document.querySelectorAll('[data-tab]').forEach(b => {
      const on = b.dataset.tab === name;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== name; });
    document.body.dataset.view = name;
    if (name === 'summary') renderSummary();
    if (name === 'pet') { renderNutrition(); renderTrend(); }
    if (name !== 'symptoms' && $('secret')) $('secret').value = '';
  }

  // ---- 分析與分級 ----
  const LONG = root.PawCore.LONG;
  function ruleEmergencies(text) {
    return parseText(text, state.species).filter(h => findSymptom(h.id).level === 3);
  }
  function selectedIds() {
    const fromText = (state.analysis?.symptoms || []).filter(id => !state.removed.has(id));
    const red = ruleEmergencies(freeText()).map(h => h.id);
    const allowed = new Set(symptomsFor(state.species).map(s => s.id));
    return [...new Set([...fromText, ...red, ...state.manual, ...state.cloud.symptoms, ...applyAnswers(state.answers).add])]
      .filter(id => allowed.has(id));
  }
  function currentTriage() {
    const p = readPet(), ids = selectedIds(), parsed = {};
    for (const h of ruleEmergencies(freeText())) parsed[h.id] = { text: h.keyword, ai: false };
    for (const it of state.analysis?.items || []) {
      if (!state.manual.has(it.id)) parsed[it.id] = it.rule ? { text: it.rule, ai: false } : { text: it.evidence, ai: true };
    }
    // 飼主寫了「拉了三天」就算超過一天，不用再點一次時間。
    const overDay = (state.analysis?.items || []).some(it => ['vomit_few', 'diarrhea', 'limp_mild'].includes(it.id) && LONG.test(it.time || ''));
    const extra = applyAnswers(state.answers);
    let base = triage(ids, { overDay, vaccinated: extra.frail ? false : p.vaccinated, species: state.species, ageMonths: p.ageMonths, sex: p.sex, neutered: p.neutered, bcs: state.bcs, parsed, duration: duration(), raw: freeText() });
    if (extra.min > base.level) {
      base = { ...base, level: extra.min, title: LEVELS[extra.min].title, action: LEVELS[extra.min].action,
        reasons: ['追問的回答顯示需要更快就診', ...base.reasons], escalateIf: extra.min === 3 ? [] : ESCALATE_IF.slice() };
    }
    if (!ids.length && !state.cloud.risk) {
      const ask = state.analysis?.ask;
      if (ask === 'food') return { ...base, level: null, floor: null, title: '先不要給牠吃',
        action: '這樣東西對貓狗可能有毒。已經吃到的話，現在就打電話給動物醫院，說吃了什麼、多少、多久了。' };
      if (ask === 'admin') return { ...base, level: null, floor: null, title: '這句沒有提到症狀',
        action: '看診時間、停車和費用，請直接問動物醫院。牠有不舒服，就把看到的狀況寫下來。' };
      return { ...base, level: null, floor: null,
        title: freeText() ? '沒有讀到症狀，擔心的話請聯絡獸醫' : '還沒寫症狀',
        action: '多寫一點看到的狀況，或從清單補勾。如果很喘、叫不醒、尿不出來，請直接出發。' };
    }
    return { ...guard(base, state.cloud.risk), floor: base.level };
  }

  function runAnalysis() {
    const text = freeText();
    state.analysis = text ? analyze(text, state.species) : null;
    render();
  }
  function resetReading() {
    state.removed.clear();
    state.answers = {};
    state.cloud = { symptoms: [], risk: 0, source: '' };
    job++;
    pendingRequest?.abort();
  }

  // ---- 畫面 ----
  function render() {
    renderTriage();
    renderReading();
    renderSymptomList();
    if (!$('panel-summary').hidden) renderSummary();
  }

  function renderTriage() {
    const out = $('triageResult');
    clear(out);
    const text = freeText(), ids = selectedIds();
    const emergencyTyping = !state.analysis && ruleEmergencies(text).length > 0;
    const show = state.analysis || ids.length || emergencyTyping;
    $('emptyState').hidden = !!show;
    out.hidden = !show;
    if (!show) return;
    const t = currentTriage();
    out.className = 'triage level-' + t.level;
    out.appendChild(el('p', 'level-title', t.title));
    out.appendChild(el('p', 'level-action', t.action));
    if (t.level === 3) {
      const row = el('div', 'level-buttons');
      const a = el('a', 'btn onred', '找附近 24 小時動物醫院');
      a.href = MAPS; a.target = '_blank'; a.rel = 'noopener';
      row.appendChild(a);
      out.appendChild(row);
    }
    if (t.reasons.length) out.appendChild(el('p', 'level-why', '依據　' + t.reasons.map(r => r.replace('（待確認）', '')).join('、')));
    for (const n of t.notes) out.appendChild(el('p', 'level-note', n));
    if (t.level > 0 && t.level < 3 && t.escalateIf.length) out.appendChild(el('p', 'level-note', '出現這些就直接改去急診：' + t.escalateIf.join('、') + '。'));
  }

  function annotated(a) {
    const cls = new Array(a.text.length).fill('');
    for (const c of a.clauses) {
      const lead = c.text.match(/^(?:但是|但|可是|不過|卻|然後|而且)/);
      const from = c.start + (lead ? lead[0].length : 0);
      const lv = Math.max(0, ...c.hits.filter(h => !state.removed.has(h.id)).map(h => findSymptom(h.id).level));
      const kind = lv ? 'sym lv' + lv : (c.denied.length || c.negatedClause ? 'deny' : '');
      for (let i = from; i < c.end; i++) cls[i] = kind;
      if (c.timeAt) for (let i = c.timeAt[0]; i < c.timeAt[1]; i++) cls[i] = 'when';
    }
    const p = el('p', 'annot');
    const chars = Array.from($('freeText').value.trim());
    let i = 0;
    while (i < chars.length) {
      let j = i;
      while (j < chars.length && cls[j] === cls[i]) j++;
      const piece = chars.slice(i, j).join('');
      p.appendChild(cls[i] ? el('mark', cls[i], piece) : document.createTextNode(piece));
      i = j;
    }
    return p;
  }

  function renderReading() {
    const box = $('parseResult');
    clear(box);
    const a = state.analysis;
    if (!a) return;
    const head = el('div', 'reading-head');
    head.appendChild(el('h2', null, 'AI 讀到的內容'));
    head.appendChild(el('span', 'where', state.cloud.source || '在你的手機上分析，不上傳'));
    box.appendChild(head);
    box.appendChild(annotated(a));

    const ids = selectedIds();
    const list = el('ol', 'timeline');
    const red = new Set(ruleEmergencies(freeText()).map(h => h.id));
    const rows = a.items.filter(it => ids.includes(it.id));
    for (const id of ids) if (!rows.some(r => r.id === id)) rows.push({ id, level: findSymptom(id).level, time: '', freq: '', extra: true });
    rows.sort((x, y) => y.level - x.level);
    const overall = currentTriage().level || 0;
    for (const it of rows) {
      const li = el('li', 'lv' + it.level);
      li.appendChild(el('span', 'when', it.time || (it.extra ? '補充' : '時間未提')));
      const what = el('span', 'what');
      what.appendChild(el('b', null, shortLabel(it.id)));
      if (it.freq && it.freq !== '一直') what.appendChild(el('span', 'freq', it.freq));
      if (it.ai && !it.rule) what.appendChild(el('span', 'ai-tag', 'AI 聽懂'));
      li.appendChild(what);
      // 單看不急、合起來才急的（幼犬又吐又拉），標籤不寫「預約門診」，免得和紅燈打架。
      li.appendChild(el('span', 'tag', overall > Math.max(...rows.map(r => r.level)) ? '合起來看較急' : LEVEL_TAG[it.level]));
      if (!red.has(it.id)) {
        const x = el('button', 'remove', '×');
        x.type = 'button';
        x.setAttribute('aria-label', '移除' + shortLabel(it.id));
        x.onclick = () => {
          state.removed.add(it.id); state.manual.delete(it.id);
          for (const [k, i] of Object.entries(state.answers)) if (FOLLOWUPS[k].options[i][2]?.add === it.id) delete state.answers[k];
          render();
        };
        li.appendChild(x);
      }
      list.appendChild(li);
    }
    for (const id of a.negations) {
      if (ids.includes(id)) continue;
      const li = el('li', 'no');
      li.appendChild(el('span', 'when', '沒有'));
      li.appendChild(el('span', 'what', shortLabel(id)));
      list.appendChild(li);
    }
    box.appendChild(list);

    const pet = readPet(), who = a.owner;
    const ageKnown = pet.vaccinated !== null || who.young || who.unvaccinated || pet.ageMonths >= 12 || (pet.ageMonths !== '' && pet.ageMonths < 6) || who.ageMonths >= 12;
    const qs = followups(a.symptoms.filter(id => !state.removed.has(id)), ageKnown);
    if (qs.length) {
      const f = el('div', 'followups');
      f.appendChild(el('h3', null, '獸醫通常會追問'));
      for (const q of qs) {
        const fs = el('fieldset');
        fs.appendChild(el('legend', null, q.q));
        const row = el('div', 'pills');
        q.options.forEach(([label], i) => {
          const b = el('button', 'pill-btn', label);
          b.type = 'button';
          b.dataset.followup = q.key;
          b.setAttribute('aria-pressed', state.answers[q.key] === i ? 'true' : 'false');
          b.onclick = () => { state.answers[q.key] = i; render(); };
          row.appendChild(b);
        });
        fs.appendChild(row);
        f.appendChild(fs);
      }
      box.appendChild(f);
    }
    if (!ids.length) return;
    const go = el('button', 'btn primary wide', '看給獸醫的摘要');
    go.type = 'button'; go.id = 'toSummary';
    go.onclick = () => { showTab('summary'); window.scrollTo(0, 0); };
    box.appendChild(go);
  }

  function renderSymptomList() {
    const wrap = $('symptomList');
    const ids = new Set(selectedIds());
    clear(wrap);
    for (const g of [[3, '急症，任一項就直接出發'], [2, '一天內看獸醫'], [1, '今天打電話約門診']]) {
      const fs = el('fieldset', 'sym-group lv' + g[0]);
      fs.appendChild(el('legend', null, g[1]));
      for (const s of symptomsFor(state.species).filter(s => s.level === g[0])) {
        const lab = el('label', 'choice');
        const inp = document.createElement('input');
        inp.type = 'checkbox'; inp.value = s.id; inp.checked = ids.has(s.id);
        inp.onchange = () => {
          if (inp.checked) { state.manual.add(s.id); state.removed.delete(s.id); }
          else { state.manual.delete(s.id); state.removed.add(s.id); }
          render();
        };
        lab.appendChild(inp);
        lab.appendChild(el('span', null, s.label));
        fs.appendChild(lab);
      }
      wrap.appendChild(fs);
    }
  }

  // ---- 摘要 ----
  function nutritionNow(p) {
    return p.kg === '' ? null : nutrition({ species: state.species, kg: p.kg, stageId: $('stage').value, bcs: state.bcs,
      kcalPer100g: $('kcal100').value, treats: $('treats').checked });
  }
  function summaryData() {
    const p = readPet(), extra = applyAnswers(state.answers), a = state.analysis;
    return {
      pet: p, bcs: state.bcs, nutrition: nutritionNow(p), triage: currentTriage(), duration: duration(),
      freeText: freeText(), questions: $('questions').value.trim(), answers: extra.lines, analysis: a || analyze('', p.species),
      facts: { negations: a?.negations || [], pending: a?.pending || ['onset', 'verify'] },
      trend: sampled ? null : trendPoints().at(-1)
    };
  }
  const collectSummary = () => sbar(summaryData());

  function renderSummary() {
    const d = summaryData(), t = d.triage, card = $('sbarCard');
    clear(card);
    const top = el('header');
    const title = el('div');
    title.appendChild(el('b', null, '看診前摘要'));
    title.appendChild(el('span', null, 'SBAR　' + new Date().toLocaleDateString('sv-SE')));
    top.appendChild(title);
    top.appendChild(el('strong', 'urg level-' + t.level, t.level === null ? '待確認' : t.title));
    card.appendChild(top);
    const block = (letter, name) => {
      const s = el('section');
      const h = el('h3');
      h.appendChild(el('i', null, letter));
      h.appendChild(el('span', null, name));
      s.appendChild(h);
      const body = el('div');
      s.appendChild(body);
      card.appendChild(s);
      return body;
    };
    const S = block('S', '主訴');
    const ul = el('ul', 'sb-items');
    const listed = new Set();
    for (const it of d.analysis.items) {
      if (!t.picked.some(s => s.id === it.id)) continue;
      listed.add(it.id);
      const li = el('li', 'lv' + it.level);
      li.appendChild(el('span', 'when', it.time || DURATION_LABEL[d.duration] || '時間待問'));
      li.appendChild(el('b', null, shortLabel(it.id) + (it.freq && it.freq !== '一直' ? '（' + it.freq + '）' : '')));
      li.appendChild(el('span', 'en', en[it.id]));
      ul.appendChild(li);
    }
    for (const s of t.picked) {
      if (listed.has(s.id)) continue;
      const li = el('li', 'lv' + s.level);
      li.appendChild(el('span', 'when', DURATION_LABEL[d.duration] || '補充'));
      li.appendChild(el('b', null, shortLabel(s.id)));
      li.appendChild(el('span', 'en', en[s.id]));
      ul.appendChild(li);
    }
    if (d.facts.negations.length) {
      const li = el('li', 'no');
      li.appendChild(el('span', 'when', '沒有'));
      li.appendChild(el('b', null, d.facts.negations.map(shortLabel).join('、')));
      li.appendChild(el('span', 'en', 'denies ' + d.facts.negations.map(id => en[id]).join(', ')));
      ul.appendChild(li);
    }
    if (ul.children.length) S.appendChild(ul);
    else S.appendChild(el('p', null, '還沒寫症狀'));
    if (d.freeText) S.appendChild(el('blockquote', null, '「' + d.freeText + '」'));

    const B = block('B', '背景');
    const p = d.pet;
    const facts = [[(p.name ? p.name + '，' : '') + SPECIES_LABEL[p.species] + ' ' + p.species, '物種'],
      [formatAge(p.ageMonths), '年齡'], [p.kg >= 0.3 && p.kg <= 100 ? p.kg + ' 公斤' : '未填', '體重'],
      [({ male: '公', female: '母' }[p.sex] || '未填') + (p.neutered === true ? '，已結紮' : p.neutered === false ? '，未結紮' : ''), '性別'],
      [d.bcs ? d.bcs + ' / 9（' + bcsCategory(d.bcs, state.species).label + '）' : '未評', '體態'], [p.diet || '未填', '飲食']];
    if (p.vaccinated !== null && p.vaccinated !== undefined) facts.push([p.vaccinated ? '已打完' : '還沒打完', '疫苗']);
    const said = readOwner(d.freeText).words;
    if (said.length) facts.push([said.join('、'), '飼主提到']);
    if (d.trend) facts.push([d.trend.weight.toFixed(2) + ' 公斤，每週 ' + (d.trend.velocity > 0 ? '+' : '') + Math.round(d.trend.velocity * 1000) + ' g', '體重紀錄']);
    const dl = el('dl');
    for (const [v, k] of facts) { dl.appendChild(el('dt', null, k)); dl.appendChild(el('dd', null, v)); }
    B.appendChild(dl);

    const A = block('A', '初步分級');
    A.appendChild(el('p', 'sb-level', t.title));
    if (t.reasons.length) A.appendChild(el('p', null, '依據：' + t.reasons.map(r => r.replace('（待確認）', '')).join('、')));

    const R = block('R', '建議與待確認');
    const todo = el('ul', 'sb-todo');
    todo.appendChild(el('li', null, ['請聯絡獸醫確認', '今天打電話約門診', '現在先打電話，24 小時內就診', '立即出發，路上先打電話給急診'][t.level ?? 0]));
    for (const q of d.answers) todo.appendChild(el('li', null, q.q + q.a));
    const pending = d.facts.pending.filter(k => !d.answers.length || k !== 'urine');
    todo.appendChild(el('li', null, '當面確認：' + pending.map(k => asks[k][0].replace(/？$/, '')).join('、')));
    if (d.questions) todo.appendChild(el('li', null, '飼主想問：' + d.questions));
    R.appendChild(todo);
    card.appendChild(el('p', 'print-only', '本作品提供之資訊僅供輔助參考，不能取代獸醫師之診斷、治療或專業建議。貓犬之健康與營養需求可能因個體狀況而異，如有健康疑慮或需要調整飲食與照護方式，請諮詢合格獸醫師。'));

    $('summaryText').textContent = sbar(d);
    $('copyMsg').textContent = '';
  }

  function copySummary() {
    const text = collectSummary(), msg = $('copyMsg');
    const done = ok => { msg.textContent = ok ? '已複製，貼到 LINE 傳給動物醫院就可以。' : '這個瀏覽器不能自動複製，請展開「純文字版」手動選取。'; };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => done(true), () => done(fallbackCopy(text)));
    else done(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }

  // ---- 基本資料、體態、熱量 ----
  function renderStages() {
    const sel = $('stage'), current = sel.value;
    clear(sel);
    const blank = el('option', null, '請選生命階段'); blank.value = '';
    sel.appendChild(blank);
    for (const s of STAGES[state.species]) { const o = el('option', null, s.label); o.value = s.id; sel.appendChild(o); }
    if (state.stageTouched && findStage(state.species, current)) sel.value = current;
    else autoStage();
  }
  function autoStage() {
    const p = readPet();
    $('stage').value = suggestStage(state.species, p.ageMonths, p.neutered);
  }

  function setSpecies(sp) {
    const changed = state.species !== sp;
    if (changed) { state.stageTouched = false; state.manual.clear(); resetReading(); series = []; sampled = false; }
    state.species = sp;
    document.querySelectorAll('button[data-species]').forEach(b => b.setAttribute('aria-pressed', b.dataset.species === sp ? 'true' : 'false'));
    document.body.dataset.species = sp;
    renderStages();
    if (state.bcs) setBcs(state.bcs, state.bcsSource);
    if (state.analysis) runAnalysis(); else render();
    renderNutrition();
    if (!$('panel-pet').hidden) renderTrend();
  }

  function renderBcsScale() {
    const wrap = $('bcsScale');
    clear(wrap);
    for (let i = 1; i <= 9; i++) {
      const b = el('button', 'bcs-dot bcs-' + bcsCategory(i, state.species).id, String(i));
      b.type = 'button'; b.dataset.bcs = i;
      b.setAttribute('aria-pressed', state.bcs === i ? 'true' : 'false');
      b.setAttribute('aria-label', 'BCS ' + i + ' 分，' + bcsCategory(i, state.species).label);
      b.onclick = () => setBcs(i, 'manual');
      wrap.appendChild(b);
    }
  }
  function renderQuiz() {
    const wrap = $('bcsQuiz');
    clear(wrap);
    BCS_QUIZ.forEach(item => {
      const fs = el('fieldset', 'quiz-item');
      fs.appendChild(el('legend', null, item.q));
      item.options.forEach((opt, idx) => {
        const lab = el('label', 'choice');
        const inp = document.createElement('input');
        inp.type = 'radio'; inp.name = 'quiz_' + item.id; inp.value = idx; inp.checked = state.quiz[item.id] === idx;
        inp.onchange = () => { state.quiz[item.id] = idx; const s = bcsFromQuiz(state.quiz); if (s) setBcs(s, 'quiz'); };
        lab.appendChild(inp);
        lab.appendChild(el('span', null, opt.t));
        fs.appendChild(lab);
      });
      wrap.appendChild(fs);
    });
  }
  function setBcs(score, source) {
    state.bcs = score; state.bcsSource = source;
    document.querySelectorAll('[data-bcs]').forEach(d => d.setAttribute('aria-pressed', Number(d.dataset.bcs) === score ? 'true' : 'false'));
    const out = $('bcsResult');
    clear(out);
    const cat = bcsCategory(score, state.species);
    out.appendChild(el('p', 'bcs-head cat-' + cat.id, 'BCS ' + score + ' / 9　' + cat.label));
    out.appendChild(el('p', null, BCS_TEXT[score]));
    if (state.species === 'cat') out.appendChild(el('p', null, '貓肚子下方常有一塊會晃的鬆皮，以肋骨和腰身為主。'));
    if (score <= 3) out.appendChild(el('p', 'warn', '最近才瘦下來的話，請讓獸醫看一下。'));
    if (score >= 8) out.appendChild(el('p', 'warn', '可以和獸醫訂一個慢慢減重的計畫。'));
    renderNutrition();
  }

  function renderNutrition() {
    const p = readPet(), out = $('foodResult');
    clear(out);
    if (p.kg === '') { out.appendChild(el('p', null, '填了體重就會算出來。')); return; }
    const r = nutritionNow(p);
    if (!r.ok) { out.appendChild(el('p', 'warn', r.error)); return; }
    if (r.mode === 'special') { r.notes.forEach(n => out.appendChild(el('p', 'warn', n))); return; }
    const big = el('p', 'big-number');
    big.appendChild(el('b', null, String(Math.round(r.mer))));
    big.appendChild(el('span', null, '大卡／天（' + Math.round(r.low) + '–' + Math.round(r.high) + '）'));
    out.appendChild(big);
    const parts = ['靜止能量 ' + Math.round(r.rer) + ' 大卡 × ' + r.factor];
    if (r.gramsPerDay) parts.push('飼料約 ' + Math.round(r.gramsPerDay) + ' 公克／天');
    if (r.treatKcal) parts.push('零食最多 ' + Math.round(r.treatKcal) + ' 大卡');
    out.appendChild(el('p', null, parts.join('，')));
    r.notes.slice(0, 1).forEach(n => out.appendChild(el('p', null, n)));
  }

  // ---- 體重趨勢 ----
  function trendPoints() { return kalman(series, Number($('noise').value) / 1000); }
  function graph(points) {
    const canvas = $('chart'), dpr = window.devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const c = canvas.getContext('2d');
    c.scale(dpr, dpr);
    const values = points.flatMap(p => [p.raw, p.weight]);
    const low = Math.min(...values), high = Math.max(...values), pad = Math.max(.05, (high - low) * .14);
    const X = i => 46 + (W - 62) * i / Math.max(1, points.length - 1);
    const Y = v => 14 + (H - 40) * (high + pad - v) / (high - low + 2 * pad);
    c.font = '13px "Noto Sans TC", sans-serif'; c.fillStyle = '#35474d'; c.textAlign = 'right';
    for (let i = 0; i < 4; i++) {
      const v = low - pad + i * (high - low + 2 * pad) / 3;
      c.strokeStyle = '#e3e9ea'; c.beginPath(); c.moveTo(42, Y(v)); c.lineTo(W - 8, Y(v)); c.stroke(); c.fillText(v.toFixed(2), 36, Y(v) + 4);
    }
    c.textAlign = 'center';
    points.forEach((p, i) => { if (i % Math.ceil(points.length / (W / 56)) === 0) c.fillText('第' + (i + 1) + '週', X(i), H - 6); });
    for (const [key, color] of [['raw', '#a0744a'], ['weight', '#0f6e66']]) {
      c.beginPath(); c.strokeStyle = color; c.lineWidth = key === 'raw' ? 1.4 : 3; c.setLineDash(key === 'raw' ? [4, 5] : []);
      points.forEach((p, i) => c.lineTo(X(i), Y(p[key])));
      c.stroke(); c.setLineDash([]);
      points.forEach((p, i) => {
        const odd = p.outlier && key === 'raw';
        c.beginPath(); c.arc(X(i), Y(p[key]), odd ? 6 : 3.5, 0, Math.PI * 2);
        c.fillStyle = odd ? '#c62828' : key === 'raw' ? '#fff' : color; c.fill();
        c.lineWidth = 2; c.strokeStyle = odd ? '#c62828' : color; c.stroke();
      });
    }
  }
  function renderTrend() {
    const pts = trendPoints(), p = pts.at(-1);
    $('noiseValue').textContent = $('noise').value + ' g';
    $('plot').hidden = !p;
    $('removeWeek').disabled = !p;
    $('trendTitle').textContent = p ? (sampled ? '示範資料 ' : '') + pts.length + ' 週' : '';
    $('weights').textContent = p ? '' : '每週同一時段、同一台秤量一次，輸入後這裡會畫出趨勢。';
    if (!p) return;
    graph(pts);
    const odd = pts.map((v, i) => v.outlier ? '第 ' + (i + 1) + ' 週' : '').filter(Boolean);
    $('anomaly').textContent = odd.length ? odd.join('、') + '的讀值跳太多，先不算進趨勢，建議重秤。' : '讀值穩定。';
    $('estimate').textContent = p.weight.toFixed(2) + ' kg';
    $('velocity').textContent = (p.velocity > 0 ? '+' : '') + Math.round(1000 * p.velocity) + ' g／週';
    $('chart').setAttribute('aria-label', '每週量測 ' + series.join('、') + ' 公斤');
  }

  // ---- 雲端模型（只在本機轉發服務上顯示） ----
  async function runCloud() {
    const provider = $('provider').value, secret = $('secret').value.trim(), text = freeText(), consent = $('consent').checked;
    $('consent').checked = false;
    if (provider === 'local' || !relay || !secret || !consent || !text) return;
    const request = ++job, species = state.species;
    pendingRequest = new AbortController();
    const controller = pendingRequest, timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch('/extract', { method: 'POST', signal: controller.signal, redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, key: secret, species, text }) });
      if (!response.ok) throw Error('provider');
      const result = parseModel(await response.text(), species, text);
      if (request !== job) return;
      state.cloud = { symptoms: result.symptoms, risk: result.risk, source: '加上 ' + (provider === 'gemini' ? 'Gemini' : 'OpenAI') + ' 的判讀' };
    } catch {
      if (request !== job) return;
      state.cloud = { symptoms: [], risk: 0, source: '雲端沒有回應，使用手機上的結果' };
    } finally { clearTimeout(timer); }
    render();
  }

  function init() {
    document.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => { showTab(b.dataset.tab); window.scrollTo(0, 0); }; });
    document.querySelectorAll('[data-go]').forEach(b => { b.onclick = () => { showTab(b.dataset.go); window.scrollTo(0, 0); }; });
    document.querySelectorAll('button[data-species]').forEach(b => { b.onclick = () => setSpecies(b.dataset.species); });

    $('freeText').oninput = () => {
      resetReading();
      state.analysis = null;
      renderTriage(); renderReading(); renderSymptomList();
      clearTimeout(liveTimer);
      if (freeText()) liveTimer = setTimeout(runAnalysis, 1400);
    };
    // 手機上結果在按鈕下面，按完帶過去看
    const toResult = () => {
      const r = $('triageResult');
      if (window.innerWidth < 900 && !r.hidden) window.scrollTo({ top: r.getBoundingClientRect().top + window.scrollY - document.querySelector('.top').offsetHeight - 10, behavior: 'smooth' });
    };
    $('parseBtn').onclick = () => { clearTimeout(liveTimer); runAnalysis(); runCloud(); toResult(); };
    document.querySelectorAll('[data-example]').forEach(b => {
      b.onclick = () => {
        if (b.dataset.kind && b.dataset.kind !== state.species) setSpecies(b.dataset.kind);
        $('freeText').value = b.dataset.example;
        resetReading(); state.manual.clear(); runAnalysis(); toResult();
      };
    });
    document.querySelectorAll('input[name="duration"]').forEach(r => { r.onchange = render; });

    ['ageYears', 'ageMonths'].forEach(id => { $(id).oninput = () => { if (!state.stageTouched) autoStage(); renderNutrition(); }; });
    document.querySelectorAll('input[name="neutered"], input[name="sex"]').forEach(r => {
      r.onchange = () => { if (!state.stageTouched) autoStage(); renderNutrition(); };
    });
    $('stage').onchange = () => { state.stageTouched = true; renderNutrition(); };
    ['weight', 'kcal100'].forEach(id => { $(id).oninput = renderNutrition; });
    $('treats').onchange = renderNutrition;

    $('loadSample').onclick = () => {
      if (series.length && !sampled && !confirm('要用示範資料取代目前的紀錄嗎？')) return;
      const base = readPet().kg || 5.2;
      series = [.948, .966, .955, .982, .972, 1.118, .982, 1.003, .991, 1].map(x => Math.max(.3, Math.min(100, round(x * base, 2))));
      sampled = true; renderTrend();
    };
    $('weekly').onsubmit = e => {
      e.preventDefault();
      const input = $('newWeight');
      if (!input.checkValidity() || series.length >= 52) return;
      if (sampled) { series = []; sampled = false; }
      series.push(Number(input.value)); input.value = ''; renderTrend();
    };
    $('removeWeek').onclick = () => { series.pop(); if (!series.length) sampled = false; renderTrend(); };
    $('emptyWeeks').onclick = () => { if (!sampled && series.length && !confirm('清空體重紀錄？')) return; series = []; sampled = false; renderTrend(); };
    $('noise').oninput = renderTrend;
    window.addEventListener('resize', () => { if (!$('panel-pet').hidden) renderTrend(); });

    $('questions').oninput = renderSummary;
    window.addEventListener('beforeprint', renderSummary);
    $('copyBtn').onclick = copySummary;
    $('printBtn').onclick = () => { renderSummary(); window.print(); };
    $('exportBtn').onclick = () => {
      const link = el('a');
      const url = URL.createObjectURL(new Blob(['\ufeff', collectSummary()], { type: 'text/plain;charset=utf-8' }));
      link.href = url; link.download = 'PawPrep_SBAR.txt'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      $('copyMsg').textContent = '已下載 PawPrep_SBAR.txt。';
    };
    $('resetBtn').onclick = () => { if (confirm('要清空這次填的內容嗎？')) location.reload(); };

    const dialog = $('emergencyDialog');
    $('emergencyBtn').onclick = () => {
      const list = $('emergencyList');
      clear(list);
      for (const s of symptomsFor(state.species).filter(s => s.level === 3)) list.appendChild(el('li', null, s.label));
      $('emergencyMap').href = MAPS;
      dialog.showModal();
    };
    $('emergencyClose').onclick = () => dialog.close();

    if (relay) $('cloudFields').hidden = false;
    window.addEventListener('pagehide', () => { if ($('secret')) $('secret').value = ''; pendingRequest?.abort(); });

    renderBcsScale();
    renderQuiz();
    setSpecies('dog');
    showTab('symptoms');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : this);
