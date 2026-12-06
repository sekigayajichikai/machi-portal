import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth, PasswordLogin, countReviewUpdates } from '@cc-saas/shared';
import { CircularBoard } from '@/components/admin/CircularBoard';
import { ReportBoard } from '@/components/admin/ReportBoard';
import { WeeklyDigest } from '@/components/admin/WeeklyDigest';
import { RichMenuManager } from '@/components/admin/RichMenuManager';
import { CircularCarousel } from '@/components/admin/CircularCarousel';
import { MastersPanel } from '@/components/admin/MastersPanel';
import { EventsPanel } from '@/components/admin/EventsPanel';
import { SurveyPanel } from '@/components/admin/survey/SurveyPanel';
import { FileText, LogOut, Newspaper, Send, LayoutGrid, Database, Calendar, Trash2, BookOpen, ClipboardList, Menu, X } from 'lucide-react';
import { Badge, btnClass, DelayedSpinner } from '@/components/ui/kit';
import { TrashDialog } from '@/components/admin/TrashDialog';
import { HelpDialog } from '@/components/admin/HelpDialog';
import { appConfirm } from '@/components/ui/feedback';

/** 管理画面の作成対象（タブの並びは 回覧板 → 予定 → 週次配信 → リッチメニュー → 関ヶ谷レポート → マスタ。毎月の作業の順。2026-10-27）。'circulars' = 電子回覧板（PDF抽出）/ 'reports' = 関ヶ谷レポート（読み物記事）/ 'weekly' = 週次配信 / 'richmenu' = LINE リッチメニュー / 'events' = 予定（号をまたぐ予定カードの一覧・編集）/ 'masters' = マスタ（会場・主催団体・発行元）/ 'survey' = アンケート（紙の回答用紙の AI 読み取りと集計。2026-11-21 試作） */
type AdminMode = 'circulars' | 'reports' | 'weekly' | 'notice' | 'richmenu' | 'events' | 'masters' | 'survey';

