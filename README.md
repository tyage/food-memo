# スプーン

食事の写真やバーコードから日々の栄養バランスを記録する Web アプリです。

## セットアップ

Google ログインと Firestore を有効にした Firebase プロジェクトと Node.js 22+ が必要です。

1. `firebase-applet-config.example.json` を `firebase-applet-config.json` にコピーして Firebase の設定値を記入します。
2. `firestore.rules` をデプロイし、Firestore に初期管理者の空ドキュメント `admins/<email>` を作成します。
3. ビルドして起動します（`http://localhost:8080`）。

```bash
npm install
npm run build
GEMINI_API_KEY=your_api_key npm start
```

## 環境変数

| 変数 | 説明 | 既定値 |
|---|---|---|
| `GEMINI_API_KEY` | 写真解析に使う Gemini API キー | — |
| `GEMINI_MODEL` | Gemini モデル名 | `gemini-3.5-flash-lite` |
| `ADMIN_EMAIL` | 追加の管理者メールアドレス | — |
| `PORT` | 待ち受けポート | `8080` |
