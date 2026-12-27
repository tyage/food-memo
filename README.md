# みのりケア (food-memo)

食事の写真から料理・分量・14種類の栄養素を自動解析し、管理栄養士「みのり」のアドバイスと日々の食事記録を残せるWebアプリです。

## 主な機能

- **AI写真解析**：食事写真を撮影・選択すると、写っている料理と分量を自動認識し、14項目の栄養価を算出します（Gemini API）。
- **日別・食事区分ごとの記録**：朝食・昼食・夕食・間食ごとに記録・更新・削除ができ、過去の日付の閲覧や後追い記録にも対応しています。
- **許可制アクセス制御**：Googleログイン＋管理者によるアプリ内承認／メールアドレス事前登録制。サーバー側（IDトークン検証＋許可リスト確認）とFirestoreセキュリティルールの両方で未許可アクセスをブロックします。管理者はFirestoreの `admins/{email}` コレクション（クライアント書き込み禁止）または環境変数 `ADMIN_EMAIL` で管理します。

## セットアップ

1. `firebase-applet-config.example.json` を `firebase-applet-config.json` にコピーし、Firebase Webアプリの接続情報を設定します。
2. Firestore に管理者ドキュメント `admins/<admin-email>` を作成します（クライアントからは作成不可のため、コンソールまたはCLIから登録）。
3. ビルドして起動します：

```bash
npm install
npm run build
GEMINI_API_KEY=your_api_key npm start
```

起動後、`http://localhost:8080` で確認できます。

## 構成

- `server.js` — Node.js HTTPサーバー（静的配信、Firebase Authプロキシ、IDトークン＆許可リスト検証付き `/api/analyze`）
- `src/client.js` — フロントエンド本体（`esbuild` で `public/app.bundle.js` にバンドル）
- `shared/nutritionData.js` — 食品データベース・栄養評価ロジック
- `public/` — HTML / CSS / アセット
- `firestore.rules` — 許可制・所有者制御・スキーマ検証を含むFirestoreセキュリティルール
