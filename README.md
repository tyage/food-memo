# スプーン (food-memo)

食事の写真やバーコードから料理・分量・14種類の栄養素を自動解析し、管理栄養士「みのり」のアドバイスと日々の食事記録を残せるWebアプリです。

## 主な機能

- **複数写真＆AI解析**：1食につき最大5枚まで撮影・複数選択して追加でき、写っている料理や市販食品の栄養成分表示ラベルから14項目の栄養価を自動算出します（Gemini API）。
- **バーコード読み取り**：カメラ（iOS Safari対応のZXing / ネイティブBarcodeDetector）または番号手入力でJANコードから商品栄養価を自動追加します（Open Food Facts API、未登録商品は成分表示ラベル撮影に誘導）。
- **自動保存・過去日管理**：写真追加・バーコード追加・分量変更・料理削除のたびに自動でFirestoreへ保存されます。過去の日付の閲覧や後追い記録にも対応しています。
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

- `server.js` — Node.js HTTPサーバー（静的配信、Firebase Authプロキシ、IDトークン＆許可リスト検証付き `/api/analyze`・`/api/barcode`）
- `src/client.js` — フロントエンド本体（`esbuild` で `public/app.bundle.js` にバンドル）
- `shared/nutritionData.js` — 食品データベース・栄養評価ロジック
- `public/` — HTML / CSS / アセット
- `firestore.rules` — 許可制・所有者制御・スキーマ検証を含むFirestoreセキュリティルール
