# PawPrep 毛孩看診前助手

飼主用平常講話的方式寫下狀況，手機上的 AI 讀出症狀、時間、次數和沒有發生的事，危急狀況馬上提醒，再整理成一頁中英對照的 SBAR 摘要給獸醫。

本作品提供之資訊僅供輔助參考，不能取代獸醫師之診斷、治療或專業建議。貓犬之健康與營養需求可能因個體狀況而異，如有健康疑慮或需要調整飲食與照護方式，請諮詢合格獸醫師。

![操作畫面](screenshots/screen.png)

## 打開來用

直接開 `index.html` 就能操作，不需要網路和帳號。線上版：https://chris-wu-923.github.io/pawprep/

三個步驟：說狀況、補背景（年齡、體重、體態分數、熱量、體重紀錄）、給獸醫（複製、列印或下載摘要）。

## 模型

- `model.js`：53 萬參數的小型神經網路（690 KB），在瀏覽器裡跑。
- `ml/train.py`、`ml/phrases.py`、`ml/more.tsv`：訓練程式和 2,666 句訓練說法。
- `ml/new60.tsv`、`ml/new60b.tsv`：補規則後寫的 120 句新題，第一次測急症抓到 45/48，跑 `node tests/new60.js [new60b.tsv]`。
- `ml/holdout.tsv`：265 句開發用測試句（沒有放進訓練）；`ml/blind.tsv`：160 句定稿後才測的盲測句，跑 `node tests/blind.js`。結果見 `results.html`。

## 測試

```
node tests/unit.js          核心邏輯
node tests/model.js         模型和只比對關鍵字的比較
python tests/regression.py  在 Chrome 裡走一遍畫面（需要 playwright）
```

想試雲端模型時，用 `node live.js` 開 http://127.0.0.1:8765，填一次性金鑰。

## 參考資料

- MSD Veterinary Manual，就醫警訊：https://www.msdvetmanual.com/multimedia/table/when-to-see-a-veterinarian
- Merck Veterinary Manual，難產：https://www.merckvetmanual.com/reproductive-system/reproductive-diseases-of-the-female-small-animal/dystocia-in-small-animals
- VCA，前庭疾病：https://vcahospitals.com/know-your-pet/vestibular-disease-in-dogs
- VCA，犬小病毒：https://vcahospitals.com/know-your-pet/parvovirus-in-dogs
- VCA，貓瘟：https://vcahospitals.com/know-your-pet/feline-panleukopenia
- Merck Veterinary Manual，尿道阻塞：https://www.merckvetmanual.com/urinary-system/urolithiasis-in-small-animals/urethral-obstruction-in-small-animals

程式、提案與影片使用生成式 AI 協作製作。
