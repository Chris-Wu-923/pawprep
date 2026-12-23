"""訓練 PawPrep 症狀分類器，輸出 ../model.js（純前端推論，int8 權重）。
用法：python ml/train.py [--dev]   --dev 只在留出的句子上挑設定，不寫 model.js
"""
import base64, json, pathlib, random, sys, unicodedata
import numpy as np
import torch
from torch import nn

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from phrases import P, NONE, DENY, DENY_WORDS  # noqa: E402

# 第三批說法（more.tsv）
_more = [l.split('\t') for l in (HERE / 'more.tsv').read_text('utf-8').splitlines() if '\t' in l and not l.startswith('#')]
for _k, _t in _more:
    if _k == 'none': NONE += '｜' + _t
    else: P[_k] = (P[_k] + '｜' if _k in P else '') + _t

CLASSES = list(P)
BUCKETS = int(__import__('os').environ.get('B', 8192))
HIDDEN = int(__import__('os').environ.get('H', 64))
EMERGENCY = {'breath', 'gums', 'collapse', 'seizure', 'urine_block', 'bloat', 'toxin', 'trauma',
             'blood_gi', 'hind', 'heat', 'birth', 'eye_injury', 'foreign',
             'limp_severe', 'balance', 'discharge', 'prolapse'}

PRE = ['', '', '', '', '牠', '我家貓', '我家狗', '狗狗', '貓咪', '毛孩', '今天', '昨天', '昨晚', '今天早上',
       '剛剛', '這兩天', '最近', '好像', '突然', '有點', '從昨天開始', '牠今天', '下班回來發現', '起床看到']
SUF = ['', '', '', '了', '耶', '欸', '怎麼辦', '好擔心', '一整天', '很嚴重', '的樣子', '啊', '了怎麼辦', '不知道怎麼了']
JOIN = ['又', '還', '而且', '也', '跟', '然後', '還一直', '整個']


def norm(s):
    return ''.join(unicodedata.normalize('NFKC', s).split()).lower()


# 概念詞表：身體部位、排泄物、顏色、動作。句子裡出現就點亮「概念」和「概念配對」特徵，
# 讓沒看過的說法（例如「尿液粉紅色」）也能對到正確的類別。
CONCEPTS = {
    'EYE': '眼|瞳|看不到|看不見', 'EAR': '耳', 'NOSE': '鼻|噴嚏|哈啾', 'MOUTH': '嘴|口|牙|舌|唇', 'TOOTH': '牙',
    'GUM': '牙齦|牙肉|舌|黏膜', 'SKIN': '皮|毛|疹|屑|痂|禿|癢', 'BELLY': '肚|腹|胃', 'LEG': '腳|腿|肢|掌|走路|跳|站|步',
    'HIND': '後腳|後腿|後肢|下半身|屁股', 'BODY': '身|整隻|背|腰|脖|胸|臉|下巴|乳房|頭',
    'PEE': '尿|砂盆|貓砂|膀胱|廁所', 'POO': '大便|便便|屎|糞|賽|排便|肛', 'VOMIT': '吐|嘔', 'EAT': '吃|飼料|飯|罐|零食|食|胃口|餵',
    'DRINK': '喝|水碗|水盆|飲', 'BREATH': '喘|呼吸|氣|吸', 'BLOOD': '血', 'PALE': '白|蒼|灰|淡', 'DARK': '紫|藍|黑|暗|柏油',
    'RED': '紅|粉', 'LOOSE': '稀|水水|糊|爛|拉|挫|落賽|漏|軟便|腹瀉|成形', 'MUCUS': '黏|膜|果凍|絲', 'SWELL': '腫|鼓|脹|凸|膨|大包',
    'LUMP': '塊|瘤|顆|粒|球|肉', 'SHAKE': '抖|抽|僵|硬直|划|踢|痙|癲', 'FAINT': '倒|暈|昏|叫不|沒反應|癱|意識|休克|叫不起|叫不醒',
    'TIRED': '懶|軟|沒精神|無精打采|虛|累|睡|趴|躲|窩|沒活力|提不起|懨|安靜|不理', 'PAIN': '痛|叫|咬|唉|哀|兇|弓|駝',
    'SCRATCH': '抓|舔|搔|咬|磨|甩', 'SMELL': '臭|味', 'HURT': '撞|摔|掉下|壓|咬傷|割|車|傷|斷|骨折|刺|打架',
    'TOXIN': '巧克力|葡萄|洋蔥|百合|藥|毒|清潔|劑|木糖醇|防凍|酒|菸|大蒜|植物|盆栽|垃圾|代糖',
    'FOREIGN': '線|繩|襪|玩具|骨頭|電池|磁鐵|橡皮筋|髮圈|布條|布料|塑膠|石頭|硬幣|針線|鈕扣|彈珠|緞帶',
    'INGEST': '吃到|吞|誤食|偷吃|啃|喝到|舔到|咬破|翻', 'HOT': '熱|太陽|曬|暑|悶|燙|高溫|體溫', 'BIRTH': '生|產|寶寶|陣痛|破水|母',
    'COUGH': '咳', 'THIN': '瘦|輕|體重|骨頭|脊椎|腰|單薄', 'MANY': '很多|超多|一直|狂|暴|變多|增加|好幾|多次|不停|連續|太多|超大|超兇',
    'BEHAV': '半夜|亂尿|床|沙發|兇|個性|作息|繞圈|發呆|嚎|黏人|焦慮|怕人', 'LIMP': '跛|拐|瘸|不靈活|僵僵|不順|怪怪',
    'CANT': '不出|不起|不了|無法|不到|不太|沒辦法|不敢|不肯|不願|不下|卡', 'NEG': '沒|不|未|無',
}
CW = 2.0  # 概念特徵相對權重


