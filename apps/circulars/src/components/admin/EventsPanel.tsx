/**
 * 予定タブ（予定カードを号をまたいで一覧・編集する）
 *
 * 予定カード（event_cards）は号にぶら下がっているが、困りごと（号をまたぐ二重登録・別の号の記事を付けたい・
 * 場所や主催の表記ゆれ）はどれも号をまたぐので、全号のカードを日付順に1つの一覧で扱う。
 * - 既定は「今日以降（＋日付未定）・全号」。下書き・旧版の号のカードはバッジで区別（公開側には出ていない）
 * - 同じ日に似た題名の予定（eventMatch.ts の isSameEventTitle）があれば行の下に警告し、見比べて片方にまとめられる
 * - 場所・主催が会場マスタ／主催団体マスタに無い表記なら薄い黄色に「マスタ未登録」を添える
 * - 行をクリックすると編集ダイアログ（号の画面・週次配信と同じもの）
 * 仕様: docs/予定管理-設計.md
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  getAdminEventCards,
  updateEventCard,
  deleteEventCard,
  getVenuesSafe,
  getOrganizers,
  normalizeVenueText,
  checkEvents,
  removeCalendarEventByCard,
  type AdminEventCard,
  type Venue,
} from '@cc-saas/shared';
import { Search, RefreshCw, AlertTriangle, X, CalendarCheck, Sparkles } from 'lucide-react';
import { showError, appConfirm } from '@/components/ui/feedback';
import { Button, Badge, PageTitle, Said, useSaid, DelayedSpinner, inputClass, selectClass } from '@/components/ui/kit';
import { EventCardEditDialog } from './EventCardEditDialog';
import { CalendarSyncDialog } from './CalendarSyncDialog';
import { CATEGORY_META, KIND_META } from './EventCandidateDialog';
import { findDuplicateGroups, buildMergeUpdates, type DuplicateReason } from './eventMatch';
import { checkEventByRule, issueBadge, type EventIssue } from './eventQualityCheck';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** YYYY-MM-DD → 10/3(土) */
const mdw = (ymd: string | null) => {
  if (!ymd) return '日付未定';
  const d = new Date(ymd + 'T00:00:00');
  if (isNaN(d.getTime())) return ymd;
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAYS[d.getDay()]})`;
};

const STATUS_BADGE: Record<string, { label: string }> = {
  draft: { label: '下書き' },
  archived: { label: '旧版' },
};

type TypeFilter = 'all' | 'reserve' | 'recurring' | 'open' | 'none' | 'community' | 'support' | 'class';
const TYPE_FILTERS: Array<{ key: TypeFilter; label: string }> = [
  { key: 'all', label: '種別・性質: すべて' },
  { key: 'reserve', label: CATEGORY_META.reserve.label },
  { key: 'recurring', label: CATEGORY_META.recurring.label },
  { key: 'open', label: CATEGORY_META.open.label },
  { key: 'none', label: '種別なし' },
  { key: 'community', label: KIND_META.community.label },
  { key: 'support', label: KIND_META.support.label },
  { key: 'class', label: KIND_META.class.label },
];

export const EventsPanel: React.FC = () => {
  const [cards, setCards] = useState<AdminEventCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [includePast, setIncludePast] = useState(false);
  const [newsletterFilter, setNewsletterFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [topicOnly, setTopicOnly] = useState(false);
  const [showExcluded, setShowExcluded] = useState(true);
  const [query, setQuery] = useState('');
  const [venues, setVenues] = useState<Venue[]>([]);
  const [organizerNames, setOrganizerNames] = useState<Set<string>>(new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  /** 見比べ中の2件（左・右） */
  const [comparing, setComparing] = useState<[AdminEventCard, AdminEventCard] | null>(null);
  const [merging, setMerging] = useState(false);
  /** 「カレンダーに反映」ダイアログを開いているか */
  const [syncing, setSyncing] = useState(false);
  /** AIの点検結果（予定ID → 指摘）。「AIで点検」を押したときだけ入る */
  const [aiIssues, setAiIssues] = useState<Map<string, EventIssue[]>>(new Map());
  const [checking, setChecking] = useState(false);
  /** 押したボタンの横に出す結果（5-5） */
  const { said, saidOf } = useSaid();

  /** 機械判定の点検（常に効く。費用ゼロ） */
  const ruleIssues = useMemo(() => {
    const today = todayYmd();
    const m = new Map<string, EventIssue[]>();
    for (const c of cards) {
      const list = checkEventByRule(c, today);
      if (list.length > 0) m.set(c.id, list);
    }
    return m;
  }, [cards]);

  /** その予定の指摘（機械判定＋AI） */
  const issuesOf = (c: AdminEventCard): EventIssue[] => [...(ruleIssues.get(c.id) ?? []), ...(aiIssues.get(c.id) ?? [])];

  /** 一覧に出ている予定をまとめてAIに点検してもらう（Gemini 1回。無料枠に収まる） */
  const runAiCheck = async () => {
    const targets = visible.filter((c) => c.event_date);
    if (targets.length === 0) return;
    setChecking(true);
    said('ai', null);
    try {
      const found = await checkEvents(
        targets.map((c, i) => ({
          index: i,
          date: c.event_date,
          title: c.title,
          location: c.event_location,
          organizer: c.organizer,
          source: c.source_pdf_label ?? c.newsletter_title,
        }))
      );
      const m = new Map<string, EventIssue[]>();
      for (const f of found) {
        const card = targets[f.index];
        if (!card) continue;
        m.set(card.id, [...(m.get(card.id) ?? []), { from: 'ai', reason: f.reason, severity: f.severity }]);
      }
      setAiIssues(m);
      said('ai', found.length === 0 ? '✓ 気になる予定はありませんでした' : `✓ ${m.size}件の予定に指摘があります`);
    } catch (e: any) {
      console.error('AI点検エラー:', e);
      const msg = String(e?.message ?? e);
      // 無料枠の制限は「1分5回」と「1日20回」の2種類。後者は待っても今日は戻らない
      showError(
        /PerDay|per day/i.test(msg)
          ? 'AIの無料枠の1日の上限に達しました。日付が変わってからお試しください（機械判定の印はそのまま使えます）。'
          : /429|RESOURCE_EXHAUSTED|quota/i.test(msg)
            ? 'AIの無料枠の回数制限にかかりました。1分ほど待ってからもう一度押してください。'
            : `点検できませんでした。${msg}`
      );
    } finally {
      setChecking(false);
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      setCards(await getAdminEventCards(includePast ? {} : { fromDate: todayYmd() }));
    } catch (e) {
      console.error('予定の読み込みエラー:', e);
      showError('予定を読み込めませんでした。');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [includePast]);

  useEffect(() => {
    getVenuesSafe().then(setVenues);
    getOrganizers()
      .then((os) => setOrganizerNames(new Set(os.map((o) => o.name))))
      .catch(() => setOrganizerNames(new Set()));
  }, []);

  /** 会場マスタの正式名（正規化済み）。別名はマスタに寄せる前の表記なので「無い表記」として色を付ける */
  const venueKeys = useMemo(() => new Set(venues.map((v) => normalizeVenueText(v.name))), [venues]);
  const unknownVenue = (loc: string | null) => !!loc && venues.length > 0 && !venueKeys.has(normalizeVenueText(loc));
  const unknownOrganizer = (org: string | null | undefined) => !!org && organizerNames.size > 0 && !organizerNames.has(org);

  /** 号の選択肢（一覧に出ているカードの号） */
  const newsletterOptions = useMemo(() => {
    const m = new Map<string, { title: string; status: string | null }>();
    for (const c of cards) if (!m.has(c.newsletter_id)) m.set(c.newsletter_id, { title: c.newsletter_title ?? '回覧板なし', status: c.newsletter_status });
    return Array.from(m.entries());
  }, [cards]);

  /** 重複の組は絞り込み前の全件で探す（絞り込みで相手が隠れても警告は出す） */
  const duplicates = useMemo(() => findDuplicateGroups(cards), [cards]);
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards.filter((c) => {
      if (newsletterFilter !== 'all' && c.newsletter_id !== newsletterFilter) return false;
      if (topicOnly && !c.weekly_topic) return false;
      if (!showExcluded && c.digest_exclude) return false;
      if (typeFilter !== 'all') {
        if (typeFilter === 'none') {
          if (c.category) return false;
        } else if (typeFilter === 'reserve' || typeFilter === 'recurring' || typeFilter === 'open') {
          if (c.category !== typeFilter) return false;
        } else if (c.kind !== typeFilter) return false;
      }
      if (q) {
        const hay = [c.title, c.event_location, c.organizer, c.newsletter_title].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [cards, query, newsletterFilter, typeFilter, topicOnly, showExcluded]);

  const dupCount = useMemo(() => new Set(visible.filter((c) => duplicates.has(c.id)).map((c) => c.id)).size, [visible, duplicates]);

  /** keep を残し drop を消す（keep の空欄は drop の値で埋める） */
  const merge = async (keep: AdminEventCard, drop: AdminEventCard) => {
    const ok = await appConfirm({
      title: '予定の統合',
      message: `残す: 「${keep.title}」（${keep.newsletter_title ?? '回覧板なし'}）\n削除:「${drop.title}」（${drop.newsletter_title ?? '回覧板なし'}）\n残す側の空欄（時間・場所・主催・記事リンク・紹介文など）は、削除する側の値で埋めます。`,
      confirmLabel: '1件にまとめる',
      danger: true,
    });
    if (!ok) return;
    setMerging(true);
    try {
      const updates = buildMergeUpdates(keep, drop);
      if (updates) await updateEventCard(keep.id, updates);
      await deleteEventCard(drop.id);
      // カレンダーに載せていた場合は、そちらからも消す（残す側は次の「カレンダーに反映」で更新される）
      await removeCalendarEventByCard(drop.id).catch((e) => console.warn('カレンダーからの削除に失敗:', e));
      said('merge', '✓ 1件にまとめました');
      setComparing(null);
      await load();
    } catch (e) {
      console.error('重複の統合エラー:', e);
      showError('まとめられませんでした。時間をおいてもう一度お試しください。');
    } finally {
      setMerging(false);
    }
  };

  const hasUnknown = visible.some((c) => unknownVenue(c.event_location) || unknownOrganizer(c.organizer));
  const hasUnpublished = visible.some((c) => !!c.newsletter_status && !!STATUS_BADGE[c.newsletter_status]);
  /** マスタに無い場所・主催の印（色だけに頼らず文字でも示す。7-6） */
  const unregistered = <span className="ml-1 rounded-md bg-yellow-100 px-1 text-yellow-900">マスタ未登録</span>;

  return (
    <div>
      <PageTitle
        sub={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>{visible.length}件</span>
            {dupCount > 0 && <span className="font-bold text-amber-800">⚠ 重複の疑い {dupCount}件</span>}
            <Said text={saidOf('merge')} />
          </span>
        }
        actions={
          <>
            <Button variant="text" icon={<RefreshCw size={16} aria-hidden />} onClick={load} busy={loading}>
              再読み込み
            </Button>
            <Said text={saidOf('ai')} />
            <Button variant="secondary" icon={<Sparkles size={16} aria-hidden />} onClick={runAiCheck} busy={checking} busyLabel="点検中…">
              AIで点検
            </Button>
            <Button variant="primary" icon={<CalendarCheck size={16} aria-hidden />} onClick={() => setSyncing(true)}>
              カレンダーに反映
            </Button>
          </>
        }
      >
        予定
      </PageTitle>

      {/* 絞り込み */}
      <div className="mb-4 flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
        <div className="relative w-full md:w-64">
          <Search size={16} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="予定の検索"
            placeholder="タイトル・場所・主催で検索"
            className={`${inputClass} pl-8`}
          />
        </div>
        <select aria-label="期間" value={includePast ? 'all' : 'future'} onChange={(e) => setIncludePast(e.target.value === 'all')} className={`${selectClass} md:w-auto`}>
          <option value="future">今日以降</option>
          <option value="all">過去も表示</option>
        </select>
        <select aria-label="回覧板" value={newsletterFilter} onChange={(e) => setNewsletterFilter(e.target.value)} className={`${selectClass} md:w-auto md:max-w-xs`}>
          <option value="all">回覧板: すべて</option>
          {newsletterOptions.map(([id, n]) => (
            <option key={id} value={id}>
              {n.title}
              {n.status && STATUS_BADGE[n.status] ? `（${STATUS_BADGE[n.status].label}）` : ''}
            </option>
          ))}
        </select>
        <select aria-label="種別・性質" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as TypeFilter)} className={`${selectClass} md:w-auto`}>
          {TYPE_FILTERS.map((t) => (
            <option key={t.key} value={t.key}>
              {t.label}
            </option>
          ))}
        </select>
        <label className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-base text-slate-800">
          <input type="checkbox" className="h-5 w-5" checked={topicOnly} onChange={(e) => setTopicOnly(e.target.checked)} /> 一押し候補だけ
        </label>
        <label className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-base text-slate-800">
          <input type="checkbox" className="h-5 w-5" checked={showExcluded} onChange={(e) => setShowExcluded(e.target.checked)} /> 配信除外も表示
        </label>
      </div>

      {/* 印の意味。ツールチップだけでは気づけないので、一覧の上に 1 文で出す */}
      {(hasUnknown || hasUnpublished) && (
        <div className="mb-4 space-y-1 text-sm text-slate-600">
          {hasUnknown && <p>「マスタ未登録」の場所・主催は、施設名の抜けや表記を確かめて、よく使うものはマスタに登録してください。</p>}
          {hasUnpublished && <p>「下書き」「旧版」の回覧板の予定は、カレンダーと週次配信に出ません。</p>}
        </div>
      )}

      <div className="rounded-lg border border-slate-200 bg-white">
        {loading && cards.length === 0 ? (
          <div className="p-8">
            <DelayedSpinner />
          </div>
        ) : visible.length === 0 ? (
          <p className="p-8 text-center text-base text-slate-600">当てはまる予定はありません。絞り込みの条件を変えてください。</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {visible.map((c) => {
              const badge = c.newsletter_status ? STATUS_BADGE[c.newsletter_status] : undefined;
              const issues = issuesOf(c);
              const ib = issueBadge(issues);
              const high = issues.some((i) => i.severity === 'high');
              const dups = (duplicates.get(c.id) ?? [])
                .map((h) => ({ card: byId.get(h.id), reason: h.reason }))
                .filter((x): x is { card: AdminEventCard; reason: DuplicateReason } => !!x.card);
              return (
                <li key={c.id} className={c.digest_exclude ? 'bg-slate-50' : ''}>
                  <button
                    type="button"
                    onClick={() => setEditingId(c.id)}
                    className="flex w-full flex-col gap-1 px-4 py-2 text-left transition hover:bg-primary-50 md:flex-row md:items-start md:gap-4"
                  >
                    {/* 日付・時刻（携帯では題名の上） */}
                    <span className="flex flex-wrap items-baseline gap-x-2 md:w-48 md:shrink-0">
                      <span className={`text-base ${c.event_date ? 'text-slate-900' : 'text-slate-600'}`}>{mdw(c.event_date)}</span>
                      {c.event_time && <span className="text-sm text-slate-600">{c.event_time}</span>}
                    </span>
                    {/* 題名と補足 */}
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-base text-slate-900">{c.title}</span>
                      <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
                        {c.weekly_topic && <span>⭐ 一押し候補{c.topic_reason ? `（${c.topic_reason}）` : ''}</span>}
                        {c.category && <span>{CATEGORY_META[c.category].label}</span>}
                        {c.kind && <span>{KIND_META[c.kind].label}</span>}
                        {c.apply_deadline && <span>締切 {mdw(c.apply_deadline)}</span>}
                        <span className="break-words">{c.newsletter_title ?? '回覧板なし'}</span>
                        {c.source_pdf_url && <span>由来PDFあり</span>}
                        {c.digest_exclude && <span>週次配信に載せない</span>}
                      </span>
                      {(c.event_location || c.organizer || c.linked_article) && (
                        <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
                          {c.event_location && (
                            <span className="break-words">
                              場所: {c.event_location}
                              {unknownVenue(c.event_location) && unregistered}
                            </span>
                          )}
                          {c.organizer && (
                            <span className="break-words">
                              主催: {c.organizer}
                              {unknownOrganizer(c.organizer) && unregistered}
                            </span>
                          )}
                          {c.linked_article && (
                            <span className="break-words text-primary-700">
                              記事: {c.linked_article.title}
                              {c.linked_article_newsletter_title && c.linked_article.newsletter_id !== c.newsletter_id && `（${c.linked_article_newsletter_title}）`}
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                    {/* 札は状態だけ、2 枚まで（携帯では下に） */}
                    {(ib || badge) && (
                      <span className="flex flex-wrap gap-2 md:shrink-0">
                        {ib && <Badge tone={high ? 'red' : 'yellow'}>{ib.label}</Badge>}
                        {badge && <Badge tone="grey">{badge.label}</Badge>}
                      </span>
                    )}
                  </button>
                  {issues.map((iss, n) => (
                    <div
                      key={`iss-${n}`}
                      className={`flex items-start gap-2 px-4 py-1 text-sm md:pl-56 ${iss.severity === 'high' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}
                    >
                      <AlertTriangle size={16} className="mt-1 shrink-0" aria-hidden />
                      <span className="min-w-0 break-words">
                        {iss.from === 'ai' && <span className="font-bold">AIの指摘: </span>}
                        {iss.reason}
                      </span>
                    </div>
                  ))}
                  {dups.map(({ card: d, reason }) => (
                    <div key={d.id} className="flex flex-wrap items-center gap-x-2 bg-amber-50 px-4 text-sm text-amber-900 md:pl-56">
                      <AlertTriangle size={16} className="shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1 break-words">
                        {reason === 'title' ? '同じ日に似た予定' : '同じ時刻・同じ主催の予定'}: {d.title}（{d.newsletter_title ?? '回覧板なし'}）
                      </span>
                      <Button variant="text" onClick={() => setComparing([c, d])}>
                        見比べる
                      </Button>
                    </div>
                  ))}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {editingId && <EventCardEditDialog cardId={editingId} onClose={() => setEditingId(null)} onChanged={load} />}

      {syncing && (
        <CalendarSyncDialog
          cards={cards}
          issuesOf={(cardId) => {
            const c = byId.get(cardId);
            return c ? issuesOf(c) : [];
          }}
          onClose={() => setSyncing(false)}
        />
      )}

      {comparing && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onMouseDown={(e) => e.target === e.currentTarget && !merging && setComparing(null)}>
          <div className="bg-white rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 md:px-6">
              <h2 className="text-xl font-bold text-slate-800">重複の確認</h2>
              <button
                type="button"
                onClick={() => setComparing(null)}
                disabled={merging}
                aria-label="閉じる"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100"
              >
                <X size={20} aria-hidden />
              </button>
            </div>
            <CompareTable pair={comparing} merging={merging} onKeep={(keep, drop) => merge(keep, drop)} />
            <div className="space-y-2 px-4 pb-4 text-sm text-slate-600 md:px-6 md:pb-6">
              <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-4 w-4 rounded-md bg-amber-50 border border-amber-300" />
                  中身が食い違う
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-4 w-4 rounded-md bg-rose-50 border border-rose-300" />
                  こちらに無い
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-4 w-4 rounded-md bg-emerald-50 border border-emerald-300" />
                  こちらにだけある
                </span>
              </p>
              <p>残す側の空欄は削除する側の値で埋め、残す側に値があるものは変えません。</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * 見比べている2件のうち、あとの号に載っていた方（0 or 1）を返す。判断できなければ -1。
 *
 * 同じ催しが続けて告知されることがあり、あとの号の方が新しい案内であることが多い。
 * ただし読み落としで中身が欠けている場合もあるので、印を出すだけで自動では選ばない。
 * 号の発行日が分からないときは、カードが作られた順で代用する。
 */
function newerSide(pair: [AdminEventCard, AdminEventCard]): number {
  const key = (c: AdminEventCard) => c.newsletter_issue_date ?? c.created_at ?? '';
  const a = key(pair[0]);
  const b = key(pair[1]);
  if (!a || !b || a === b) return -1;
  return a > b ? 0 : 1;
}

/**
 * 見比べ用に、1件分を「項目名 → 中身」の並びにする。
 * 2件を突き合わせて違いを見つけるため、文字列で取り出す。
 */
function compareRowsOf(c: AdminEventCard): Array<[string, string | null]> {
  return [
    ['回覧板', `${c.newsletter_title ?? '回覧板なし'}${c.newsletter_status && STATUS_BADGE[c.newsletter_status] ? `（${STATUS_BADGE[c.newsletter_status].label}）` : ''}`],
    ['タイトル', c.title],
    ['日付', `${mdw(c.event_date)} ${c.event_time ?? ''}`.trim()],
    ['場所', c.event_location],
    ['主催', c.organizer],
    ['種別', c.category ? CATEGORY_META[c.category].label : null],
    ['性質', c.kind ? KIND_META[c.kind].label : null],
    ['締切', c.apply_deadline ? mdw(c.apply_deadline) : null],
    ['対象・費用', [c.target_audience, c.fee].filter(Boolean).join(' / ') || null],
    ['⭐', c.weekly_topic ? `一押し候補${c.topic_reason ? `（${c.topic_reason}）` : ''}` : null],
    ['紹介文', c.description],
    ['記事', c.linked_article ? `${c.linked_article.title}${c.linked_article_newsletter_title ? `（${c.linked_article_newsletter_title}）` : ''}` : null],
    ['由来PDF', c.source_pdf_url ? c.source_pdf_label ?? 'あり' : null],
    ['配信除外', c.digest_exclude ? '🚫 載せない' : null],
  ];
}

/**
 * 見比べの表（項目ごとに左右を1行に並べる）
 *
 * 以前は左右を別々の箱にしていたため、片方に見出しが付いたり紹介文の行数が違うと
 * 項目の高さがずれて見比べにくかった。項目を1行にまとめて必ず揃うようにする。
 *
 * 片方にしか無い値、両方にあるが食い違う値には色を付ける。
 * 同じ催しが2つの号に載っていると読み取りのぶれで中身が食い違うことがあり、
 * どちらを残すかで住民に伝わる情報が変わるため（例: 片方だけ「要予約・締切あり」）。
 */
const CompareTable: React.FC<{
  pair: [AdminEventCard, AdminEventCard];
  merging: boolean;
  onKeep: (keep: AdminEventCard, drop: AdminEventCard) => void;
}> = ({ pair, merging, onKeep }) => {
  const left = compareRowsOf(pair[0]);
  const rightMap = new Map(compareRowsOf(pair[1]));
  const newer = newerSide(pair);

  /** 片側のセル。相手と見比べて色を変える */
  const cell = (v: string | null, o: string | null, comparable: boolean) => {
    const differs = comparable && (v ?? '') !== (o ?? '');
    const conflict = differs && !!v && !!o;
    const onlyHere = differs && !!v && !o;
    const missing = differs && !v && !!o;
    return (
      <div
        className={`px-2 py-1 rounded-md break-words min-w-0 ${
          conflict ? 'bg-amber-50 text-amber-900 font-bold'
            : onlyHere ? 'bg-emerald-50 text-emerald-800 font-bold'
            : missing ? 'bg-rose-50 text-rose-800'
            : v ? 'text-slate-800' : 'text-slate-500'
        }`}
      >
        {v || (missing ? '— こちらには無い' : '—')}
      </div>
    );
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6">
      {/* 見出し行（どちらが新しい号か） */}
      <div className="grid grid-cols-[5.5rem_1fr_1fr] gap-x-2 text-sm mb-1">
        <div />
        {[0, 1].map((i) => (
          <div key={i} className={`px-2 py-1 rounded-md font-bold break-words min-w-0 ${newer === i ? 'bg-primary-50 text-primary-800' : 'text-slate-700'}`}>
            {pair[i].newsletter_title ?? '回覧板なし'}
            {newer === i && <span className="ml-1 font-normal">（あとの回覧板）</span>}
          </div>
        ))}
      </div>

      {/* 項目ごとに左右を1行で */}
      <div className="grid grid-cols-[5.5rem_1fr_1fr] gap-x-2 gap-y-1 text-sm items-start">
        {left.map(([k, v]) => {
          if (k === '回覧板') return null; // 見出し行に出したので省く
          const o = rightMap.get(k) ?? null;
          // 由来PDFは必ず違うので、違いの印は付けない
          const comparable = k !== '由来PDF';
          const differs = comparable && (v ?? '') !== (o ?? '');
          return (
            <React.Fragment key={k}>
              <div className={`px-1 py-1 text-right ${differs ? 'text-slate-800 font-bold' : 'text-slate-600'}`}>{k}</div>
              {cell(v, o, comparable)}
              {cell(o, v, comparable)}
            </React.Fragment>
          );
        })}
      </div>

      {/* どちらを残すか */}
      <div className="grid grid-cols-[5.5rem_1fr_1fr] gap-x-2 mt-4">
        <div />
        {[0, 1].map((i) => (
          // 2 つは同じ重さの選択なので、どちらも副ボタン（4-2）
          <Button key={i} variant="secondary" onClick={() => onKeep(pair[i], pair[1 - i])} busy={merging}>
            {i === 0 ? '左を残す' : '右を残す'}
          </Button>
        ))}
      </div>
    </div>
  );
};
