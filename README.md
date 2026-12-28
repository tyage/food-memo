<p align="center">
  <img src="docs/logo.svg" width="72" height="72" alt="スプーン" />
</p>

<h1 align="center">スプーン</h1>

<p align="center">
  写真やバーコードから日々の栄養バランスを記録する食事管理アプリ
</p>

<p align="center">
  <a href="docs/setup.md">セットアップ・デプロイ</a> · <a href="docs/architecture.md">設計・データモデル</a>
</p>

## スプーンについて

- **写真・バーコードで記録** — 食事の写真や市販食品のバーコード・成分表示ラベルから料理と栄養価を読み取り、朝食・昼食・夕食・間食ごとに記録します。
- **14項目の栄養バランス** — カロリーやPFCバランスに加え、食物繊維・塩分・ビタミン・ミネラルの過不足と改善アドバイスを1食ごと・1日合計で確認できます。
- **許可制のプライベート運用** — Googleログインと管理者によるメンバー承認制で、許可したユーザーだけが利用できます。

## クイックスタート

`firebase-applet-config.example.json` を `firebase-applet-config.json` にコピーして Firebase 設定を記入し、`firestore.rules` のデプロイと初期管理者 `admins/<email>` の作成を行います。

```bash
npm install
npm run build
GEMINI_API_KEY=your_api_key npm start
```

`http://localhost:8080` で起動します。Firebase の初期設定や環境変数、Cloud Run へのデプロイ手順は [セットアップ・デプロイ](docs/setup.md) を参照してください。

## ドキュメント

- [セットアップ・デプロイ](docs/setup.md) — Firebase 設定、環境変数、テスト、Cloud Run デプロイ
- [設計・データモデル](docs/architecture.md) — ディレクトリ構成、アクセス制御、Firestore コレクション、バーコード照会フロー