def h32(s):
    h = 2166136261
    for ch in s:
        h = ((h ^ ord(ch)) * 16777619) & 0xffffffff
    return h


def concepts(t):
    got = sorted(k for k, ws in CONCEPTS.items() if any(w in t for w in ws.split('|')))
    return ['C:' + k for k in got] + ['P:' + a + '|' + b for i, a in enumerate(got) for b in got[i + 1:]]


def feats(s):
    """字元 1～3 連字加概念特徵，FNV-1a 雜湊到固定桶數。model.js 做法一致。"""
    t0 = norm(s)
    t = '^' + t0 + '$'
    grams = {h32(t[i:i + n]) % BUCKETS for n in (1, 2, 3) for i in range(len(t) - n + 1)}
    cs = {h32(c) % BUCKETS for c in concepts(t0)}
    return sorted(grams), sorted(cs)


def augment(rng, phrase, label, k):
    out = []
    for _ in range(k):
        pre, suf = rng.choice(PRE), rng.choice(SUF)
        if label == 'vomit_few' and pre in ('突然',):
            pre = ''
        out.append(pre + phrase + suf)
    return out


def build(rng, base, extra_combo=2500, k=int(__import__('os').environ.get('K', 8))):
    X, Y = [], []
    for c, phrases in base.items():
        for p in phrases:
            for s in [p] + augment(rng, p, c, k):
                X.append(s); Y.append({c})
    nones = NONE.split('｜')
    for p in nones:
        for s in [p] + augment(rng, p, None, k):
            X.append(s); Y.append(set())
    for term in DENY:
        for w in DENY_WORDS:
            pre = rng.choice(PRE)
            X.append(pre + w + term + rng.choice(['', '了', '喔', ''])); Y.append(set())
            if rng.random() < .35:
                X.append(pre + w + '再' + term + '了'); Y.append(set())
    keys = list(base)
    for _ in range(extra_combo):
        a, b = rng.sample(keys, 2)
        X.append(rng.choice(PRE) + rng.choice(base[a]) + rng.choice(JOIN) + rng.choice(base[b])); Y.append({a, b})
    return X, Y


def to_dense(X):
    M = np.zeros((len(X), BUCKETS), np.float32)
    for i, s in enumerate(X):
        g, c = feats(s)
        M[i, g] = 1.0 / np.sqrt(len(g))
        if c:
            M[i, c] += CW / np.sqrt(len(c))
    return M


