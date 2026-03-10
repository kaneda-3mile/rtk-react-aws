# RTK監視ダッシュボード React版（ローカル確認用）

## 1. 前提
- Node.js 18 以上を推奨
- npm が使えること

## 2. 起動方法
```bash
npm install
npm run dev
```

ブラウザで以下を開いてください。
```text
http://localhost:5173
```

## 3. 本番ビルド確認
```bash
npm run build
npm run preview
```

## 4. 今回の構成
- React + Vite
- Leaflet 地図表示
- 1秒周期のHTML版と同じAPIデータ更新
- 一覧選択 / マーカー選択 / 詳細表示
- ズーム保持

## 5. AWS接続に切り替える箇所
現在は `src/mockData.js` の模擬データを読んでいます。
AWS API に切り替えるときは `src/App.jsx` の `loadDevices()` を `fetch()` ベースに差し替えてください。


## Node.js 16対応版
- Node.js v16.16.0 で動作確認しやすいように、Vite 4系を使用しています。
- package-lock.json は同梱していません。初回に `npm install` を実行して、ローカル環境向けに再生成してください。
