/**
 * テストの相手（名前＋LINE の ID）の登録
 *
 * 送る前・反映する前に、決めた相手にだけ試すための一覧（line_test_recipients）。3つの画面で同じ一覧を使う:
 *   週次配信・回覧板のお知らせ …「この人に送る」／ リッチメニュー …「この人だけに反映」
 * はじめは週次配信の中に登録欄があったが、使う画面が増えたので外に出した（2026-12-01）。
 *   - 正式な置き場はマスタのタブ（TestRecipientsPanel をそのまま置く）
 *   - 各画面の相手を選ぶ欄の横の「相手を登録」（TestRecipientsButton）から、同じ欄を小さな窓で開ける
 *
 * 個人（U…）のほか、グループ（C…）・複数人トーク（R…）も登録できる。
 * メッセージはどれにも送れるが、リッチメニューを出せるのは個人だけ（リッチメニューの一覧には個人しか出ない）。
 * 個人には「管理者」の印を付けられる（2026-12-06）。「管理者に送る」「管理者だけに反映」の宛先になる
 * （Edge Function が送るたびに読む。Supabase の Secret LINE_ADMIN_USER_IDS は、印が1人も無いときの予備）。
 * テーブル: sql/migrations/2026-11-08-line-test-recipients.sql（管理者の列は 2026-12-06-line-test-recipients-admin.sql）／ 読み書き: lineTestRecipientService
 */

import React, { useEffect, useState } from 'react';
import {
  listLineTestRecipients,
  addLineTestRecipient,
  deleteLineTestRecipient,
  setLineRecipientAdmin,
  listLineGroups,
  isLineRecipientId,
  lineRecipientKind,
  type LineTestRecipient,
  type LineGroup,
} from '@cc-saas/shared';
import { Loader2, UserPlus, X } from 'lucide-react';
import { showError, showToast, appConfirm } from '@/components/ui/feedback';

/** 個人・グループ・複数人トークの印 */
const KIND_BADGE: Record<'user' | 'group' | 'room', { label: string; cls: string }> = {
  user: { label: '個人', cls: 'bg-emerald-50 text-emerald-700' },
  group: { label: 'グループ', cls: 'bg-amber-50 text-amber-800' },
  room: { label: '複数人トーク', cls: 'bg-amber-50 text-amber-800' },
};

