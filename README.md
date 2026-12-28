# スプーン (`food-memo`)

食事の写真やバーコードから料理・分量・14種類の栄養素を記録し、管理栄養士「みのり」のアドバイスと PFC バランスを確認できる PWA 対応の食事管理アプリです。

## 主な機能

- **複数写真＆AI解析**: 1食につき最大 5 枚まで撮影・選択可能。料理写真だけでなく、市販食品の「栄養成分表示」ラベルの読み取りにも対応しています（Gemini API）。
- **バーコード読み取り＆自前記憶**:
  - カメラ（ネイティブ `BarcodeDetector` / iOS Safari 向け `@zxing/browser`）または番号手入力で JAN コードを検索。
  - **Firestore キャッシュ → Open Food Facts** の順に参照し、OFF 側のデータ品質警告（kcal/kJ 不一致や異常値・成分未登録）がある場合は自動追加せず警告表示します。
  - 成分表示ラベルを 1 タップ撮影して自分の Firestore に記憶でき、2 回目以降はオフラインでも即追加できます。
- **14 栄養素の過不足分析**: カロリー・PFC・糖質・食物繊維・食塩相当量・飽和脂肪酸・主要ビタミン／ミネラルを 1 食／1 日合計で可視化。目標コース（減量・維持・増量）と性別基準に応じて基準値を切り替えます。
- **自動保存・過去日管理・オフライン PWA**: 編集のたびに Firestore へ自動保存。Service Worker と Firestore ローカルキャッシュにより、オフラインでも閲覧・記憶済みバーコード・手動追加が動作します。
- **許可制アクセス制御**: Google ログイン＋管理者承認制。サーバー（Firebase ID トークン RS256 検証＋許可リスト確認）と `firestore.rules` の両方で未許可アクセスを遮断します。

## ディレクトリ構成

```text
.
├── server.js                 # HTTP サーバー（ルーティング・静的配信）
├── server/
│   ├── firebaseAuth.js       # Firebase ID トークン検証・許可リスト照会・Auth プロキシ
│   ├── geminiVision.js       # Gemini API による食事写真／成分表示ラベル解析
│   └── openFoodFacts.js      # Open Food Facts 検索・データ品質警告判定
├── src/                      # フロントエンド（esbuild で public/app.bundle.js へ出力）
│   ├── client.js             # エントリポイント（認証・Firestore 同期・画面初期化）
│   ├── firebase.js           # Firebase Auth / Firestore（オフラインキャッシュ付き）初期化
│   ├── state.js              # アプリ状態・DOM 参照・日付／URL／数値サニタイズ
│   ├── storage.js            # 食事自動保存・目標設定・ユーザーバーコード永続化
│   ├── render.js             # 画面・PFC・14 栄養素チャートの描画
│   ├── photos.js             # 写真リサイズ・カメラ操作・AI 解析アップロード
│   ├── barcode.js            # バーコードスキャナ・異常警告 UI・記憶済み商品一覧
│   └── admin.js              # 管理者向けメンバー承認／停止モーダル
├── shared/
│   └── nutritionData.js      # 14 栄養素定義・目標計算・食品 DB・スコア評価ロジック
├── public/
│   ├── index.html            # 単一ページ UI
│   ├── index.css             # スタイルシート
│   ├── manifest.json         # PWA マニフェスト
│   ├── sw.js                 # Service Worker（App Shell キャッシュ）
│   └── assets/               # アイコン・アバター等の静的アセット
├── test/                     # Node 標準テストランナー (`node --test`) ユニットテスト
└── firestore.rules           # 許可制・所有者限定・スキーマ検証セキュリティルール
```

## API エンドポイント

| メソッド・パス | 認証 | 用途 |
|---|---|---|
| `GET /api/status` | 不要 | Vision API 有効状態・許可制フラグの確認 |
| `GET /api/me` | 要ログイン | ログイン中ユーザーの承認状態・管理者フラグ確認 |
| `POST /api/analyze` | 要承認 | 食事写真または市販食品ラベル画像の解析 |
| `POST /api/barcode` | 要承認 | Open Food Facts からの JAN 商品検索・品質チェック |
| `ALL /__/auth/*` | — | Firebase Auth 同一オリジンプロキシ |

## Firestore コレクション

すべてのコレクションは [`firestore.rules`](firestore.rules) でデフォルト拒否・厳格スキーマ検証されています。

| コレクション | ドキュメント ID | 役割 |
|---|---|---|
| `admins` | `{email}` | 管理者一覧（クライアント書き込み禁止・コンソール／CLI から登録） |
| `allowedUsers` | `{email}` | 承認済み／停止中ユーザー一覧（管理者のみ管理） |
| `accessRequests` | `{uid}` | 未許可ユーザーからの利用申請 |
| `userProfiles` | `{uid}` | 目標コース・性別基準・1日目標カロリー |
| `mealLogs` | `{uid}_{YYYY-MM-DD}_{mealType}` | 日別・食事区分別の記録（写真サムネイル・料理一覧・栄養集計） |
| `userBarcodes` | `{uid}_{barcode}` | ラベル撮影から記憶した市販食品の 14 栄養素キャッシュ |

## 環境変数

| 変数名 | 必須 | 説明 |
|---|---|---|
| `GEMINI_API_KEY` | 任意 | Gemini API キー（未設定時は簡易推定フォールバックで動作） |
| `GEMINI_MODEL` | 任意 | 使用する Gemini モデル名（既定: `gemini-3.5-flash-lite`） |
| `ADMIN_EMAIL` | 任意 | 環境変数で追加指定する管理者メールアドレス（`admins/{email}` と併用可） |
| `PORT` | 任意 | リッスンポート（既定: `8080`） |

## セットアップ＆ローカル起動

1. 設定テンプレートをコピーして Firebase Web アプリの接続情報を記入します（`.gitignore` 対象）。

   ```bash
   cp firebase-applet-config.example.json firebase-applet-config.json
   ```

2. Firestore に管理者ドキュメント `admins/<your-email>` を作成し、セキュリティルールをデプロイします。

3. 依存パッケージのインストール・ビルド・起動：

   ```bash
   npm install
   npm run build
   GEMINI_API_KEY=your_api_key npm start
   ```

   起動後、`http://localhost:8080` で確認できます。

## テスト・チェック

```bash
npm test              # ユニットテスト（Open Food Facts 品質判定・栄養評価計算）
npm run lint:rules    # Firestore セキュリティルールの ESLint チェック
npm run build         # フロントエンドのバンドルビルド
```