function AdminContent() {
  const { isAuthenticated, isLoading, logout, aiReady } = useAuth();
  const [showTrash, setShowTrash] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // URLの ?mode=reports で直接レポート画面を開ける（ブックマーク用）
  const [mode, setMode] = useState<AdminMode>(() =>
    (['reports', 'weekly', 'notice', 'richmenu', 'events', 'masters', 'survey'].find((m) => m === new URLSearchParams(window.location.search).get('mode')) as AdminMode | undefined) ?? 'circulars'
  );

  /**
   * 担当者から回答が届いた号の数。
   * 承認されても知らせは届かないので、管理画面を開いたときにタブのバッジで気づけるようにする。
   * 回覧板タブに切り替えたときも数え直す（そこで公開すれば減るため）。
   */
  const [reviewUpdates, setReviewUpdates] = useState({ approved: 0, changesRequested: 0 });
  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    countReviewUpdates()
      .then((r) => { if (active) setReviewUpdates(r); })
      .catch(() => {});
    return () => { active = false; };
  }, [isAuthenticated, mode]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <DelayedSpinner />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <PasswordLogin />;
  }

  /** 左のサイドの一覧（6-1）。毎月の作業の順。マスタは最後 */
  const NAV: Array<{ key: AdminMode; label: string; icon: React.ReactNode }> = [
    { key: 'circulars', label: '回覧板', icon: <FileText size={16} aria-hidden /> },
    { key: 'events', label: '予定', icon: <Calendar size={16} aria-hidden /> },
    { key: 'weekly', label: '週次配信', icon: <Send size={16} aria-hidden /> },
    { key: 'notice', label: '回覧板のお知らせ', icon: <Newspaper size={16} aria-hidden /> },
    { key: 'richmenu', label: 'リッチメニュー', icon: <LayoutGrid size={16} aria-hidden /> },
    { key: 'reports', label: '関ヶ谷レポート', icon: <Newspaper size={16} aria-hidden /> },
    { key: 'survey', label: 'アンケート', icon: <ClipboardList size={16} aria-hidden /> },
    { key: 'masters', label: 'マスタ', icon: <Database size={16} aria-hidden /> },
  ];
  const go = (m: AdminMode) => {
    setMode(m);
    setMenuOpen(false);
    window.scrollTo(0, 0);
  };
  /** 今いる場所: 薄い青の背景・左の線・太字（6-2）。選んでいないものは slate-700 */
  const navItem = (active: boolean) =>
    `flex w-full items-center gap-2 min-h-11 border-l-4 px-4 text-left text-base transition ${
      active ? 'border-primary-600 bg-primary-50 font-bold text-primary-800' : 'border-transparent text-slate-700 hover:bg-slate-100'
    }`;
  const utilItem = 'flex w-full items-center gap-2 min-h-11 px-4 text-left text-base text-slate-700 hover:bg-slate-100';

  const navList = (
    <nav aria-label="管理画面のメニュー" className="py-2">
      <ul>
        {NAV.map((n) => (
          <li key={n.key}>
            <button onClick={() => go(n.key)} aria-current={mode === n.key ? 'page' : undefined} className={navItem(mode === n.key)}>
              {n.icon}
              <span className="flex-1">{n.label}</span>
              {/* 担当者から回答が届いた号の数。知らせが届く仕組みは無いので、ここで気づけるようにする */}
              {n.key === 'circulars' && reviewUpdates.changesRequested > 0 && <Badge tone="yellow">修正依頼 {reviewUpdates.changesRequested}</Badge>}
              {n.key === 'circulars' && reviewUpdates.approved > 0 && <Badge tone="green">承認済み {reviewUpdates.approved}</Badge>}
            </button>
          </li>
        ))}
      </ul>
      <ul className="mt-2 border-t border-slate-200 pt-2">
        <li>
          <button onClick={() => { setShowHelp(true); setMenuOpen(false); }} className={utilItem}>
            <BookOpen size={16} aria-hidden /> 使い方
          </button>
        </li>
        <li>
          <button onClick={() => { setShowTrash(true); setMenuOpen(false); }} className={utilItem}>
            <Trash2 size={16} aria-hidden /> ゴミ箱
          </button>
        </li>
        <li>
          <button
            onClick={async () => {
              if (await appConfirm({ title: 'ログアウトしますか？', confirmLabel: 'ログアウト' })) logout();
            }}
            className={utilItem}
          >
            <LogOut size={16} aria-hidden /> ログアウト
          </button>
        </li>
      </ul>
    </nav>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4">
        <span className="flex items-center gap-2 text-xl font-bold text-slate-800">
          <FileText size={20} className="text-primary-600" aria-hidden />
          関ヶ谷ポータル 管理
        </span>
        {/* 携帯はヘッダーの「メニュー」で縦に出す（6-1） */}
        <button onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen} className={`${btnClass('secondary')} md:hidden`}>
          {menuOpen ? <X size={16} aria-hidden /> : <Menu size={16} aria-hidden />}
          メニュー
        </button>
      </header>
      {menuOpen && <div className="border-b border-slate-200 bg-white md:hidden">{navList}</div>}
      {showTrash && <TrashDialog onClose={() => setShowTrash(false)} />}
      {showHelp && <HelpDialog onClose={() => setShowHelp(false)} />}
      {!aiReady && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          AI の読み取りと LINE 配信を使えません。ログアウトして、もう一度ログインしてください。直らないときは管理担当に連絡してください。
        </div>
      )}

      <div className="md:flex">
        <aside className="hidden w-[232px] shrink-0 border-r border-slate-200 bg-white md:block md:min-h-[calc(100vh-3.5rem)]">
          <div className="sticky top-0">{navList}</div>
        </aside>
        <main className="min-w-0 flex-1 p-4 md:p-8">
          <div className="mx-auto max-w-6xl">
            {mode === 'circulars' ? <CircularBoard /> : mode === 'reports' ? <ReportBoard /> : mode === 'weekly' ? <WeeklyDigest /> : mode === 'notice' ? <CircularCarousel /> : mode === 'richmenu' ? <RichMenuManager /> : mode === 'events' ? <EventsPanel /> : mode === 'survey' ? <SurveyPanel /> : <MastersPanel />}
          </div>
        </main>
      </div>
    </div>
  );
}

export default function AdminPage() {
  return (
    <AuthProvider>
      <AdminContent />
    </AuthProvider>
  );
}