/** 登録・削除の欄（マスタのタブと、小さな窓の両方で使う）。変えたら onChanged を呼ぶ（呼び出し側が一覧を読み直す） */
export const TestRecipientsPanel: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [recipients, setRecipients] = useState<LineTestRecipient[]>([]);
  const [groups, setGroups] = useState<LineGroup[]>([]);
  const [name, setName] = useState('');
  const [lineId, setLineId] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => listLineTestRecipients().then(setRecipients).catch(() => undefined);
  const loadGroups = () => listLineGroups().then(setGroups).catch(() => undefined);
  useEffect(() => {
    load();
    loadGroups();
  }, []);

  const add = async (n = name, id = lineId) => {
    setBusy(true);
    try {
      const row = await addLineTestRecipient(n, id);
      setName('');
      setLineId('');
      await load();
      onChanged?.();
      showToast(`「${row.name}」を登録しました`);
    } catch (e) {
      showError(e instanceof Error ? e.message : '登録できませんでした。');
    } finally {
      setBusy(false);
    }
  };
  const toggleAdmin = async (r: LineTestRecipient) => {
    setBusy(true);
    try {
      await setLineRecipientAdmin(r.id, !r.is_admin);
      await load();
      onChanged?.();
    } catch (e) {
      showError(e instanceof Error ? e.message : '変えられませんでした。');
    } finally {
      setBusy(false);
    }
  };
  const remove = async (r: LineTestRecipient) => {
    const ok = await appConfirm({ title: `「${r.name}」をテストの相手から消しますか？`, message: 'LINE の友だち登録には影響しません。また登録すれば戻せます。', confirmLabel: '消す', danger: true });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteLineTestRecipient(r.id);
      await load();
      onChanged?.();
    } catch (e) {
      console.error(e);
      showError('消せませんでした。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 text-sm text-slate-600">
      <p className="text-xs">
        送る前・反映する前に、決めた相手にだけ試すための一覧です。週次配信・回覧板のお知らせの「この人に送る」と、リッチメニューの「この人だけに反映」で選べます。どのパソコンからでも同じ一覧です。「管理者」に印を付けた人には、「管理者に送る」「管理者だけに反映」で届きます。
      </p>
      <p className="text-xs">
        自分の ID（U で始まる33文字）は、名簿の LINE ID の欄か、LINE Developers の「あなたのユーザーID」で確認できます。グループ（C で始まる）は、公式LINEをそのグループに招待すると、下の「参加中のグループ」に出ます。
      </p>

      <div className="flex flex-wrap items-stretch gap-1.5">
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="名前（例: はな）" className="w-36 text-sm border border-slate-300 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-emerald-500/30" />
        <input
          type="text"
          value={lineId}
          onChange={(e) => setLineId(e.target.value)}
          placeholder="LINEのID（U・C・R から33文字）"
          spellCheck={false}
          className={`w-72 max-w-full text-sm border rounded-lg px-2 py-1.5 font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${lineId && !isLineRecipientId(lineId) ? 'border-red-400' : 'border-slate-300'}`}
        />
        <button onClick={() => add()} disabled={busy || !name.trim() || !isLineRecipientId(lineId)} className="px-3 py-1.5 text-sm font-bold text-white bg-slate-700 rounded-lg hover:bg-slate-800 transition disabled:opacity-40">
          {busy ? <Loader2 size={14} className="animate-spin" /> : '登録'}
        </button>
      </div>

      <div>
        <p className="text-xs font-bold text-slate-600">
          登録済み（{recipients.length}）・管理者 {recipients.filter((r) => r.is_admin).length}人
        </p>
        {recipients.length === 0 ? (
          <p className="text-xs text-slate-500">まだありません。</p>
        ) : (
          <ul className="mt-1 divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {recipients.map((r) => {
              const kind = lineRecipientKind(r.line_user_id) ?? 'user';
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-2 px-2 py-1.5 text-sm">
                  <span className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded ${KIND_BADGE[kind].cls}`}>{KIND_BADGE[kind].label}</span>
                  <span className="font-bold text-slate-700">{r.name}</span>
                  <span className="font-mono text-xs text-slate-500">
                    {r.line_user_id.slice(0, 6)}…{r.line_user_id.slice(-4)}
                  </span>
                  {kind === 'user' && (
                    <label className="ml-auto flex items-center gap-1 text-xs text-slate-600 cursor-pointer">
                      <input type="checkbox" checked={!!r.is_admin} onChange={() => toggleAdmin(r)} disabled={busy} />
                      管理者
                    </label>
                  )}
                  <button onClick={() => remove(r)} disabled={busy} className={`${kind === 'user' ? '' : 'ml-auto '}text-xs text-slate-500 hover:text-red-600 underline disabled:opacity-40`}>
                    消す
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-1 text-[11px] text-slate-500">グループ・複数人トークには、メッセージは送れますが、リッチメニューは出せません（リッチメニューの画面には個人だけが出ます）。</p>
      </div>

      {/* 公式LINE（Bot）が参加中のグループ。line-webhook が参加・発言イベントから控える（line_groups）。登録済みのものは印だけ */}
      <div>
        <p className="text-xs font-bold text-slate-600">
          参加中のグループ（{groups.length}）
          <button onClick={loadGroups} className="ml-2 font-normal text-slate-500 underline hover:text-slate-700">
            読み直す
          </button>
        </p>
        {groups.length === 0 ? (
          <p className="text-xs text-slate-500">まだありません。LINE のグループに公式LINEを招待する（公式アカウント設定の「グループ・複数人トークへの参加を許可」が必要）と、ここに出ます。</p>
        ) : (
          <ul className="text-xs space-y-0.5">
            {groups.map((g) => {
              const registered = recipients.some((r) => r.line_user_id === g.group_id);
              const gName = g.name ?? (g.kind === 'room' ? '複数人トーク' : 'グループ（名前不明）');
              return (
                <li key={g.group_id} className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-slate-700">{gName}</span>
                  <span className="font-mono text-slate-500">
                    {g.group_id.slice(0, 6)}…{g.group_id.slice(-4)}
                  </span>
                  {registered ? (
                    <span className="text-emerald-700">登録済み</span>
                  ) : (
                    <button onClick={() => add(gName, g.group_id)} disabled={busy} className="text-emerald-700 underline hover:text-emerald-900 disabled:opacity-40" title="この名前と ID でテストの相手に登録します">
                      テストの相手に登録
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};

/** 相手を選ぶ欄の横に置くボタン。押すと、登録の欄を小さな窓で開く。閉じたとき・変えたときに onChanged を呼ぶ */
export const TestRecipientsButton: React.FC<{ onChanged?: () => void; className?: string }> = ({ onChanged, className }) => {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
    onChanged?.();
  };
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={className ?? 'flex items-center gap-1 px-2 py-2 text-xs text-slate-600 underline hover:text-slate-900'}
        title="テストの相手（名前と LINE の ID）を足す・消す。マスタのタブでも同じ登録ができます"
      >
        <UserPlus size={14} /> 相手を登録
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={close}>
          <div className="mt-10 w-full max-w-2xl rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-bold text-slate-800">テストの相手</h3>
              <button onClick={close} className="p-1 rounded hover:bg-slate-100" aria-label="閉じる">
                <X size={18} />
              </button>
            </div>
            <TestRecipientsPanel onChanged={onChanged} />
            <div className="mt-4 text-right">
              <button onClick={close} className="px-4 py-2 text-sm font-bold text-white bg-slate-700 rounded-lg hover:bg-slate-800">
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
