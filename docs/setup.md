# セットアップ・デプロイ

## 必要な環境

- Node.js 22 以上
- Firebase プロジェクト（Authentication の Google ログインと Firestore を有効化）
- Gemini API キー（写真・成分表示ラベルの解析に使用）

## 1. Firebase の準備

1. Firebase コンソールで **Authentication** を有効にし、ログイン方法から **Google** を有効にします。
2. **Firestore Database** を作成し、リポジトリ直下の [`firestore.rules`](../firestore.rules) をデプロイします。
3. アプリは許可制で動作するため、Firestore の `admins` コレクションに初期管理者のメールアドレス（小文字）をドキュメント ID とした空ドキュメント `admins/<email>` を作成します。
   - 初期管理者はログイン後、画面右上の「メンバー管理」から他のユーザーの利用申請を承認・追加できます。
4. Firebase Web アプリの設定値を `firebase-applet-config.json` に記入します。

```bash
cp firebase-applet-config.example.json firebase-applet-config.json
```

```json
{
  "projectId": "YOUR_FIREBASE_PROJECT_ID",
  "appId": "YOUR_FIREBASE_APP_ID",
  "apiKey": "YOUR_FIREBASE_WEB_API_KEY",
  "authDomain": "YOUR_FIREBASE_PROJECT_ID.firebaseapp.com",
  "firestoreDatabaseId": "YOUR_FIRESTORE_DATABASE_ID",
  "storageBucket": "YOUR_FIREBASE_PROJECT_ID.firebasestorage.app",
  "messagingSenderId": "YOUR_MESSAGING_SENDER_ID"
}
```

## 2. ローカル起動

```bash
npm install
npm run build
GEMINI_API_KEY=your_api_key npm start
```

起動後、`http://localhost:8080` でアクセスできます。

## 3. 環境変数

| 変数 | 説明 | 既定値 |
|---|---|---|
| `GEMINI_API_KEY` | 写真・成分表示ラベル解析に使う Gemini API キー | — |
| `GEMINI_MODEL` | 使用する Gemini モデル名 | `gemini-3.5-flash-lite` |
| `ADMIN_EMAIL` | サーバー側で追加指定する管理者メールアドレス | — |
| `PORT` | HTTP サーバーの待ち受けポート | `8080` |

## 4. テスト・検証コマンド

```bash
npm run build       # フロントエンドのバンドル出力 (public/app.bundle.js)
npm test            # ユニットテスト・HTTP ルート検証
npm run lint:rules  # firestore.rules の静的チェック
```

## 5. Cloud Run へのデプロイ

1. Secret Manager 等に `GEMINI_API_KEY` を登録します。
2. Cloud Run の公開ドメインを Firebase コンソールの **Authentication > 設定 > 承認済みドメイン** に追加します。
   - サーバー自身が `/__/auth/*` を同一オリジンプロキシするため、サードパーティ Cookie が制限されたブラウザや PWA からも Google ログインが動作します。
3. ローカルで `npm run build` を実行して `public/app.bundle.js` を生成したうえで、Cloud Run へデプロイします。