class Net(nn.Module):
    def __init__(self, hidden):
        super().__init__()
        self.a = nn.Linear(BUCKETS, hidden)
        self.b = nn.Linear(hidden, len(CLASSES))

    def forward(self, x):
        return self.b(torch.dropout(torch.relu(self.a(x)), .2, self.training))


def fit(X, Y, hidden, epochs=int(__import__('os').environ.get('EP', 12)), seed=1):
    torch.manual_seed(seed); np.random.seed(seed)
    M = torch.from_numpy(to_dense(X))
    T = torch.zeros(len(Y), len(CLASSES))
    for i, ys in enumerate(Y):
        for c in ys:
            T[i, CLASSES.index(c)] = 1
    net = Net(hidden)
    opt = torch.optim.AdamW(net.parameters(), lr=6e-3, weight_decay=2e-3)
    sch = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
    loss_fn = nn.BCEWithLogitsLoss(pos_weight=torch.full((len(CLASSES),), 4.0))
    for ep in range(epochs):
        net.train()
        for b in torch.randperm(len(M)).split(128):
            opt.zero_grad()
            loss_fn(net(M[b]), T[b]).backward()
            opt.step()
        sch.step()
    net.eval()
    return net


def predict(net, X):
    with torch.no_grad():
        return torch.sigmoid(net(torch.from_numpy(to_dense(X)))).numpy()


