# sql/ — 本番 Supabase（iplc = sekigaya-portal）の DB 定義

SQL は Supabase ダッシュボードの SQL Editor に貼り付けて手動実行する（マイグレーションツールは使っていない）。

| 場所 | 用途 |
|---|---|
| `schema/full-setup-cc-saas.sql` | 新しい環境をゼロから作るときの全テーブル定義。最新の列（kind / apply_deadline / target_audience など）を含む |
| `migrations/2026-*.sql` | 既存環境に後から足した変更。**ファイル名の日付順に実行**する。`IF NOT EXISTS` なので再実行しても安全 |
| `storage/newsletter-images-storage-setup-prod.sql` | 画像・PDF 用バケット `newsletter-images` の作成とポリシー |
| `storage/pending-images-setup.sql` | 抽出画像の一時保管テーブル |
| `archive/` | 旧環境向けの統合スクリプトや dev/prod の重複版。現在は使わない |

最近のマイグレーション: `2026-12-06-line-test-recipients-admin.sql`（テストの相手に「管理者」の印 `is_admin`。「管理者に送る」「管理者だけに反映」の宛先）、`2026-12-01-circular-notice-sends.sql`（回覧板のお知らせの配信履歴 `circular_notice_sends`。**未適用**。無くても送信はできるが、画面の「配信履歴」に「表がありません」と出て、履歴が残らない）、`2026-11-21-survey-reading.sql`（アンケートの定義 `surveys`・票 `survey_sheets`・AI 利用記録 `ai_usage_log`。**未適用**。無いと管理画面「アンケート」タブは動くが再読み込みで消える。`docs/アンケート読み取り.md`）、`2026-11-08-line-groups.sql`（Bot が参加中の LINE グループの控え `line_groups`。**未適用**。Edge Function `line-webhook` と `line-broadcast` の再デプロイもセット）、`2026-11-08-move-event-cards-from-archived.sql`（旧版の号に取り残された予定カードを公開中の同名の号へ付け替える一括修正。**未適用**。先頭の確認 SELECT で対象を見てから Run）、`2026-11-08-line-test-recipients.sql`（週次配信「この人に送る」の送り先＝名前＋LINEユーザーID の共有登録。**未適用**。無いと登録時にその旨のエラー）、`2026-11-08-weekly-digest-revision.sql`（週次配信の下書きの版番号 `revision`（トリガーで自動加算）と、配信履歴・予約の `draft_revision`。**未適用**。無くても画面は動くが版番号が出ない）、`2026-11-08-weekly-digest-drafts-period.sql`（週次配信の下書きに「内容の期間」の手調整 `period_from` / `period_to`。**未適用**。無くても画面は動くが期間の指定が保存されない）、`2026-10-26-drive-imports.sql`（Drive 自動取り込みの取込記録）、`2026-10-26-event-cards-hero-source.sql`（週次配信カードの画像の元の選択 `event_cards.hero_source`）、`2026-10-11-line-bus.sql`（公式LINEのバス時刻表。2026-10-11 に CLI で本番適用済み）、`2026-09-24-weekly-digest-drafts.sql` と `2026-09-24-weekly-digest-drafts-multi.sql`（週次配信の下書き。配信日ごとに複数。2026-09-24 に Supabase MCP で本番適用済み）、`2026-09-26-venues-master.sql`（会場マスター＋既存カードの場所表記の整理。2026-09-26 に本番適用済み）。

適用済みかどうかは、アプリの登録処理が「未追加の列を外して再試行」するため、動作からは分かりにくい。
確認するときは各マイグレーション末尾の `SELECT column_name ...` を SQL Editor で実行する。
