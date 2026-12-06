-- =====================================================
-- 管理者の LINE ユーザーID を管理画面で持つ（line_test_recipients.is_admin）
-- =====================================================
-- 「管理者に送る」（週次配信など）と「管理者だけに反映」（リッチメニュー）の宛先は、
-- これまで Supabase の Secret LINE_ADMIN_USER_IDS に手で書いていた。
-- マスタ →「テストの相手」で「管理者」に印を付ければ、Edge Function（line-broadcast / line-richmenu）が
-- 送るたびにこの表から読む（2026-12-06）。印の付いた人が1人もいないときだけ、以前の Secret を使う。
--
-- 実行手順: Supabase ダッシュボード → SQL Editor → このファイル全体を貼り付けて Run
-- 冪等: IF NOT EXISTS なので再実行しても安全。RLS とポリシーは 2026-11-08-line-test-recipients.sql のまま
--      （管理画面＝ログイン済みは読み書き可。Edge Function は service_role で読む）
-- =====================================================

ALTER TABLE line_test_recipients ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN line_test_recipients.is_admin IS '管理者（DX委員など）。「管理者に送る」「管理者だけに反映」の宛先。個人（U…）だけ意味がある';

SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name = 'line_test_recipients' ORDER BY ordinal_position;
