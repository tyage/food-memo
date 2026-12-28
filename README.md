# スプーン (`food-memo`)

食事の写真やバーコードから 14 種類の栄養バランスを記録・評価する食事管理アプリ（PWA）。

## セットアップ

1. Firebase Web アプリ設定を配置します（`.gitignore` 対象）。

   ```bash
   cp firebase-applet-config.example.json firebase-applet-config.json
   ```

2. `firestore.rules` をデプロイし、Firestore の `admins/<email>` に管理者ドキュメントを作成します。

3. ビルドして起動します。

   ```bash
   npm install
   npm run build
   GEMINI_API_KEY=your_api_key npm start
   ```

   起動後は `http://localhost:8080` で開けます。

## 環境変数

| 変数 | 説明 | 既定値 |
|---|---|---|
| `GEMINI_API_KEY` | Gemini API キー（未設定時は簡易推定で動作） | — |
| `GEMINI_MODEL` | 使用する Gemini モデル | `gemini-3.5-flash-lite` |
| `ADMIN_EMAIL` | 環境変数で追加する管理者メールアドレス | — |
| `PORT` | リッスンポート | `8080` |

## 設計メモ

- **アクセス制御**: 許可制。管理者は `admins/{email}`、利用許可ユーザーは `allowedUsers/{email}` で管理し、API（Firebase ID トークン検証）と `firestore.rules` の両方で制御しています。
- **バーコード参照**: `userBarcodes`（自分のキャッシュ）→ Open Food Facts の順で参照します。Open Food Facts 側で品質警告がある商品や未登録商品は、成分表示ラベルを撮影して `userBarcodes` に保存できます。
- **構成**: `server.js` + `server/`（HTTP・Auth・Gemini・OFF）、`src/`（フロントエンド、`esbuild` で `public/app.bundle.js` にバンドル）、`shared/nutritionData.js`（栄養計算・食品 DB）。

## コマンド

```bash
npm run build       # フロントエンドビルド
npm test            # ユニットテスト
npm run lint:rules  # firestore.rules の Lint
```
