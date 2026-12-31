# 設計・データモデル

## 全体構成

単一の Node.js HTTP サーバーが静的アセット配信、Firebase Auth の同一オリジンプロキシ、および認証付き API（写真解析・自由入力解析・バーコード検索・アドバイス生成）を担い、食事記録やユーザー設定はクライアントから Firestore に直接同期します。

```text
.
├── server.js                 # HTTP サーバー・API ルーティング
├── server/
│   ├── http.js               # JSON 送受信・静的ファイル配信
│   ├── firebaseAuth.js       # Firebase ID トークン検証・許可リスト照会・Auth プロキシ
│   ├── gemini.js             # Gemini による写真解析・自由入力解析・アドバイス生成
│   └── openFoodFacts.js      # Open Food Facts 検索・データ品質チェック
├── src/                      # フロントエンド（esbuild で public/app.bundle.js にバンドル）
│   ├── client.js             # エントリポイント・自由入力追加・イベント制御
│   ├── firebase.js           # Firebase Auth / Firestore（ローカル永続キャッシュ）初期化
│   ├── api.js                # サーバー API クライアント
│   ├── dom.js                # DOM 生成・トースト通知ヘルパー
│   ├── state.js              # アプリ状態・日付／URL 同期・栄養値サニタイズ
│   ├── storage.js            # 自動保存キュー・目標設定・バーコード記憶の永続化
│   ├── sync.js               # 認証状態・Firestore リアルタイム購読
│   ├── advice.js             # 食事内容ベースの AI アドバイス取得・キャッシュ
│   ├── render.js             # 画面・PFC・14 栄養素チャートの描画
│   ├── photos.js             # 画像リサイズ・カメラ撮影・解析フロー
│   ├── barcode.js            # バーコード読み取り・品質警告 UI
│   └── admin.js              # 管理者用メンバー承認・停止モーダル
├── shared/
│   └── nutritionData.js      # 14 栄養素の目標計算・100 点スコア評価ロジック
├── public/                   # HTML / CSS / PWA マニフェスト / Service Worker / アイコン
├── firestore.rules           # 許可制・所有者境界・スキーマ検証ルール
└── test/                     # Node 標準テストランナーによる自動テスト
```

## アクセス制御とセキュリティ

公開 URL が第三者に知られても API クレジットやデータが消費されないよう、二重でアクセス制御を行っています。

1. **サーバー API（`/api/analyze`, `/api/parse-meal`, `/api/advice`, `/api/barcode`）**
   - `Authorization: Bearer <ID_TOKEN>` を Google 公開証明書で RS256 署名検証し、メール確認済みかつ `admins/{email}` または `allowedUsers/{email}`（`status == "approved"`）に存在するユーザーのみ許可します。
2. **Firestore セキュリティルール（[`firestore.rules`](../firestore.rules)）**
   - 全コレクションで未承認ユーザーを拒否し、`userProfiles`・`mealLogs`・`userBarcodes`・`dailyAdvice` は `ownerId == request.auth.uid` の本人のみ読み書き可能です。
   - 書き込み時はフィールド一覧・文字列長・数値の上下限（14 栄養素すべて）をルール側で検証します。

## Firestore コレクション

| コレクション | ドキュメント ID | 用途 |
|---|---|---|
| `admins` | `{email}` | 管理者（クライアントからの書き込み不可） |
| `allowedUsers` | `{email}` | 許可済み・停止中メンバー（管理者のみ更新可） |
| `accessRequests` | `{uid}` | 未承認ユーザーからの利用申請 |
| `userProfiles` | `{uid}` | 目的コース（減量・維持・増量）、性別基準、目標カロリー |
| `mealLogs` | `{uid}_{YYYY-MM-DD}_{mealType}` | 日付・食事区分ごとの記録（サムネイル・料理一覧・栄養集計） |
| `dailyAdvice` | `{uid}_{YYYY-MM-DD}` | 日付ごとのみのりの AI アドバイス（内容ハッシュ付き） |
| `userBarcodes` | `{uid}_{barcode}` | 成分表示ラベルから記憶したユーザー別バーコード栄養キャッシュ |

## 記録と栄養評価

- **栄養基準**: 厚生労働省「日本人の食事摂取基準（2025年版）」をベースに、当日の夕食記録前までは記録済みの食事区分に応じた配分（朝 25%・昼 40%・夕 35%）で毎食ごとに点数と過不足を評価し、夕食記録後または過去日は 1 日分（100%）で評価します。
- **入力の省力化**: 写真解析・自由入力（`POST /api/parse-meal`）・バーコード連続スキャンに加え、過去の記録（`mealLogs`）からよく食べるメニューをワンタップで再追加できます。
- **書き込み時のみ生成する AI アドバイス（`POST /api/advice`）**: 食事の保存・削除・目標変更のタイミングだけ AI アドバイスを生成して `dailyAdvice` に永続化します。画面表示・アプリ再起動・過去日の閲覧・別端末同期時は AI を呼ばず保存済みデータをそのまま表示します。

## バーコード検索と品質チェック

市販食品のバーコード読み取りは以下の順で動作します。

1. **ユーザー自身のキャッシュ（`userBarcodes`）を優先参照**
   - 一度ラベル撮影で記憶した商品はネットワーク検索なしで即座に追加でき、オフラインでも動作します。
2. **Open Food Facts の照会と品質警告**
   - 未記憶のバーコードはサーバー経由で Open Food Facts API v2 を照会します。
   - 栄養データの自動書き換え（推定値での上書き）は行わず、Open Food Facts の `data_quality_errors_tags` / `data_quality_warnings_tags`（kcal と kJ の不一致、カテゴリ比の異常値など）や栄養未登録を検知した場合は警告を表示し、パッケージの栄養成分表示ラベル撮影（→ `userBarcodes` への記憶）または登録値のそのまま追加を選べます。

## オフライン・PWA 対応

- Service Worker（`public/sw.js`）が App Shell をネットワーク優先＋オフラインキャッシュフォールバックで配信します。
- Firestore SDK の `persistentLocalCache` により、オフライン中も過去の記録閲覧や記憶済みバーコードの追加・編集が可能で、オンライン復帰時に自動同期されます。
