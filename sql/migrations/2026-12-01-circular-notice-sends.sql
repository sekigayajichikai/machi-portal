-- =====================================================
-- 回覧板のお知らせの配信履歴 circular_notice_sends を追加
-- =====================================================
-- 管理画面「回覧板のお知らせ」から LINE へ送ったもの（テストと全員配信）を記録する。
-- 「どの号を、いつ、だれに送ったか」を残し、同じ号を二度全員に送るのに気づけるようにする。
-- 週次配信の履歴（weekly_digest_sends）とは別の表にする（週次配信の「この配信日は配信済み」の判定に混ざらないように）。
--
-- 実行手順: Supabase ダッシュボード → SQL Editor → このファイル全体を貼り付けて Run
-- 冪等: 再実行しても安全。未作成でも送信自体は動く（履歴だけ残らず、画面に「履歴の表がありません」と出る）。
-- =====================================================

CREATE TABLE IF NOT EXISTS circular_notice_sends (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  newsletter_id UUID REFERENCES newsletters(id) ON DELETE SET NULL,  -- 送った号（号を消しても履歴は残す）
  issue_title TEXT,                     -- 号の題名（送った時点の文字）
  mode TEXT NOT NULL,                   -- user（選んだ1人へのテスト）/ broadcast（全員）
  recipient_name TEXT,                  -- テストの相手の名前（全員配信では空）
  text TEXT,                            -- 最初に送る文
  card_count INTEGER,                   -- カルーセルのカードの枚数
  messages JSONB,                       -- 送ったメッセージ全体（Flex JSON 含む）
  line_status INTEGER,                  -- LINE API の HTTP ステータス
  sent_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
COMMENT ON TABLE circular_notice_sends IS '回覧板のお知らせ（毎月の公開の案内）の LINE 送信履歴';

CREATE INDEX IF NOT EXISTS idx_circular_notice_sends_sent_at ON circular_notice_sends (sent_at DESC);

-- 管理画面（ログイン済み）だけが読み書きできる（週次配信の履歴と同じ）
ALTER TABLE circular_notice_sends ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS circular_notice_sends_admin ON circular_notice_sends;
CREATE POLICY circular_notice_sends_admin ON circular_notice_sends
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

SELECT column_name, data_type
FROM information_schema.columns
WHERE table_name = 'circular_notice_sends';