def split_dev(rng):
    train, dev = {}, {}
    for c, v in P.items():
        ps = v.split('｜'); rng.shuffle(ps)
        k = max(3, len(ps) // 5)
        dev[c], train[c] = ps[:k], ps[k:]
    return train, dev


def score(P_, Y, hi, lo):
    tp = fp = fn = 0; etp = efn = 0; neg_fp = neg = 0
    for p, ys in zip(P_, Y):
        pred = {c for j, c in enumerate(CLASSES) if p[j] >= (lo if c in EMERGENCY else hi)}
        tp += len(pred & ys); fp += len(pred - ys); fn += len(ys - pred)
        etp += len(pred & ys & EMERGENCY); efn += len((ys - pred) & EMERGENCY)
        if not ys:
            neg += 1; neg_fp += bool(pred)
    return dict(recall=tp / (tp + fn), precision=tp / max(1, tp + fp),
                emergency=etp / max(1, etp + efn), neg_fp=neg_fp / max(1, neg))


def main():
    dev_only = '--dev' in sys.argv
    rng = random.Random(7)
    if dev_only:
        train, dev = split_dev(rng)
        X, Y = build(rng, train)
        nrng = random.Random(11)
        dX, dY = [], []
        for c, ps in dev.items():
            for p in ps:
                for s in [p] + augment(nrng, p, c, 3):
                    dX.append(s); dY.append({c})
        for term in DENY:
            dX.append('昨天' + nrng.choice(DENY_WORDS) + term); dY.append(set())
        for s in NONE.split('｜'):
            dX.append('牠' + s); dY.append(set())
        for hidden in (64, 96):
            net = fit(X, Y, hidden)
            Pr = predict(net, dX)
            top1 = np.mean([CLASSES[Pr[i].argmax()] in ys for i, ys in enumerate(dY) if ys])
            print(hidden, 'top1', round(float(top1), 3))
            for hi, lo in ((.4, .25), (.5, .35), (.6, .4), (.6, .3), (.7, .45), (.8, .6)):
                print(hidden, hi, lo, {k: round(v, 3) for k, v in score(Pr, dY, hi, lo).items()})
        return
    base = {c: v.split('｜') for c, v in P.items()}
    X, Y = build(rng, base)
    print('訓練句', len(X))
    net = fit(X, Y, HIDDEN)
    export(net, len(X), sum(len(v) for v in base.values()))


def q8(w):
    s = float(np.abs(w).max()) / 127
    return base64.b64encode(np.round(w / s).astype(np.int8).tobytes()).decode(), s


def export(net, n_aug, n_base, hi=None, lo=None):
    cfg = json.loads((HERE / 'threshold.json').read_text('utf-8')) if (HERE / 'threshold.json').exists() else {'hi': .6, 'lo': .4}
    w1 = net.a.weight.detach().numpy().T.astype(np.float32)   # [buckets, hidden]
    w2 = net.b.weight.detach().numpy().astype(np.float32)     # [classes, hidden]
    a1, s1 = q8(w1); a2, s2 = q8(w2)
    meta = dict(buckets=BUCKETS, hidden=HIDDEN, classes=CLASSES, hi=cfg['hi'], lo=cfg['lo'], cw=CW, concepts=CONCEPTS,
                emergency=sorted(EMERGENCY), phrases=n_base, samples=n_aug,
                s1=s1, s2=s2, b1=[round(float(v), 5) for v in net.a.bias.detach()],
                b2=[round(float(v), 5) for v in net.b.bias.detach()])
    js = TEMPLATE.replace('__N__', str(len(CLASSES))).replace('__META__', json.dumps(meta, ensure_ascii=False)).replace('__W1__', a1).replace('__W2__', a2)
    (HERE.parent / 'model.js').write_text(js, 'utf-8')
    params = w1.size + w2.size + HIDDEN + len(CLASSES)
    print('model.js', (HERE.parent / 'model.js').stat().st_size // 1024, 'KB，參數', params)


TEMPLATE = r"""/* PawPrep 症狀分類器：字元 1～3 連字＋部位/顏色/動作概念特徵 → 兩層神經網路 → __N__ 類症狀機率。由 ml/train.py 產生。 */
(function (root) {
  'use strict';
  const M = __META__;
  const W1 = '__W1__';
  const W2 = '__W2__';
  function bytes(b64) {
    const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
    const out = new Int8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) << 24 >> 24;
    return out;
  }
  const w1 = bytes(W1), w2 = bytes(W2);
  const bucket = s => {
    let h = 2166136261 >>> 0;
    for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 16777619) >>> 0;
    return h % M.buckets;
  };
  const lex = Object.entries(M.concepts).map(([k, v]) => [k, v.split('|')]);
  function features(text) {
    const t0 = String(text).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
    const t = '^' + t0 + '$';
    const grams = new Set();
    for (let n = 1; n <= 3; n++) for (let i = 0; i + n <= t.length; i++) grams.add(bucket(t.slice(i, i + n)));
    const got = lex.filter(([, ws]) => ws.some(w => t0.includes(w))).map(([k]) => k).sort();
    const cs = new Set(got.map(k => bucket('C:' + k)));
    got.forEach((a, i) => got.slice(i + 1).forEach(b => cs.add(bucket('P:' + a + '|' + b))));
    const x = new Map();
    for (const f of grams) x.set(f, 1 / Math.sqrt(grams.size));
    for (const f of cs) x.set(f, (x.get(f) || 0) + M.cw / Math.sqrt(cs.size));
    return { x, concepts: got };
  }
  function predict(text) {
    const h = new Float64Array(M.hidden);
    for (const [f, v] of features(text).x) {
      const o = f * M.hidden;
      for (let j = 0; j < M.hidden; j++) h[j] += w1[o + j] * M.s1 * v;
    }
    for (let j = 0; j < M.hidden; j++) h[j] = Math.max(0, h[j] + M.b1[j]);
    return M.classes.map((id, c) => {
      let z = M.b2[c];
      for (let j = 0; j < M.hidden; j++) z += w2[c * M.hidden + j] * M.s2 * h[j];
      return { id, p: 1 / (1 + Math.exp(-z)) };
    });
  }
  const emergency = new Set(M.emergency);
  function classify(text) {
    return predict(text).filter(r => r.p >= (emergency.has(r.id) ? M.lo : M.hi)).sort((a, b) => b.p - a.p);
  }
  const api = { predict, classify, features, info: { phrases: M.phrases, samples: M.samples, classes: M.classes.length,
    params: w1.length + w2.length + M.hidden + M.classes.length } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PawModel = api;
})(typeof window !== 'undefined' ? window : this);
"""

if __name__ == '__main__':
    main()
