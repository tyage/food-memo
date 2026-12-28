# スプーン (`food-memo`)

食事の写真やバーコードから 14 種類の栄養バランスを記録・評価する食事管理アプリ（PWA）。

## 前提

- Node.js 22+
- Google ログインと Firestore を有効化した Firebase プロジェクト

## セットアップ

1. Firebase Web アプリ設定を配置します（`.gitignore` 対象）。

   ```bash
   cp firebase-applet-config.example.json firebase-applet-config.json
   ```

2. `firestore.rules` をデプロイし、許可制の初期管理者として Firestore に `admins/<email>` ドキュメントを作成します。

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

## コマンド

```bash
npm run build       # フロントエンドビルド
npm test            # ユニットテスト
npm run lint:rules  # firestore.rules の Lint
```
