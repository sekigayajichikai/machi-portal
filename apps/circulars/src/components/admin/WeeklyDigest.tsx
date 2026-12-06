/**
 * 週次配信（今週のお知らせ）の下書きを自動で組み立てる画面
 *
 * 公開中の予定カード（event_cards）と公開中のレポート記事から、
 * 公式LINEで毎週流すカード（テキスト＋⭐一押し＋カルーセル）を、AIを使わず決まったルールで組み立て、この画面から送る。
 * （コピペ用の配信文・1040×1040 の配信画像は使わなくなったので 2026-10-05 に削除）
 *
 * 構成と件数上限（情報量が増えすぎないように固定）:
 *   ⭐ 今週の一押し … 最大5件（⭐配信候補のうち直近のもの、または人が選ぶ。紹介文と、チラシPDF／記事への直リンクを添える。どちらも無ければリンク無し）
 *   人が決めたこと（一押しの選択・外した予定・リンク先・手で直した吹き出し）は配信日ごとの下書き（weekly_digest_drafts）に自動保存する
 *   📰 新しいレポート … 最大2件（直近14日に公開されたレポート）
 *   📅 今週の予定 … 最大6件（配信日から7日間に開催。要予約のものも含む）
 *   ※「📝申込受付中／⏰締切間近」の欄は 2026-11-23 に廃止（要予約の催しも、開催の週に「今週の予定」へ載る）
 *
 * 申込締切を早めに知らせたい催しは、一押しに選ぶ（今週が締切なら赤い帯が出る。開催が先でも選べる）。
 *
 * 仕様: docs/週次配信.md
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  getPublishedEventCards,
  getNewsletters,
  getArticlesByNewsletterId,
  updateEventCard,
  sendLineMessages,
  uploadWeeklyImage,
  recordWeeklyDigestSend,
  getWeeklyDigestSends,
  createWeeklyDigestSchedule,
  getWeeklyDigestSchedules,
  cancelWeeklyDigestSchedule,
  getLineQuota,
  type LineQuota,
  getArticleById,
  convertPdfUrlToBase64,
  generateEventDescriptionWithGemini,
  locateEventOnPageWithGemini,
  hasGeminiEventAccess,
  listWeeklyDigestDrafts,
  saveWeeklyDigestDraft,
  deleteWeeklyDigestDraft,
  listLineTestRecipients,
  addLineTestRecipient,
  deleteLineTestRecipient,
  isLineRecipientId,
  lineRecipientKind,
  LINE_RECIPIENT_KIND_LABEL,
  listLineGroups,
  type LineGroup,
  type LineTestRecipient,
  type WeeklyDigestDraft,
  type PublicEventCard,
  type Article,
  type LineMessage,
  type LineSendMode,
  type WeeklyDigestSend,
  type WeeklyDigestSchedule,
} from '@cc-saas/shared';
import { Copy, Check, RefreshCw, Loader2, Send, MessageCircle, ShieldCheck, Users, Sparkles, Trash2, Pencil, Clock, ChevronUp, ChevronDown } from 'lucide-react';
import { showError, showToast, appConfirm } from '@/components/ui/feedback';

import {
  LIMITS,
  siteUrl,
  ymd,
  md,
  toDate,
  WEEK,
  topicLink,
  topicImageSource,
  topicImageKind,
  availableImageKinds,
  IMAGE_KINDS,
  IMAGE_KIND_LABEL,
  buildDigest,
  topicChoices,
  topicDeadline,
  digestWeek,
  digestHeading,
  addDays,
  availableLinkKinds,
  LINK_KIND_LABEL,
  LINK_KINDS,
  MAX_TOPICS,
  type LinkKind,
  type ImageKind,
} from './weeklyDigestCore';
import { buildWeeklyMessages, markAsTestMessages, TEST_PREFIX } from './weeklyFlex';
import { FlexPreview } from './FlexPreview';
import { TestRecipientsButton } from './TestRecipients';
import { CropEditor } from './CropEditor';
import { EventCardEditDialog } from './EventCardEditDialog';
import { type HeroCrop, type CropAspect, normalizeCrop, resolveCrop, drawCropped, loadImageCanvas, renderPdfPageForCard, pdfPageCount, heroPageOf, withPage, cropFromBox, canvasToJpegBase64 } from './heroCrop';
import { PdfPagePicker } from './PdfPagePicker';

const REPORT_NEWSLETTER_TITLE = '関ヶ谷レポート';
// ---------------------------------------------------------------------------
// 画面
// ---------------------------------------------------------------------------

/** Date → datetime-local の値（"2026-10-12T07:00"。端末の時刻で） */
const toLocalInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
/** "10/12(月) 07:00" */
/** 配信履歴の題名: 送ったテキストの1行目（見出し「【関ヶ谷自治会 今週のお知らせ】11/9(月)〜11/15(日)」）。＜テスト配信＞は外す */
const sentTitle = (text: string | null | undefined): string => {
  const first = (text ?? '').split('\n').find((l) => l.trim()) ?? '';
  const t = first.replace(TEST_PREFIX, '').trim();
  return t || '（題名なし）';
};
const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  return `${md(ymd(d))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
/** 上部の「配信予定」の表に出す週数（今週＋この数） */
const WEEKS_AHEAD = 5;
const SCHEDULE_STATUS_LABEL: Record<WeeklyDigestSchedule['status'], { label: string; cls: string }> = {
  scheduled: { label: '予約中', cls: 'bg-amber-100 text-amber-800' },
  sending: { label: '送信中', cls: 'bg-blue-100 text-blue-700' },
  sent: { label: '送信済み', cls: 'bg-emerald-50 text-emerald-700' },
  failed: { label: '失敗', cls: 'bg-red-100 text-red-700' },
  canceled: { label: '取り消し済み', cls: 'bg-slate-100 text-slate-600' },
};

export const WeeklyDigest: React.FC = () => {
  /**
   * 配信の曜日（0=日〜6=土）。選ぶと配信日がその曜日の直近（今日を含む）になり、配信予定の表もその曜日で並ぶ。
   * ブラウザごとに覚える（localStorage。未設定なら今日の曜日のまま＝従来どおり）
   */
  const [weekday, setWeekday] = useState<number | null>(() => {
    try {
      const v = localStorage.getItem('weekly-digest-weekday');
      return v === null ? null : Number(v);
    } catch {
      return null;
    }
  });
  /** 今日以降でいちばん近い、その曜日の日付（今日がその曜日なら今日） */
  const upcoming = (wd: number) => {
    const today = new Date();
    return addDays(ymd(today), (wd - today.getDay() + 7) % 7);
  };
  const [baseDate, setBaseDate] = useState<string>(() => (weekday === null ? ymd(new Date()) : upcoming(weekday)));
  const changeWeekday = (wd: number) => {
    setWeekday(wd);
    try {
      localStorage.setItem('weekly-digest-weekday', String(wd));
    } catch {
      /* 保存できなくても画面は動く */
    }
    setBaseDate(upcoming(wd));
  };
  const [cards, setCards] = useState<PublicEventCard[]>([]);
  const [reports, setReports] = useState<Article[]>([]);
  const [loading, setLoading] = useState(true);
  /** 一押しごとのチラシ（PDF 1ページ目を描いた canvas。予定ID → canvas。null は無し／失敗） */
  const [flyers, setFlyers] = useState<Record<string, HTMLCanvasElement | null>>({});
  const [flyerStates, setFlyerStates] = useState<Record<string, 'loading' | 'error' | 'idle'>>({});
  /** ⭐一押しの紹介文の下書き（予定ID → 文）。この画面でその場で編集・保存する */
  const [descDrafts, setDescDrafts] = useState<Record<string, string>>({});
  const [savingDesc, setSavingDesc] = useState<string | null>(null);
  /** AI（Gemini）で紹介文を作っている最中の予定ID */
  const [generatingDesc, setGeneratingDesc] = useState<string | null>(null);
  /** 一押しごとのリンク先の指定（予定ID → pdf / article。無ければ自動） */
  const [linkKinds, setLinkKinds] = useState<Record<string, LinkKind>>({});
  /** 吹き出しを手で直したか（立っていると自動生成で上書きしない。下書きにも残す） */
  /**
   * 下書き（配信日1つにつき1つ。2026-10-26 に「配信日ごとに複数」をやめた）:
   * 全配信日の一覧（上部の「配信予定」の表に使う）、いま開いている下書きの id、保存状態、最後に保存した時刻
   */
  const [drafts, setDrafts] = useState<WeeklyDigestDraft[]>([]);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [draftState, setDraftState] = useState<'loading' | 'idle' | 'saving' | 'saved' | 'error'>('loading');
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  /** 開いている下書きの版番号（保存のたびに増える。履歴・予約に「どの版を送ったか」として残す。2026-11-08） */
  const [draftRevision, setDraftRevision] = useState<number | null>(null);
  /** 最後に読み込んだ／保存した下書きのスナップショット（同じ内容なら保存しない） */
  const lastDraftRef = useRef<string>('');
  /** 自動保存のタイマーから見るための現在値（state だと古い値を掴むため） */
  const draftIdRef = useRef<string | null>(null);
  /** 一押しごとの画像の切り出し（予定ID → {x,y,scale}）。初期値は予定カードの hero_crop（無ければ旧 hero_crop_y） */
  const [crops, setCrops] = useState<Record<string, HeroCrop>>({});
  /** 一押しごとの、カード画像に使う PDF のページ（予定ID → 1 始まり）。無ければ保存値（hero_crop.page）。2026-12-06 */
  const [pages, setPages] = useState<Record<string, number>>({});
  const topicPage = (t: PublicEventCard) => pages[t.id] ?? heroPageOf(t.hero_crop);
  /**
   * 一押しごとの画像の元（予定ID → pdf / photo / newsletter_pdf。null は自動）。初期値は予定カードの hero_source。
   * 「詳しく見る」のリンク先とは別。「切り抜きを保存」で切り出しと一緒に予定カードへ保存する
   */
  const [imageKinds, setImageKinds] = useState<Record<string, ImageKind | null>>({});
  const [savingCrop, setSavingCrop] = useState<string | null>(null);
  /** AI で紙面の中の記事の場所を探している予定ID */
  const [locating, setLocating] = useState<string | null>(null);
  /**
   * AI（Gemini・無料枠）に紙面の画像と題名を渡し、その記事の範囲を探して切り抜きの初期位置にする。
   * 結果は提案なので保存はしない（人がプレビューで直してから「切り抜きを保存」）
   */
  const locateOnPage = async (topic: PublicEventCard) => {
    const flyer = flyers[topic.id];
    if (!flyer) return;
    setLocating(topic.id);
    try {
      const box = await locateEventOnPageWithGemini({
        imageBase64: canvasToJpegBase64(flyer),
        title: topic.title,
        eventDate: topic.event_date,
        location: topic.event_location,
        organizer: topic.organizer,
      });
      if (!box) {
        showError('この紙面の中に、この予定の記事を見つけられませんでした。手で位置を合わせてください。');
        return;
      }
      setCrops((prev) => ({ ...prev, [topic.id]: cropFromBox(flyer.width, flyer.height, box) }));
      showToast('記事の場所に合わせました。プレビューで確かめて、必要なら直してから「切り抜きを保存」を押してください');
    } catch (e) {
      console.error('記事の場所の探索エラー:', e);
      const msg = e instanceof Error ? e.message : String(e);
      showError(/429|RESOURCE_EXHAUSTED|quota/i.test(msg) ? 'AIの無料枠の回数制限にかかりました。1分ほど待ってからもう一度押してください。' : `探せませんでした。${msg}`);
    } finally {
      setLocating(null);
    }
  };
  /** 編集ダイアログで開いている予定（予定タブ・号の画面と同じダイアログ） */
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  /** LINE 送信（Flex）: テキスト吹き出しの文、送信中のモード、直近の結果、履歴 */
  const [sending, setSending] = useState<LineSendMode | null>(null);
  /** 「この人に送る」の送り先ユーザーID（Uで始まる33文字）。ブラウザごとに覚える */
  /**
   * 「この人に送る」の送り先（2026-11-08、B案）。名前＋LINEのユーザーID を DB（line_test_recipients）に共有で登録し、
   * プルダウンで選ぶ。どの端末からでも同じ一覧が出る。最後に選んだ人はこのブラウザに覚える
   */
  const [recipients, setRecipients] = useState<LineTestRecipient[]>([]);
  const [recipientId, setRecipientId] = useState<string>(() => {
    try {
      return localStorage.getItem('weekly-digest-test-recipient') ?? '';
    } catch {
      return '';
    }
  });
  const changeRecipient = (id: string) => {
    setRecipientId(id);
    try {
      localStorage.setItem('weekly-digest-test-recipient', id);
    } catch {
      /* 保存できなくても画面は動く */
    }
  };
  const recipient = recipients.find((r) => r.id === recipientId) ?? null;
  const testUserId = recipient?.line_user_id ?? '';
  const testUserIdValid = isLineRecipientId(testUserId);
  const loadRecipients = () => listLineTestRecipients().then(setRecipients);
  /** Bot が参加中のグループ（line-webhook が控えたもの）。登録欄で名前と ID をそのまま使える */
  const [lineGroups, setLineGroups] = useState<LineGroup[]>([]);
  const loadLineGroups = () => listLineGroups().then(setLineGroups);
  /** 表示名: 名前（グループなら「（グループ）」を添える） */
  const recipientLabel = (r: LineTestRecipient) => {
    const k = lineRecipientKind(r.line_user_id);
    const suffix = k && k !== 'user' ? `（${LINE_RECIPIENT_KIND_LABEL[k]}）` : '';
    return `${r.name}${suffix}`;
  };
  /** 登録欄（名前・ID）と処理中の印 */
  const [newRecipientName, setNewRecipientName] = useState('');
  const [newRecipientId, setNewRecipientId] = useState('');
  const [recipientBusy, setRecipientBusy] = useState(false);
  const addRecipient = async (name = newRecipientName, id = newRecipientId) => {
    setRecipientBusy(true);
    try {
      const row = await addLineTestRecipient(name, id);
      setNewRecipientName('');
      setNewRecipientId('');
      await loadRecipients();
      changeRecipient(row.id); // 登録した人をそのまま送り先に
      showToast(`「${row.name}」を登録しました`);
    } catch (e) {
      showError(e instanceof Error ? e.message : '登録できませんでした。');
    } finally {
      setRecipientBusy(false);
    }
  };
  const removeRecipient = async (r: LineTestRecipient) => {
    const ok = await appConfirm({ title: `「${r.name}」を送り先から消しますか？`, message: 'LINE の友だち登録には影響しません。また登録すれば戻せます。', confirmLabel: '消す', danger: true });
    if (!ok) return;
    setRecipientBusy(true);
    try {
      await deleteLineTestRecipient(r.id);
      if (recipientId === r.id) changeRecipient('');
      await loadRecipients();
    } catch (e) {
      console.error(e);
      showError('消せませんでした。');
    } finally {
      setRecipientBusy(false);
    }
  };
  const [sendNote, setSendNote] = useState<string | null>(null);
  const [history, setHistory] = useState<WeeklyDigestSend[]>([]);
  /** 予約配信: 一覧、日時の入力欄（datetime-local の値）、予約中かどうか */
  const [schedules, setSchedules] = useState<WeeklyDigestSchedule[]>([]);
  const [scheduleAt, setScheduleAt] = useState('');
  const [scheduling, setScheduling] = useState(false);
  /** 今月の LINE 通数（取れなければ null で表示しない） */
  const [quota, setQuota] = useState<LineQuota | null>(null);

  /**
   * 予定とレポートを読み込む。silent のときは「読み込み中」を出さずに裏で差し替える
   * （他の画面で由来PDFや記事リンクを付けて戻ってきたとき用。2026-10-27）
   */
  const load = async (opts: { silent?: boolean } = {}) => {
    if (!opts.silent) setLoading(true);
    try {
      // 公開前（下書き）の号の予定も候補に入れる（2026-10-27）。画面では「◯月号・未公開」の印を付ける
      const [c, ns] = await Promise.all([getPublishedEventCards(undefined, { includeDraftNewsletters: true }), getNewsletters('published')]);
      setCards(c);
      const frame = ns.find((n) => n.title === REPORT_NEWSLETTER_TITLE);
      if (frame) {
        const arts = await getArticlesByNewsletterId(frame.id);
        setReports(
          arts
            .filter((a) => a.visibility === 'public' || a.visibility === 'members-only')
            .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))
        );
      } else {
        setReports([]);
      }
    } catch (e) {
      console.error('週次配信の読み込みエラー:', e);
      showError('予定データを読み込めませんでした。');
    } finally {
      if (!opts.silent) setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // 他のタブ・画面（予定タブ、号の画面）で予定を直して戻ってきたら、裏で静かに読み直す
    const onFocus = () => {
      if (document.visibilityState === 'visible') load({ silent: true });
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * この週だけ外す予定（チェックを外したもの）。保存しないので来週また拾われる。
   * ずっと外すものは「今後も載せない」で予定カードの digest_exclude を立てる。
   */
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  /**
   * ⭐一押しの指定。undefined = 自動（⭐候補の直近1件）、[] = 今週は一押しなし、配列 = 選んだ予定（順番どおり・最大 MAX_TOPICS）。
   * 配信日を変えたら自動に戻す
   */
  const [topicIds, setTopicIds] = useState<string[] | undefined>(undefined);
  /**
   * 内容の期間の手調整（2026-11-08 ユーザー指示）。null = 自動（配信日から。日曜配信なら翌月〜日）。
   * 「今週の予定」の範囲と、見出し・カードの日付に効く。念のための調整用で、下書きに残る
   */
  const [period, setPeriod] = useState<{ from: string; to: string } | null>(null);
  const autoWeek = useMemo(() => digestWeek(baseDate), [baseDate]);
  const week = period ?? autoWeek;

  /** 下書きとして保存する項目をひとまとめに（比較用のスナップショットにも使う） */
  const draftBody = useMemo(
    () => ({
      topic_ids: topicIds ?? null,
      excluded_ids: Array.from(excluded).sort(),
      link_kinds: linkKinds as Record<string, string>,
      greeting: null, // 旧: 手で直した吹き出し①の文。2026-11-08 にテキスト吹き出しをやめたので常に null（列は残す）
      period_from: period?.from ?? null,
      period_to: period?.to ?? null,
    }),
    [topicIds, excluded, linkKinds, period]
  );
  const DEFAULT_DRAFT_KEY = JSON.stringify({ topic_ids: null, excluded_ids: [], link_kinds: {}, greeting: null, period_from: null, period_to: null });

  /**
   * 下書きの保存状態の表示（上部の「下書き」の行と、吹き出し①の入力欄の2か所に出す）。
   * 吹き出し①は自動保存で保存ボタンが無いため、入力欄のそばにも「保存済み」が見えないと保存されたか分からない
   */
  const draftStatus = (
    <>
      {draftState === 'loading' && (<><Loader2 size={11} className="animate-spin" /> 下書きを確認中…</>)}
      {draftState === 'saving' && (<><Loader2 size={11} className="animate-spin" /> 下書きに保存中…</>)}
      {draftState === 'saved' && (<><Check size={11} className="text-emerald-600" /> 下書き{draftRevision ? <span className="font-bold text-slate-700"> #{draftRevision}</span> : ''} に保存済み{draftSavedAt ? `（${new Date(draftSavedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}）` : ''}</>)}
      {draftState === 'idle' && '新しい下書き。変更すると自動で保存されます'}
      {draftState === 'error' && <span className="text-red-600">保存できませんでした（設定が足りないかもしれません。管理者に連絡してください）</span>}
    </>
  );

  /** 画面を「自動＝既定」に戻し、開いている下書きを無しにする（配信日はそのまま） */
  const resetToDefaults = () => {
    setTopicIds(undefined);
    setExcluded(new Set());
    setLinkKinds({});
    setPeriod(null);
    lastDraftRef.current = DEFAULT_DRAFT_KEY;
    draftIdRef.current = null;
    setDraftId(null);
    setDraftSavedAt(null);
    setDraftRevision(null);
  };

  /** 下書きの内容を画面に反映し、それを「開いている下書き」にする */
  const applyDraft = (d: WeeklyDigestDraft) => {
    const topic = Array.isArray(d.topic_ids) ? (d.topic_ids as string[]) : undefined;
    const ex = Array.isArray(d.excluded_ids) ? (d.excluded_ids as string[]) : [];
    const lk = (d.link_kinds && typeof d.link_kinds === 'object' ? d.link_kinds : {}) as Record<string, LinkKind>;
    const isYmd = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const pf = isYmd(d.period_from) ? d.period_from : null;
    const pt = isYmd(d.period_to) ? d.period_to : null;
    const pr = pf && pt ? { from: pf, to: pt < pf ? pf : pt } : null;
    setTopicIds(topic);
    setExcluded(new Set(ex));
    setLinkKinds(lk);
    setPeriod(pr);
    lastDraftRef.current = JSON.stringify({
      topic_ids: topic ?? null,
      excluded_ids: [...ex].sort(),
      link_kinds: lk,
      greeting: null, // 旧い下書きに文が残っていても使わない（テキスト吹き出しは廃止）
      period_from: pr?.from ?? null,
      period_to: pr?.to ?? null,
    });
    draftIdRef.current = d.id;
    setDraftId(d.id);
    setDraftSavedAt(d.updated_at ?? null);
    setDraftRevision(typeof d.revision === 'number' && d.revision > 0 ? d.revision : null);
    setDraftState('saved');
  };

  /** 下書きの一覧を読み直す（返り値は最新の一覧） */
  const refreshDrafts = async () => {
    const list = await listWeeklyDigestDrafts();
    setDrafts(list);
    return list;
  };

  // 配信日が変わったら、その日の下書きを開く（無ければ自動＝既定）。古いデータで同じ日に複数あれば、いちばん新しいもの
  useEffect(() => {
    let cancelled = false;
    setDraftState('loading');
    resetToDefaults();
    refreshDrafts()
      .then((list) => {
        if (cancelled) return;
        const latest = list.find((d) => d.base_date === baseDate);
        if (latest) applyDraft(latest);
        else setDraftState('idle');
      })
      .catch(() => {
        if (!cancelled) setDraftState('idle');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseDate]);

  // 下書きの項目が変わったら 1.5 秒後に自動保存（読み込み中・内容が同じ・既定のまま下書きが無いときは保存しない）
  useEffect(() => {
    if (draftState === 'loading') return;
    const key = JSON.stringify(draftBody);
    if (key === lastDraftRef.current) return;
    if (key === DEFAULT_DRAFT_KEY && !draftIdRef.current) return;
    const timer = setTimeout(async () => {
      setDraftState('saving');
      try {
        // 配信日1つにつき1つなので名前は付けない（表示は配信日で見分ける）
        const row = await saveWeeklyDigestDraft({ id: draftIdRef.current ?? undefined, base_date: baseDate, name: null, ...draftBody });
        lastDraftRef.current = key;
        draftIdRef.current = row.id;
        setDraftId(row.id);
        setDraftSavedAt(row.updated_at ?? new Date().toISOString());
        setDraftRevision(typeof row.revision === 'number' && row.revision > 0 ? row.revision : null);
        setDraftState('saved');
        refreshDrafts().catch(() => {});
      } catch (e) {
        console.warn('下書きの自動保存に失敗:', e);
        setDraftState('error');
      }
    }, 1500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftBody, draftState === 'loading']);

  /** 開いている下書きを削除して自動（既定）に戻す */
  const discardDraft = async () => {
    const ok = await appConfirm({
      title: `${md(baseDate)} 配信の下書きを捨てますか？`,
      message: '一押しの選択・この週だけ外した予定・リンク先・手で直した文が消え、自動で組み立てた状態に戻ります。紹介文と画像の切り抜き（予定に保存したもの）は残ります。',
      confirmLabel: '下書きを捨てる',
    });
    if (!ok) return;
    try {
      if (draftIdRef.current) await deleteWeeklyDigestDraft(draftIdRef.current);
      resetToDefaults();
      setDraftState('idle');
      refreshDrafts().catch(() => {});
      showToast('下書きを捨てました');
    } catch (e) {
      console.error(e);
      showError('下書きを捨てられませんでした。');
    }
  };
  const choices = useMemo(() => topicChoices(cards, baseDate, period), [cards, baseDate, period]);

  /** 拾われた予定の全体（チェック一覧用。digest_exclude のものは最初から入らない） */
  const fullDigest = useMemo(() => buildDigest(cards, reports, baseDate, { topicIds, week: period }), [cards, reports, baseDate, topicIds, period]);
  /** 実際に配信する内容（チェックを外した予定を除いたもの） */
  const digest = useMemo(
    () => buildDigest(cards.filter((c) => !excluded.has(c.id)), reports, baseDate, { topicIds, week: period }),
    [cards, reports, baseDate, excluded, topicIds, period]
  );
  /** いま一押しになっている予定のID（自動のときも含む） */
  const currentTopicIds = fullDigest.topics.map((t) => t.id);
  /**
   * 一押しのチェックを切り替える（自動状態からの操作は、いまの自動の1件を起点にする）。
   * 起点は保存値ではなく「いま実際に一押しになっているもの」。下書きに残った選べない予定のID
   * （「今後も載せない」にした・消した・過ぎた予定）で上限に達したことになり、チェックできなくなるのを防ぐ
   */
  const toggleTopic = (id: string) => {
    const base = currentTopicIds;
    if (!base.includes(id) && base.length >= MAX_TOPICS) return;
    changeTopics(base.includes(id) ? base.filter((x) => x !== id) : [...base, id]);
  };
  /** 一押しの順番を1つ上／下へ（1番目と2番目の入れ替え。2026-10-27。以前はチェックし直すしかなかった） */
  const moveTopic = (id: string, dir: -1 | 1) => {
    const base = [...currentTopicIds];
    const i = base.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= base.length) return;
    [base[i], base[j]] = [base[j], base[i]];
    changeTopics(base);
  };
  /** 一押しの選択を変える（2026-11-08 までは手で直した吹き出し①の文の作り直しを確認していたが、テキスト吹き出し自体をやめた） */
  const changeTopics = (next: string[] | undefined) => setTopicIds(next);
  /** 内容の期間を変える（null = 自動に戻す） */
  const changePeriod = (next: { from: string; to: string } | null) => setPeriod(next ?? null);

  /** チェック一覧の行（一押し・今週の予定の順） */
  const digestItems = useMemo(() => {
    const rows: Array<{ card: PublicEventCard; section: string }> = [];
    // 一押しは「今週の予定」にも重ねて載るが、チェック一覧では1行にまとめる（外すと両方から消える）
    const seen = new Set<string>();
    const push = (card: PublicEventCard, section: string) => {
      if (seen.has(card.id)) return;
      seen.add(card.id);
      rows.push({ card, section });
    };
    for (const c of fullDigest.topics) push(c, '⭐ 一押し');
    for (const c of fullDigest.events) push(c, '📅 今週の予定');
    return rows;
  }, [fullDigest]);

  const toggleExcluded = (id: string) =>
    setExcluded((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  /** 予定カードに「週次配信に載せない」を立てる（以後の週次配信に出なくなる。カレンダーには載る） */
  const excludeForever = async (card: PublicEventCard) => {
    const ok = await appConfirm({
      title: `「${card.title}」を今後も週次配信に載せませんか？`,
      message: '予定に「週次配信に載せない」が付き、以後の今週のお知らせに出なくなります。カレンダーには載ります。戻すときは「予定」タブでこの予定を開き、チェックを外してください。',
      confirmLabel: '今後も載せない',
    });
    if (!ok) return;
    try {
      const saved = await updateEventCard(card.id, { digest_exclude: true });
      if (!('digest_exclude' in saved)) {
        console.error('DBに digest_exclude 列がありません（sql/migrations/2026-09-21-event-cards-digest-exclude.sql）');
        showError('設定できませんでした。設定が足りません。管理者に連絡してください。');
        return;
      }
      setCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, digest_exclude: true } : c)));
      showToast(`「${card.title}」を今後の週次配信から外しました`);
    } catch (e) {
      console.error(e);
      showError('設定できませんでした。');
    }
  };

  const topicKey = digest.topics.map((t) => t.id).join(',');

  // 一押しが変わったら、紹介文の下書きと切り出し位置を予定カードの値で初期化する（未設定のものだけ）
  // 何も足すものが無いときは同じオブジェクトを返す（新しいオブジェクトを返すと、切り抜き画像を作り直してプレビューがチカチカする。2026-10-27）
  useEffect(() => {
    setDescDrafts((prev) => {
      const missing = digest.topics.filter((t) => !(t.id in prev));
      if (missing.length === 0) return prev;
      const n = { ...prev };
      for (const t of missing) n[t.id] = t.description ?? '';
      return n;
    });
    setCrops((prev) => {
      const missing = digest.topics.filter((t) => !(t.id in prev));
      if (missing.length === 0) return prev;
      const n = { ...prev };
      for (const t of missing) n[t.id] = normalizeCrop(t.hero_crop, t.hero_crop_y);
      return n;
    });
    setImageKinds((prev) => {
      const missing = digest.topics.filter((t) => !(t.id in prev));
      if (missing.length === 0) return prev;
      const n = { ...prev };
      for (const t of missing) n[t.id] = t.hero_source ?? null;
      return n;
    });
    // cards: 編集ダイアログで保存したあと（下書きを消して読み直したとき）も、新しい値で埋め直す
  }, [topicKey, cards]);

  /** 一押しの紹介文を予定カードに保存し、カードに反映する */
  const saveDescription = async (topic: PublicEventCard) => {
    const description = (descDrafts[topic.id] ?? '').trim() || null;
    setSavingDesc(topic.id);
    try {
      const saved = await updateEventCard(topic.id, { description });
      // DBに description 列が無い（マイグレーション未適用）と黙って落ちるので、返ってきた行で確認する
      if (description && !('description' in saved)) {
        console.error('DBに紹介文の列がありません（sql/migrations/2026-09-21-event-cards-description.sql）');
        showError('紹介文は保存されませんでした。設定が足りません。管理者に連絡してください。');
        return;
      }
      setCards((prev) => prev.map((c) => (c.id === topic.id ? { ...c, description } : c)));
      showToast('紹介文を保存しました');
    } catch (e) {
      console.error('紹介文の保存エラー:', e);
      showError('紹介文を保存できませんでした。');
    } finally {
      setSavingDesc(null);
    }
  };

  /**
   * 一押しの紹介文を AI（Gemini・無料枠）で作って下書き欄に入れる。保存はしない（人が読んで直してから「紹介文を保存」）。
   * 手がかりは チラシPDF（あれば添付）＞ リンク記事の本文。号PDFの代用は使わない（号全体を読ませると的外れになる）
   */
  const generateDescription = async (topic: PublicEventCard) => {
    setGeneratingDesc(topic.id);
    try {
      let articleText: string | null = null;
      if (topic.linked_article_id) {
        try {
          const a = await getArticleById(topic.linked_article_id);
          articleText = a?.content || a?.summary || null;
        } catch (e) {
          console.warn('記事本文の取得に失敗（紹介文はタイトル等から作る）:', e);
        }
      }
      let pdfBase64: string | null = null;
      if (topic.source_pdf_url) {
        try {
          pdfBase64 = await convertPdfUrlToBase64(topic.source_pdf_url);
        } catch (e) {
          console.warn('チラシPDFの取得に失敗（紹介文は記事・タイトルから作る）:', e);
        }
      }
      const description = await generateEventDescriptionWithGemini({
        title: topic.title,
        eventDate: topic.event_date ?? '',
        eventTime: topic.event_time,
        location: topic.event_location,
        organizer: topic.organizer,
        targetAudience: topic.target_audience,
        fee: topic.fee,
        articleText,
        pdfBase64,
      });
      setDescDrafts((prev) => ({ ...prev, [topic.id]: description }));
      showToast('紹介文を作りました。読んで直してから「紹介文を保存」を押してください');
    } catch (e) {
      console.error('紹介文の生成エラー:', e);
      const msg = e instanceof Error ? e.message : String(e);
      showError(/429|RESOURCE_EXHAUSTED|quota/i.test(msg) ? 'AIの無料枠の回数制限にかかりました。1分ほど待ってからもう一度押してください。' : `紹介文を作れませんでした。${msg}`);
    } finally {
      setGeneratingDesc(null);
    }
  };

  /** 画像の切り出し（位置と拡大）と画像の元を予定カードに保存する（次回以降も同じ） */
  const saveCrop = async (topic: PublicEventCard) => {
    // 枠の形が未指定なら、いま表示している既定（元画像の向きで決めたもの）を確定して保存する
    const flyer = flyers[topic.id];
    const base = flyer ? resolveCrop(normalizeCrop(crops[topic.id])) : normalizeCrop(crops[topic.id]);
    // ページは PDF のときだけ意味がある（記事の写真なら 1 ＝入れない）
    const crop = withPage(base, topicImageSource(topic, imageKinds[topic.id])?.kind === 'pdf' ? topicPage(topic) : 1);
    const heroSource = imageKinds[topic.id] ?? null;
    setSavingCrop(topic.id);
    try {
      const saved = await updateEventCard(topic.id, { hero_crop: crop, hero_crop_y: crop.y, hero_source: heroSource });
      if (!('hero_crop' in saved)) {
        console.error('DBに hero_crop 列がありません（sql/migrations/2026-09-22-event-cards-hero-crop-json.sql）');
        showError('切り抜きは保存されませんでした。設定が足りません。管理者に連絡してください。');
        return;
      }
      if (!('hero_source' in saved)) {
        // 列が無いときは updateEventCard が黙って外す。切り抜きだけは保存されている
        console.error('DBに hero_source 列がありません（sql/migrations/2026-10-26-event-cards-hero-source.sql）');
        showError('切り抜きは保存しましたが、画像の元の選択は保存されませんでした。設定が足りません。管理者に連絡してください。');
        setCards((prev) => prev.map((c) => (c.id === topic.id ? { ...c, hero_crop: crop, hero_crop_y: crop.y } : c)));
        return;
      }
      setCards((prev) => prev.map((c) => (c.id === topic.id ? { ...c, hero_crop: crop, hero_crop_y: crop.y, hero_source: heroSource } : c)));
      showToast('切り抜きを保存しました');
    } catch (e) {
      console.error(e);
      showError('切り抜きの位置を保存できませんでした。');
    } finally {
      setSavingCrop(null);
    }
  };

  /** 読み込み失敗の理由（予定ID → メッセージ）。「もう一度読み込む」で消す */
  const [flyerErrors, setFlyerErrors] = useState<Record<string, string>>({});
  const [flyerReload, setFlyerReload] = useState(0);
  /** 失敗した予定の画像をもう一度読み込む */
  const retryFlyer = (id: string) => {
    setFlyers((prev) => {
      const n = { ...prev };
      delete n[id];
      return n;
    });
    setFlyerErrors((prev) => {
      const n = { ...prev };
      delete n[id];
      return n;
    });
    setFlyerReload((x) => x + 1);
  };
  /**
   * 画像の元を切り替える。切り出し位置は元の画像に合わせたものなので既定（中央・等倍・形は自動）に戻し、画像を読み直す。
   * 「切り抜きを保存」を押すまで予定カードには保存されない
   */
  const changeImageKind = (topic: PublicEventCard, kind: ImageKind) => {
    if (topicImageKind(topic, imageKinds[topic.id]) === kind) return;
    setImageKinds((prev) => ({ ...prev, [topic.id]: kind }));
    setCrops((prev) => ({ ...prev, [topic.id]: normalizeCrop(undefined) }));
    setPages((prev) => ({ ...prev, [topic.id]: 1 }));
    retryFlyer(topic.id);
  };
  /** PDF のページを切り替える。切り抜きは前のページに合わせたものなので既定に戻し、画像を読み直す（保存は「切り抜きを保存」） */
  const changePage = (topic: PublicEventCard, page: number) => {
    if (topicPage(topic) === page) return;
    setPages((prev) => ({ ...prev, [topic.id]: page }));
    setCrops((prev) => ({ ...prev, [topic.id]: normalizeCrop(undefined) }));
    retryFlyer(topic.id);
  };

  // 一押しごとのカード画像の元（チラシPDFの1ページ目、または記事の写真）を canvas に。まだ読んでいない予定だけ。
  // 途中でキャンセルすると「読み込み中」のまま止まることがあるので、結果は常に保存する（表示中でない予定に入っても害はない）
  useEffect(() => {
    for (const t of digest.topics) {
      if (t.id in flyers) continue;
      const src = topicImageSource(t, imageKinds[t.id]);
      if (!src) {
        setFlyers((prev) => ({ ...prev, [t.id]: null }));
        continue;
      }
      setFlyerStates((prev) => ({ ...prev, [t.id]: 'loading' }));
      (src.kind === 'pdf' ? renderPdfPageForCard(src.url, topicPage(t)) : loadImageCanvas(src.url))
        .then((c) => {
          setFlyers((prev) => ({ ...prev, [t.id]: c }));
          setFlyerStates((prev) => ({ ...prev, [t.id]: 'idle' }));
        })
        .catch((e) => {
          console.error('カード画像の読み込みエラー:', e);
          setFlyers((prev) => ({ ...prev, [t.id]: null }));
          setFlyerStates((prev) => ({ ...prev, [t.id]: 'error' }));
          setFlyerErrors((prev) => ({ ...prev, [t.id]: e?.message ? String(e.message) : String(e) }));
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topicKey, flyerReload]);

  // ---- LINE 送信（Flex） ----


  // 上部の「配信予定」の表で今後5週分を見るので、件数は多めに読む
  const loadHistory = () => getWeeklyDigestSends(30).then(setHistory);
  const loadSchedules = () => getWeeklyDigestSchedules(40).then(setSchedules);
  const loadQuota = () => getLineQuota().then(setQuota);
  useEffect(() => {
    loadHistory();
    loadSchedules();
    loadQuota();
    loadRecipients();
    loadLineGroups();
    // 予約が送られると状態が変わるので、開いている間は1分ごとに読み直す
    const timer = setInterval(() => {
      loadSchedules();
      loadHistory();
      loadQuota();
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  // 予約日時の初期値: 配信日の朝7時（もう過ぎていれば、いまから1時間後の5分刻み）
  useEffect(() => {
    const morning = new Date(`${baseDate}T07:00`);
    const soon = new Date(Math.ceil((Date.now() + 60 * 60_000) / (5 * 60_000)) * 5 * 60_000);
    setScheduleAt(toLocalInput(morning.getTime() > Date.now() + 5 * 60_000 ? morning : soon));
  }, [baseDate]);

  /**
   * カード用のチラシ画像: チラシから正方形を切り出したもの（予定ID → canvas）。
   * 縦長のチラシをそのまま載せるとカードが高くなりすぎるため。切り出し位置（0=上端〜1=下端）は人が決められる。
   * チラシ全体は「詳しく見る」（PDF）で開ける。
   */
  /**
   * 切り抜き画像とそのデータURLの控え（予定ID → 元画像・切り抜きの値・結果）。
   * 元画像と切り抜きの値が同じなら作り直さず同じものを返す。作り直すとプレビューの <img> の src が変わって
   * 画像が一瞬消える（保存や読み直しのたびにチカチカしていた。2026-10-27）
   */
  const flyerRenderCache = useRef(new Map<string, { flyer: HTMLCanvasElement; cropKey: string; canvas: HTMLCanvasElement; src: string }>());
  const flyerCards = useMemo(() => {
    const out: Record<string, HTMLCanvasElement | null> = {};
    const cache = flyerRenderCache.current;
    const live = new Set<string>();
    for (const t of digest.topics) {
      const flyer = flyers[t.id];
      if (!flyer) {
        out[t.id] = null;
        continue;
      }
      live.add(t.id);
      const crop = resolveCrop(normalizeCrop(crops[t.id]));
      const cropKey = JSON.stringify(crop);
      const hit = cache.get(t.id);
      if (hit && hit.flyer === flyer && hit.cropKey === cropKey) {
        out[t.id] = hit.canvas;
        continue;
      }
      const canvas = drawCropped(flyer, crop, Math.min(flyer.width, 1040));
      cache.set(t.id, { flyer, cropKey, canvas, src: canvas.toDataURL('image/jpeg', 0.8) });
      out[t.id] = canvas;
    }
    for (const id of Array.from(cache.keys())) if (!live.has(id)) cache.delete(id);
    return out;
  }, [digest.topics, flyers, crops]);
  /** 一押しごとの画像枠の形（Flex の aspectRatio とプレビューに使う） */
  const flyerAspects = useMemo(() => {
    const out: Record<string, CropAspect> = {};
    for (const t of digest.topics) {
      const flyer = flyers[t.id];
      if (flyer) out[t.id] = resolveCrop(normalizeCrop(crops[t.id])).aspect;
    }
    return out;
  }, [digest.topics, flyers, crops]);
  /** プレビュー用の data URL（予定ID → dataURL） */
  const flyerSrcs = useMemo(() => {
    const out: Record<string, string | null> = {};
    for (const [id, c] of Object.entries(flyerCards)) {
      const hit = flyerRenderCache.current.get(id);
      out[id] = c ? (hit && hit.canvas === c ? hit.src : c.toDataURL('image/jpeg', 0.8)) : null;
    }
    return out;
  }, [flyerCards]);

  /**
   * 送るメッセージを組み立てる。Flex の画像は https が必要なので、
   * 一押しごとのチラシ画像を Storage（newsletter-images/weekly/）に置いてから使う。
   */
  /** 送るメッセージを作る（チラシ画像を Storage に置く）。prefix は画像のファイル名（予約は予約ごとに別名にして、後の作り直しで上書きされないように） */
  const buildMessages = async (prefix = 'flyer'): Promise<LineMessage[]> => {
    const flyerImageUrls: Record<string, string | null> = {};
    for (let i = 0; i < digest.topics.length; i++) {
      const t = digest.topics[i];
      const card = flyerCards[t.id];
      flyerImageUrls[t.id] = null;
      if (!card) continue;
      const blob = await new Promise<Blob | null>((resolve) => card.toBlob(resolve, 'image/jpeg', 0.85));
      if (blob) flyerImageUrls[t.id] = await uploadWeeklyImage(blob, baseDate, `${prefix}-${i + 1}`);
    }
    return buildWeeklyMessages(digest, { flyerImageUrls, flyerAspects, linkKinds });
  };

  /** validate: 形式チェックのみ / test: 自分にだけ / user: 入れたIDの1人にだけ / admins: 管理者 / broadcast: 全員 */
  const send = async (mode: LineSendMode) => {
    if (mode === 'user' && !testUserIdValid) {
      showError('送り先を選んでください（まだ無ければ、下の「送る相手の登録」で名前と LINE のユーザーID を登録）');
      return;
    }
    if (mode === 'broadcast' && localLinkError()) return;
    if (mode === 'broadcast') {
      const ok = await appConfirm({
        title: '友だち全員に配信しますか？',
        message: `${md(digest.from)}〜${md(digest.to)} の「今週のお知らせ」を公式LINEの友だち全員に送ります。取り消しはできません。先に「テスト送信」で見た目を確認してください。${pendingThisWeek ? `\n\n⚠ この配信日は ${fmtDateTime(pendingThisWeek.send_at)} に予約があります。いま送るなら、予約は取り消してください（二重配信になります）。` : ''}`,
        confirmLabel: '全員に配信する',
      });
      if (!ok) return;
    }
    setSending(mode);
    setSendNote(null);
    try {
      // 全員配信以外は「＜テスト配信＞」の印を付ける（形式チェックも同じ内容で通す）
      const isTest = mode !== 'broadcast';
      const messages = isTest ? markAsTestMessages(await buildMessages()) : await buildMessages();
      const result = await sendLineMessages(mode, messages, mode === 'user' ? { to: testUserId.trim() } : undefined);
      const label =
        mode === 'validate' ? '形式チェックOK。LINE に送れる内容です'
        : mode === 'test' ? 'テスト送信しました（開発者用）。届いたLINEで見た目を確認してください'
        : mode === 'user' ? '入れたIDの人に送りました（＜テスト配信＞付き）'
        : mode === 'admins' ? `管理者${result.recipients ? `${result.recipients}人` : ''}に送りました。各自のLINEで見た目を確認してもらってください`
        : '友だち全員に配信しました';
      setSendNote(`✅ ${label}（${new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}）`);
      showToast(label);
      if (mode !== 'validate') {
        // text は履歴の題名用（見出し「【関ヶ谷自治会 今週のお知らせ】11/9(月)〜11/15(日)」）。テキスト吹き出しは送らない
        await recordWeeklyDigestSend({ base_date: baseDate, mode, text: digestHeading(digest), messages, line_status: result.status, draft_id: draftId, draft_revision: draftRevision });
        loadHistory();
        loadQuota();
      }
    } catch (e: any) {
      console.error('LINE 送信エラー:', e);
      setSendNote(`❌ ${e?.message ?? '送信に失敗しました'}`);
      showError(e?.message ?? '送信に失敗しました');
    } finally {
      setSending(null);
    }
  };

  /**
   * カードのリンク（記事・レポート・「ほかの予定も見る」）は siteUrl() で作る。VITE_PUBLIC_SITE_URL が無いと開いている画面の
   * アドレスになり、ローカルから送ると http://localhost:5175/... が全員に届いてしまう（2026-10-05 に実際に起きた）。
   * 全員配信と予約の前に止める。止めたら true
   */
  const localLinkError = () => {
    const base = siteUrl();
    if (!/^https?:\/\/(localhost|127\.|192\.168\.|\[::1\])/.test(base)) return false;
    console.error(`リンク先が ${base} のため全員には送らない。.env.local に VITE_PUBLIC_SITE_URL=https://sekigayajichikai.vercel.app を入れて起動し直すこと`);
    showError('この画面からは全員に送れません（リンク先が本番のサイトになっていません）。本番の管理画面から送ってください。');
    return true;
  };

  /** 予約後に画面の内容が変わったかを見分ける値（チラシ画像そのものは比べず、画像の元と切り出し位置で代用） */
  const contentKey = useMemo(
    () =>
      JSON.stringify({
        m: buildWeeklyMessages(digest, { flyerImageUrls: {}, flyerAspects, linkKinds }),
        crops: digest.topics.map((t) => crops[t.id] ?? null),
        images: digest.topics.map((t) => topicImageKind(t, imageKinds[t.id])),
      }),
    [digest, flyerAspects, linkKinds, crops, imageKinds]
  );

  /** いまの内容で予約する（形式チェックを通してから保存。画像も予約した時点のもので固定） */
  const schedule = async () => {
    if (localLinkError()) return;
    const at = new Date(scheduleAt);
    if (!scheduleAt || Number.isNaN(at.getTime())) return showError('送る日時を入れてください');
    if (at.getTime() < Date.now() + 60_000) return showError('送る日時は、いまより後にしてください');
    const ok = await appConfirm({
      title: 'この内容で予約しますか？',
      message: `${fmtDateTime(at.toISOString())} ごろ（最大5分遅れ）に、${md(digest.from)}〜${md(digest.to)} の「今週のお知らせ」を友だち全員に送ります。\n予約した時点の内容で送ります。あとで画面を直したときは、予約を取り消して予約し直してください。${pendingThisWeek ? '\n\n⚠ この配信日にはすでに予約があります。二重配信にならないよう、古い予約は取り消してください。' : ''}`,
      confirmLabel: '予約する',
    });
    if (!ok) return;
    setScheduling(true);
    setSendNote(null);
    try {
      const id = crypto.randomUUID();
      const messages = await buildMessages(`sched-${id.slice(0, 8)}`);
      // 送る時になって形式エラーで落ちないよう、予約の前に LINE 側でチェックする
      await sendLineMessages('validate', messages);
      await createWeeklyDigestSchedule({ id, base_date: baseDate, send_at: at.toISOString(), messages, text: digestHeading(digest), content_key: contentKey, draft_id: draftId, draft_revision: draftRevision });
      const label = `${fmtDateTime(at.toISOString())} に予約しました`;
      setSendNote(`⏰ ${label}`);
      showToast(label);
      loadSchedules();
    } catch (e: any) {
      console.error('予約エラー:', e);
      setSendNote(`❌ ${e?.message ?? '予約できませんでした'}`);
      showError(e?.message ?? '予約できませんでした');
    } finally {
      setScheduling(false);
    }
  };

  const cancelSchedule = async (s: WeeklyDigestSchedule) => {
    const ok = await appConfirm({ title: '予約を取り消しますか？', message: `${fmtDateTime(s.send_at)} の予約を取り消します。`, confirmLabel: '取り消す' });
    if (!ok) return;
    try {
      const done = await cancelWeeklyDigestSchedule(s.id);
      // 「⏰ … に予約しました」の表示が取り消し後も残っていたので、取り消せたら消す（2026-11-08）
      if (done) setSendNote(null);
      showToast(done ? '予約を取り消しました' : 'すでに送信が始まっていたため、取り消せませんでした');
    } catch (e: any) {
      showError(e?.message ?? '取り消せませんでした');
    }
    loadSchedules();
  };

  /** Flex JSON をコピー（LINE Developers の Flex Message Simulator に貼って確認する用） */
  const copyFlexJson = async () => {
    try {
      const messages = buildWeeklyMessages(digest, { flyerImageUrls: {}, flyerAspects, linkKinds });
      const flex = messages.filter((m) => m.type === 'flex');
      // Flex Message Simulator は1メッセージずつ貼るので、複数あれば配列で（一押し → カルーセル の順）
      await navigator.clipboard.writeText(JSON.stringify(flex.length === 1 ? flex[0] : flex, null, 2));
      showToast('Flex JSON をコピーしました（一押しとカルーセルの2つ。チラシ画像は送信時に付きます）');
    } catch {
      showError('コピーできませんでした');
    }
  };
  const alreadySentThisWeek = history.find((h) => h.mode === 'broadcast' && h.base_date === baseDate);
  /** この配信日の、まだ送っていない予約 */
  const pendingThisWeek = schedules.find((s) => s.status === 'scheduled' && s.base_date === baseDate);
  /** この配信日の予約（取り消し済みは除く。「LINE に送る」の予約欄に出す） */
  const schedulesThisWeek = schedules.filter((s) => s.status !== 'canceled' && s.base_date === baseDate);

  /**
   * 上部の「配信予定」の表の行。配信日の曜日で、今週（今日以前のいちばん近いその曜日）から WEEKS_AHEAD 週先まで。
   * 範囲内にある曜日違いの下書き・予約・配信と、いま開いている配信日も行にする（見落とさないように）。
   * 1か月分をまとめて予約するとき、「どの週が未作成・未予約か」を一目で分かるようにするため（2026-10-26）。
   */
  const weekRows = useMemo(() => {
    const today = ymd(new Date());
    const diff = (toDate(today).getDay() - toDate(baseDate).getDay() + 7) % 7;
    const start = addDays(today, -diff);
    const end = addDays(start, WEEKS_AHEAD * 7);
    const dates = new Set<string>();
    for (let i = 0; i <= WEEKS_AHEAD; i++) dates.add(addDays(start, i * 7));
    for (const d of drafts) if (d.base_date >= start && d.base_date <= end) dates.add(d.base_date);
    for (const sc of schedules) if (sc.status !== 'canceled' && sc.base_date >= start && sc.base_date <= end) dates.add(sc.base_date);
    for (const h of history) if (h.mode === 'broadcast' && h.base_date >= start && h.base_date <= end) dates.add(h.base_date);
    dates.add(baseDate);
    return Array.from(dates)
      .sort()
      .map((date) => ({
        date,
        // 古いデータで同じ配信日に複数あれば、いちばん新しいもの（一覧は更新の新しい順）
        draft: drafts.find((d) => d.base_date === date) ?? null,
        // 予約は新しい順なので、先頭が最新（取り消し済みは除く）
        schedule: schedules.find((sc) => sc.status !== 'canceled' && sc.base_date === date) ?? null,
        sent: history.find((h) => h.mode === 'broadcast' && h.base_date === date) ?? null,
        past: date < today,
      }));
  }, [baseDate, drafts, schedules, history]);

  const counts = {
    topic: digest.topics.length,
    reports: digest.reports.length,
    events: digest.events.length,
  };
  const total = counts.topic + counts.reports + counts.events;

  return (
    <div className="space-y-4">
      {editingCardId && (
        <EventCardEditDialog
          cardId={editingCardId}
          onClose={() => setEditingCardId(null)}
          onChanged={() => {
            // 紹介文・切り出しの下書きはカードの新しい値で作り直す（古い下書きが残らないように）
            // 由来PDF・記事を変えたかもしれないので、カード画像も読み直す
            const id = editingCardId;
            setDescDrafts(({ [id]: _d, ...rest }) => rest);
            setCrops(({ [id]: _c, ...rest }) => rest);
            setImageKinds((prev) => {
              const n = { ...prev };
              delete n[id];
              return n;
            });
            load().then(() => retryFlyer(id));
          }}
        />
      )}
      <div className="bg-white p-6 rounded-2xl shadow border border-slate-200">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <Send size={20} className="text-emerald-600" />
            週次配信（今週のお知らせ）
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            公開中の予定とレポートから、公式LINEで流すカードを自動で組み立てます。下の「LINE に送る」からテスト送信で確かめてから配信してください。
          </p>
        </div>
        {/* 配信の曜日・配信日（題名の右に置いていたが、画面幅によって説明文の下に回り込んで見つけにくかったので独立した行に。2026-10-27） */}
        <div className="mt-3 flex items-center gap-x-3 gap-y-2 flex-wrap px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl">
          <label className="text-base font-bold text-slate-800 flex items-center gap-2">
            配信の曜日
            <select
              value={weekday ?? toDate(baseDate).getDay()}
              onChange={(e) => changeWeekday(Number(e.target.value))}
              className="text-base font-bold border-2 border-slate-400 rounded-lg px-2 py-1.5 bg-white"
              title="毎週この曜日に配信する。選ぶと配信日が直近のその曜日になり、下の配信予定の表もこの曜日で並びます（次回も覚えます）"
            >
              {WEEK.map((w, i) => (
                <option key={i} value={i}>
                  {w}曜
                </option>
              ))}
            </select>
          </label>
          <label className="text-base font-bold text-slate-800 flex items-center gap-2">
            配信日
            <input
              type="date"
              value={baseDate}
              onChange={(e) => setBaseDate(e.target.value)}
              className="text-base border-2 border-slate-400 rounded-lg px-2 py-1.5 bg-white"
              title="曜日と違う日に送るときはここで日付を選ぶ"
            />
          </label>
          {/* 内容の期間（2026-11-08）。ふだんは自動（日曜配信なら翌月〜日）。念のため手で動かせる。下書きに残る */}
          <label className="text-base font-bold text-slate-800 flex items-center gap-2 flex-wrap">
            内容の期間
            <input
              type="date"
              value={week.from}
              onChange={(e) => e.target.value && changePeriod({ from: e.target.value, to: week.to < e.target.value ? e.target.value : week.to })}
              className={`text-base border-2 rounded-lg px-2 py-1.5 bg-white ${period ? 'border-amber-500' : 'border-slate-400'}`}
              title="「今週の予定」に載せる期間の初日。見出し・カードの日付もこれになる"
            />
            〜
            <input
              type="date"
              value={week.to}
              min={week.from}
              onChange={(e) => e.target.value && changePeriod({ from: week.from, to: e.target.value < week.from ? week.from : e.target.value })}
              className={`text-base border-2 rounded-lg px-2 py-1.5 bg-white ${period ? 'border-amber-500' : 'border-slate-400'}`}
              title="「今週の予定」に載せる期間の最終日"
            />
            {period ? (
              <button type="button" onClick={() => changePeriod(null)} className="text-sm font-normal text-amber-800 underline hover:text-amber-900" title="配信日から自動で決めた期間に戻す">
                手で調整中（自動 {md(autoWeek.from)}〜{md(autoWeek.to)} に戻す）
              </button>
            ) : (
              <span className="text-sm font-normal text-slate-500">配信日から自動{toDate(baseDate).getDay() === 0 ? '（日曜配信なので翌月曜〜日曜）' : '（配信日から7日間）'}</span>
            )}
          </label>
          <button
            onClick={() => load()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition ml-auto"
            title="予定データを読み直す"
          >
            <RefreshCw size={14} /> 読み直す
          </button>
        </div>
        {/* 配信予定の表（配信日1つにつき下書き1つ。下書きは一押しの選択・外した予定・リンク先・手で直した吹き出しを自動保存） */}
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-1.5">
            <p className="text-sm font-bold text-slate-600">
              配信予定（{WEEK[toDate(baseDate).getDay()]}曜配信・今週から{WEEKS_AHEAD}週先まで）
            </p>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
              <span className="flex items-center gap-1">{draftStatus}</span>
              {draftId && (
                <button onClick={discardDraft} className="flex items-center gap-1 hover:text-red-600" title="この配信日の下書きを消して、自動で組み立てた状態に戻す">
                  <Trash2 size={11} /> この配信日の下書きを捨てる
                </button>
              )}
            </span>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-1.5 text-left font-bold whitespace-nowrap">配信日</th>
                  <th className="px-3 py-1.5 text-left font-bold whitespace-nowrap">下書き</th>
                  <th className="px-3 py-1.5 text-left font-bold whitespace-nowrap">予約・配信</th>
                  <th className="px-3 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {weekRows.map((r) => {
                  const isOpen = r.date === baseDate;
                  const sc = r.schedule;
                  const changed = isOpen && sc?.status === 'scheduled' && sc.content_key !== contentKey;
                  const st = sc ? SCHEDULE_STATUS_LABEL[sc.status] : null;
                  return (
                    <tr key={r.date} className={`border-t border-slate-100 ${isOpen ? 'bg-emerald-50' : r.past ? 'text-slate-600' : ''}`}>
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        <span className="font-bold">{md(r.date)}</span>
                        {isOpen && <span className="ml-1.5 text-xs text-emerald-700">開いています</span>}
                      </td>
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        {r.draft ? (
                          <span className="text-slate-700">✓ 作成済み{r.draft.revision ? ` #${r.draft.revision}` : ''} <span className="text-slate-600">（更新 {fmtDateTime(r.draft.updated_at)}）</span></span>
                        ) : isOpen && draftId ? (
                          <span className="text-slate-700">✓ 作成済み</span>
                        ) : (
                          <span className="text-slate-600">未作成（自動のまま）</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5">
                        {r.sent ? (
                          <span className="font-bold text-emerald-700">✓ 送信済み {fmtDateTime(r.sent.sent_at)}</span>
                        ) : sc && st ? (
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className={`px-1.5 py-0.5 rounded font-bold ${st.cls}`}>{st.label}</span>
                            <span>{fmtDateTime(sc.status === 'sent' && sc.sent_at ? sc.sent_at : sc.send_at)}</span>
                            {sc.status === 'scheduled' && (
                              <button onClick={() => cancelSchedule(sc)} className="text-slate-600 hover:text-red-600 underline">
                                取り消す
                              </button>
                            )}
                            {changed && <span className="text-amber-700 font-bold">⚠ 予約後に内容が変わっています（送られるのは予約した時点の内容）</span>}
                            {sc.status === 'failed' && sc.error && <span className="text-red-600 break-all">理由: {sc.error}</span>}
                          </span>
                        ) : r.past ? (
                          <span className="text-slate-600">配信なし</span>
                        ) : (
                          <span className="font-bold text-amber-700">未予約</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right whitespace-nowrap">
                        {!isOpen && (
                          <button
                            onClick={() => setBaseDate(r.date)}
                            className="px-2.5 py-1 font-bold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                            title="この配信日を開く（下書きがあれば続きから）"
                          >
                            {r.draft ? '開く' : 'この週を作る'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            下書きは配信日ごとに1つ。配信日を開いて一押し・リンク先・吹き出しを直すと自動で保存されます。予約は下の「LINE に送る」から配信日ごとに行います。別の曜日に送るときは右上の「配信日」で日付を選んでください。
          </p>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 text-slate-600 text-sm py-10 justify-center">
            <Loader2 size={16} className="animate-spin" /> 予定を読み込み中…
          </div>
        ) : (
          <>
            {/* 内訳（何が何件入ったか） */}
            <div className="flex flex-wrap gap-2 mt-4 text-sm">
              {[
                ['⭐ 一押し', counts.topic, MAX_TOPICS],
                ['📰 レポート', counts.reports, LIMITS.reports],
                ['📅 予定', counts.events, LIMITS.events],
              ].map(([label, n, max]) => (
                <span
                  key={String(label)}
                  className={`px-2 py-1 rounded-full border ${Number(n) > 0 ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-slate-50 border-slate-200 text-slate-600'}`}
                >
                  {label} {n}
                  {max !== null ? `/${max}` : ''}件
                </span>
              ))}
              <span className="px-2 py-1 text-slate-600">合計 {total} 件</span>
            </div>
            {total === 0 && (
              <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-3">
                この配信日の範囲に予定がありません。予定が登録・公開されているか、配信日を確認してください。
              </p>
            )}

            {/* ⭐一押しを人が選ぶ（最大 MAX_TOPICS 件・チェックした順。▲▼で入れ替え）。外れた予定は今週の範囲内なら「今週の予定」に普通の行として載る */}
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="font-bold text-slate-700">⭐ 今週の一押し（最大{MAX_TOPICS}件・チェックした順）</span>
                <span className="text-slate-600">
                  {topicIds === undefined ? '自動: ⭐候補のうち直近の1件' : topicIds.length === 0 ? '今週は一押しなし（今週の予定のカードだけ）' : `${topicIds.length}件を選択中`}
                </span>
                {topicIds !== undefined && (
                  <button onClick={() => changeTopics(undefined)} className="text-slate-600 hover:text-slate-800 underline">
                    自動に戻す
                  </button>
                )}
                {topicIds === undefined && currentTopicIds.length > 0 && (
                  <button onClick={() => changeTopics([])} className="text-slate-600 hover:text-slate-800 underline">
                    今週は一押しなし
                  </button>
                )}
              </div>
              <div className="grid gap-x-4 gap-y-0.5 sm:grid-cols-2">
                {[
                  ...choices.starred.map((c) => ({ c, star: true })),
                  ...choices.dueThisWeek.map((c) => ({ c, star: false })),
                  ...choices.others.map((c) => ({ c, star: false })),
                ].map(({ c, star }) => {
                  // 今週が申込締切のものは印を付ける（開催が先でも、申込のリマインドとして一押しにできる）
                  const due = topicDeadline(c, week);
                  const on = currentTopicIds.includes(c.id);
                  const order = currentTopicIds.indexOf(c.id);
                  const disabled = !on && currentTopicIds.length >= MAX_TOPICS;
                  return (
                    <div key={c.id} className="flex items-center gap-1.5 min-w-0">
                    <label className={`flex items-center gap-1.5 cursor-pointer select-none min-w-0 ${disabled ? 'opacity-40' : ''} ${on ? 'text-slate-800 font-bold' : 'text-slate-600'}`}>
                      <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggleTopic(c.id)} />
                      {on && <span className="text-xs px-1 rounded bg-amber-500 text-white">{order + 1}</span>}
                      <span className="truncate">
                        {star ? '⭐ ' : ''}
                        {md(c.event_date!)} {c.title}
                        {c.newsletter_status === 'draft' && (
                          <span className="ml-1 text-xs px-1 rounded bg-slate-200 text-slate-700" title="この予定の号はまだ公開前です。配信はできますが、記事へのリンクは付かず、チラシPDFがあればそちらにつなぎます">
                            {c.newsletter_title ?? '号'}・未公開
                          </span>
                        )}
                        {due?.thisWeek && (
                          <span className="ml-1 text-xs px-1 rounded bg-red-100 text-red-700 font-bold">
                            ⏰今週締切 {md(due.deadline)}{due.guessed ? '頃' : ''}
                          </span>
                        )}
                      </span>
                    </label>
                    {/* 一押しが2件あるときの順番の入れ替え（1番目がカードの上になる） */}
                    {on && currentTopicIds.length > 1 && (
                      <span className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveTopic(c.id, -1)}
                          disabled={order === 0}
                          className="p-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-30"
                          title="1つ上へ（カードで先に出す）"
                        >
                          <ChevronUp size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveTopic(c.id, 1)}
                          disabled={order === currentTopicIds.length - 1}
                          className="p-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-30"
                          title="1つ下へ"
                        >
                          <ChevronDown size={14} />
                        </button>
                      </span>
                    )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 拾われた予定の一覧。チェックを外すとこの週のカードから消える。「今後も載せない」は予定カードに保存 */}
            {digestItems.length > 0 && (
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-sm font-bold text-slate-600 mb-1">
                  載せる予定（チェックを外すと今週の配信から外れます）
                  {excluded.size > 0 && <span className="ml-2 font-normal text-amber-700">{excluded.size}件を外しています</span>}
                </p>
                <ul className="space-y-0.5">
                  {digestItems.map(({ card, section }) => {
                    const on = !excluded.has(card.id);
                    return (
                      <li key={card.id} className="flex items-center gap-2 text-sm">
                        <label className={`flex items-center gap-1.5 cursor-pointer select-none flex-1 min-w-0 ${on ? 'text-slate-700' : 'text-slate-600 line-through'}`}>
                          <input type="checkbox" checked={on} onChange={() => toggleExcluded(card.id)} />
                          <span className="shrink-0 text-slate-600 w-24">{section}</span>
                          <span className="truncate">
                            {card.event_date ? md(card.event_date) : ''} {card.title}
                            {card.newsletter_status === 'draft' && (
                              <span className="ml-1 text-xs px-1 rounded bg-slate-200 text-slate-700" title="この予定の号はまだ公開前です。配信はできますが、記事へのリンクは付かず、チラシPDFがあればそちらにつなぎます">
                                {card.newsletter_title ?? '号'}・未公開
                              </span>
                            )}
                          </span>
                        </label>
                        <button
                          onClick={() => excludeForever(card)}
                          className="shrink-0 text-xs text-slate-600 hover:text-red-600"
                          title="予定に「週次配信に載せない」を付けて、今後の配信にも出さない（役員向け会議など）"
                        >
                          🚫 今後も載せない
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {/* ⭐一押しごとの設定: 紹介文（予定カードに保存）／リンク先／チラシの切り出し位置 */}
            {digest.topics.map((t, i) => {
              const draft = descDrafts[t.id] ?? '';
              const dirty = draft.trim() !== (t.description ?? '').trim();
              const kinds = availableLinkKinds(t);
              const currentKind = topicLink(t, linkKinds[t.id])?.kind ?? null;
              const flyer = flyers[t.id];
              const imgSrc = topicImageSource(t, imageKinds[t.id]);
              const imageKindOptions = availableImageKinds(t);
              const currentImageKind = topicImageKind(t, imageKinds[t.id]);
              // 元の選択が変わった（保存値と違う）か。自動（null）と「自動で選ばれる元を明示的に選んだ」は同じ扱い
              const imageKindDirty = topicImageKind(t) !== currentImageKind;
              const savedCrop = normalizeCrop(t.hero_crop, t.hero_crop_y);
              const curCrop = normalizeCrop(crops[t.id]);
              const page = imgSrc?.kind === 'pdf' ? topicPage(t) : 1;
              const pageDirty = imgSrc?.kind === 'pdf' && page !== heroPageOf(t.hero_crop);
              const cropDirty =
                imageKindDirty || pageDirty || curCrop.x !== savedCrop.x || curCrop.y !== savedCrop.y || curCrop.scale !== savedCrop.scale || (curCrop.aspect ?? null) !== (savedCrop.aspect ?? null);
              return (
                <div key={t.id} className={`mt-3 rounded-lg border px-3 py-2 ${t.description ? 'border-slate-200 bg-slate-50' : 'border-amber-200 bg-amber-50'}`}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-sm font-bold text-slate-600">
                      ⭐ 一押し{digest.topics.length > 1 ? `${i + 1}` : ''}「{t.title}」
                      {t.newsletter_title && (
                        <span className="ml-1 font-normal text-slate-600" title="この予定が登録されている号。同じ催しが別の号にもあるときの見分けに">
                          （{t.newsletter_title}{t.newsletter_status === 'draft' ? '・未公開' : ''}）
                        </span>
                      )}{' '}
                      の紹介文（1〜2文）
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => setEditingCardId(t.id)}
                        className="flex items-center gap-1 px-3 py-1 text-sm font-bold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition"
                        title="日時・場所・記事リンク・由来PDFなど、予定の全項目を編集します（予定タブと同じ画面）"
                      >
                        <Pencil size={12} /> この予定を編集
                      </button>
                      {hasGeminiEventAccess() && (
                        <button
                          onClick={() => generateDescription(t)}
                          disabled={generatingDesc !== null || savingDesc === t.id}
                          className="flex items-center gap-1 px-3 py-1 text-sm font-bold text-amber-800 bg-amber-100 border border-amber-300 rounded-lg hover:bg-amber-200 transition disabled:opacity-40"
                          title={`AIが${t.source_pdf_url ? 'チラシPDF' : t.linked_article_id ? 'リンク記事' : 'タイトルと情報'}から1〜2文の紹介文を作ります。読んで直してから保存してください`}
                        >
                          {generatingDesc === t.id ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                          {generatingDesc === t.id ? '作っています…' : 'AIで紹介文を作る'}
                        </button>
                      )}
                      <button
                        onClick={() => saveDescription(t)}
                        disabled={savingDesc === t.id || !dirty}
                        className="flex items-center gap-1 px-3 py-1 text-sm font-bold text-white bg-slate-700 rounded-lg hover:bg-slate-800 transition disabled:opacity-40"
                      >
                        {savingDesc === t.id ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                        {savingDesc === t.id ? '保存しています…' : '紹介文を保存'}
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={draft}
                    onChange={(e) => setDescDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))}
                    rows={2}
                    placeholder="例: 地元の作品展示と演奏会。お茶を飲みながら気軽に楽しめます。"
                    className="w-full text-sm border border-slate-300 rounded-lg px-2 py-1.5 resize-none leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  />
                  <p className="text-xs text-slate-600 mt-1">
                    {t.description
                      ? '保存すると予定にも残り、次回以降もこの紹介文が使われます。'
                      : 'まだ紹介文がありません。ここで入力（または「AIで紹介文を作る」）して保存すると、カードに載ります（予定にも保存されます）。'}{' '}
                    {hasGeminiEventAccess() && 'AIの文は必ず読んで直してから保存してください。'} {draft.length} 文字
                  </p>

                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    {/* リンク先（チラシPDF／記事。予定ページはカードと同じ情報しか無いので使わない） */}
                    <div className="text-sm">
                      <p className="font-bold text-slate-600 mb-1">「詳しく見る」のリンク先</p>
                      <div className="flex flex-wrap gap-2">
                        {/* 2種類を常に並べ、この予定に無いものはグレーアウト（押せない） */}
                        {LINK_KINDS.map((k) => {
                          const available = kinds.includes(k);
                          const on = currentKind === k;
                          return (
                            <label
                              key={k}
                              className={`flex items-center gap-1 px-2 py-1 rounded-full border ${
                                !available
                                  ? 'bg-slate-50 text-slate-300 border-slate-200 cursor-not-allowed line-through'
                                  : on
                                    ? 'bg-slate-700 text-white border-slate-700 cursor-pointer'
                                    : 'bg-white text-slate-600 border-slate-300 cursor-pointer hover:border-slate-400'
                              }`}
                              title={
                                !available
                                  ? k === 'pdf'
                                    ? 'この予定にはチラシPDFがありません'
                                    : t.linked_article_id
                                      ? 'リンク記事の号がまだ公開前なので、記事には飛ばせません（号を公開すると選べます）'
                                      : 'この予定にはリンク記事がありません'
                                  : ''
                              }
                            >
                              <input type="radio" name={`link-${t.id}`} className="hidden" disabled={!available} checked={on} onChange={() => available && setLinkKinds((prev) => ({ ...prev, [t.id]: k }))} />
                              {LINK_KIND_LABEL[k]}
                            </label>
                          );
                        })}
                      </div>
                      <p className="text-xs text-slate-600 mt-1">
                        {kinds.length === 0
                          ? 'この予定にはチラシも記事も無いので、「詳しく見る」ボタンは付きません。カードの文字だけで伝わるよう紹介文を書いてください。'
                          : `カードのボタン・画像のタップ先に使います。グレーはこの予定に無いもの。${kinds.length === 2 ? '指定しなければ チラシPDF → 記事 の順です。' : ''}`}
                      </p>
                    </div>

                    {/* カード画像の元（チラシPDF／記事の写真／回覧板の先頭PDF）と切り出し（拡大縮小＋ドラッグで位置決め） */}
                    <div className="text-sm">
                      <p className="font-bold text-slate-600 mb-1">カードに載せる画像</p>
                      {imageKindOptions.length > 0 && (
                        <div className="flex flex-wrap gap-2 mb-1.5">
                          {/* 3種類を常に並べ、この予定に無いものはグレーアウト（押せない）。リンク先とは別に選べる */}
                          {IMAGE_KINDS.map((k) => {
                            const available = imageKindOptions.includes(k);
                            const on = currentImageKind === k;
                            return (
                              <label
                                key={k}
                                className={`flex items-center gap-1 px-2 py-1 rounded-full border ${
                                  !available
                                    ? 'bg-slate-50 text-slate-300 border-slate-200 cursor-not-allowed line-through'
                                    : on
                                      ? 'bg-slate-700 text-white border-slate-700 cursor-pointer'
                                      : 'bg-white text-slate-600 border-slate-300 cursor-pointer hover:border-slate-400'
                                }`}
                                title={
                                  !available
                                    ? k === 'pdf'
                                      ? 'この予定にはチラシPDFがありません'
                                      : k === 'photo'
                                        ? 'この予定のリンク記事には写真がありません'
                                        : 'この予定の回覧板にはPDFがありません'
                                    : k === 'newsletter_pdf'
                                      ? '回覧板の1ページ目を代わりに載せます（この予定の内容と合わないこともあります）'
                                      : ''
                                }
                              >
                                <input type="radio" name={`image-${t.id}`} className="hidden" disabled={!available} checked={on} onChange={() => available && changeImageKind(t, k)} />
                                {IMAGE_KIND_LABEL[k]}
                              </label>
                            );
                          })}
                        </div>
                      )}
                      <p className="font-bold text-slate-600 mb-1">
                        切り抜き
                        {imgSrc && (
                          <span className="ml-2 font-normal text-slate-600">
                            {imgSrc.kind === 'photo' ? '（記事の写真）' : imgSrc.fallback ? `（出典の回覧板の先頭PDFの${page}ページ目・代用）` : `（チラシPDFの${page}ページ目）`}
                          </span>
                        )}
                      </p>
                      {imgSrc?.kind === 'pdf' && (
                        <PdfPagePicker count={pdfPageCount(imgSrc.url)} value={page} onChange={(p) => changePage(t, p)} disabled={flyerStates[t.id] === 'loading'} />
                      )}
                      {flyerStates[t.id] === 'loading' ? (
                        <p className="text-slate-600 flex items-center gap-1"><Loader2 size={12} className="animate-spin" /> 画像を読み込み中…</p>
                      ) : !flyer ? (
                        imgSrc ? (
                          <div className="text-slate-600 space-y-1">
                            <p>
                              画像を読み込めませんでした。{' '}
                              <button onClick={() => retryFlyer(t.id)} className="text-blue-600 hover:underline font-bold">
                                もう一度読み込む
                              </button>
                            </p>
                            {flyerErrors[t.id] && <p className="text-xs text-slate-600 break-all">理由: {flyerErrors[t.id]}</p>}
                            <p className="text-xs text-slate-600">PCのメモリが足りないときやPDFが大きいときに起きることがあります。それでも駄目なら、画像なしのカードで送れます。</p>
                          </div>
                        ) : (
                          <p className="text-slate-600">この予定にはチラシPDFも記事の写真も無いので、カードは文字だけになります。</p>
                        )
                      ) : (
                        <div>
                          <CropEditor source={flyer} value={curCrop} onChange={(c) => setCrops((prev) => ({ ...prev, [t.id]: c }))} />
                          {hasGeminiEventAccess() && (
                            <button
                              onClick={() => locateOnPage(t)}
                              disabled={locating !== null}
                              className="mt-1.5 mr-2 px-2 py-1 text-xs font-bold text-amber-800 bg-amber-100 border border-amber-300 rounded-lg hover:bg-amber-200 disabled:opacity-40"
                              title="AIが紙面の中からこの予定の記事を探し、切り抜きの位置と大きさをそこに合わせます（提案なので、確かめてから保存）"
                            >
                              {locating === t.id ? '探しています…' : '✨ AIで記事の場所を探す'}
                            </button>
                          )}
                          <button
                            onClick={() => saveCrop(t)}
                            disabled={savingCrop === t.id || !cropDirty}
                            className="mt-1.5 px-2 py-1 text-xs font-bold text-white bg-slate-700 rounded-lg hover:bg-slate-800 disabled:opacity-40"
                          >
                            {savingCrop === t.id ? '保存しています…' : imageKindDirty ? '画像の元と切り抜きを保存（次回も同じ）' : '切り抜きを保存（次回も同じ）'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>

      {/* LINE に送る（Flex カルーセル） */}
      {!loading && (
        <div className="bg-white p-6 rounded-2xl shadow border border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                <MessageCircle size={18} className="text-emerald-600" />
                LINE に送る（カード形式）
              </h3>
              <p className="text-sm text-slate-600 mt-1">
                ⭐一押し／今週の予定／レポートのカードを横並び（左右にスワイプ）にして、1回の配信（1通）で送ります。配信名「関ヶ谷自治会 今週のお知らせ」は最初のカードの帯に載ります。まず「管理者に送る」で届く見た目を確認してから「全員に配信」してください。
              </p>
            </div>
          </div>

          {alreadySentThisWeek && (
            <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-3">
              ⚠ この配信日（{md(baseDate)}）はすでに全員配信済みです（{new Date(alreadySentThisWeek.sent_at).toLocaleString('ja-JP')}）。二重配信に注意してください。
            </p>
          )}

          {pendingThisWeek && (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-3">
              ⏰ この配信日（{md(baseDate)}）は {fmtDateTime(pendingThisWeek.send_at)} に全員配信を予約しています。
            </p>
          )}

          <div className="grid gap-4 lg:grid-cols-2 mt-4">
            <div className="space-y-3">
              {/* 吹き出し①（テキスト）は 2026-11-08 に廃止。配信名は最初のカードの帯に載る。下書きの保存状態はここにも出す */}
              <p className="flex items-center gap-1 text-xs text-slate-600">{draftStatus}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => send('validate')}
                  disabled={sending !== null}
                  className="flex items-center gap-1.5 px-3 py-2 text-sm font-bold text-slate-700 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 transition disabled:opacity-50"
                  title="送らずに LINE 側で形式だけチェックします"
                >
                  {sending === 'validate' ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />} 形式チェック
                </button>
                {/* 特定の1人に送る（登録済みの人をプルダウンで選ぶ。全員配信以外は「＜テスト配信＞」付きで届く。2026-11-01 → 2026-11-08 に共有の登録へ） */}
                <span className="inline-flex items-stretch">
                  <select
                    value={recipient ? recipientId : ''}
                    onChange={(e) => changeRecipient(e.target.value)}
                    className="text-sm border border-slate-300 rounded-l-lg px-2 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 max-w-[14rem]"
                    title="この人にだけ送ります。相手は右の「相手を登録」か、マスタのタブで増やせます"
                  >
                    <option value="">{recipients.length === 0 ? '送る相手（未登録）' : '送る相手を選ぶ'}</option>
                    {recipients.map((r) => (
                      <option key={r.id} value={r.id}>
                        {recipientLabel(r)}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => send('user')}
                    disabled={sending !== null || !testUserIdValid}
                    className="flex items-center gap-1.5 px-3 py-2 text-sm font-bold text-white bg-emerald-600 rounded-r-lg border border-l-0 border-emerald-600 hover:bg-emerald-700 transition disabled:opacity-50"
                    title="選んだ人（またはグループ）にだけ送ります（1通消費・＜テスト配信＞付き）"
                  >
                    {sending === 'user' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} この人に送る
                  </button>
                </span>
                <button
                  onClick={() => send('admins')}
                  disabled={sending !== null}
                  className="flex items-center gap-1.5 px-3 py-2 text-sm font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 transition disabled:opacity-50"
                  title="管理者（リッチメニューの「管理者だけに反映」と同じ人）にだけ送ります。人数ぶん通数を使います"
                >
                  {sending === 'admins' ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />} 管理者に送る（確認用）
                </button>
                {/* 開発向けのテスト送信は管理者の後ろ（2026-11-08。ふだん使うのは「管理者に送る」なので目立たせない） */}
                <button
                  onClick={() => send('test')}
                  disabled={sending !== null}
                  className="flex items-center gap-1.5 px-3 py-2 text-sm font-bold text-slate-600 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 transition disabled:opacity-50"
                  title="開発者（LINE_TEST_USER_ID の人）のLINEにだけ送ります。ふだんの確認は「管理者に送る」を使ってください"
                >
                  {sending === 'test' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} テスト送信（開発者用）
                </button>
                <button
                  onClick={() => send('broadcast')}
                  disabled={sending !== null}
                  className="flex items-center gap-1.5 px-3 py-2 text-sm font-bold text-white bg-red-600 rounded-lg hover:bg-red-700 transition disabled:opacity-50"
                  title="公式LINEの友だち全員に配信します（確認あり）"
                >
                  {sending === 'broadcast' ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />} 全員に配信
                </button>
              </div>
              {/* テストの相手の登録は外へ出した（2026-12-01。使う画面が週次配信だけでなくなったため。TestRecipients.tsx。マスタのタブにも同じ欄がある） */}
              <TestRecipientsButton onChanged={() => { loadRecipients(); }} />
              <details className="text-sm text-slate-600">
                <summary className="cursor-pointer select-none">開発者向け</summary>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    onClick={copyFlexJson}
                    disabled={sending !== null}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-bold text-slate-700 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 transition disabled:opacity-50"
                  >
                    <Copy size={14} /> Flex JSON をコピー
                  </button>
                  <span>LINE Developers の Flex Message Simulator に貼ると、本物の見た目を確認できます。</span>
                </div>
              </details>
              {/* 予約配信（予約した時点の内容で、指定の日時に全員へ。pg_cron が5分ごとに送る） */}
              <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-700 flex items-center gap-1">
                    <Clock size={14} className="text-amber-700" /> 日時を指定して全員に配信
                  </span>
                  <input
                    type="datetime-local"
                    value={scheduleAt}
                    onChange={(e) => setScheduleAt(e.target.value)}
                    step={300}
                    className="text-sm border border-slate-300 rounded-lg px-2 py-1 bg-white"
                  />
                  <button
                    onClick={schedule}
                    disabled={scheduling || sending !== null}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-bold text-white bg-amber-600 rounded-lg hover:bg-amber-700 transition disabled:opacity-50"
                    title="いまの内容（画像も）で予約します。指定の時刻から5分以内に送られます"
                  >
                    {scheduling ? <Loader2 size={14} className="animate-spin" /> : <Clock size={14} />} この内容で予約
                  </button>
                </div>
                {/* この配信日の予約だけ（他の週は上部の「配信予定」の表で見る） */}
                {schedulesThisWeek.length > 0 && (
                  <ul className="text-xs text-slate-600 space-y-1">
                    {schedulesThisWeek
                      .map((s) => {
                        const st = SCHEDULE_STATUS_LABEL[s.status];
                        const changed = s.status === 'scheduled' && s.base_date === baseDate && s.content_key !== contentKey;
                        return (
                          <li key={s.id} className="flex flex-wrap items-center gap-1.5">
                            <span className={`px-1.5 py-0.5 rounded font-bold ${st.cls}`}>{st.label}</span>
                            {s.draft_revision ? <span className="font-bold text-slate-700">#{s.draft_revision}</span> : null}
                            <span>
                              {fmtDateTime(s.send_at)} に送信（配信日 {md(s.base_date)}）
                            </span>
                            {s.status === 'scheduled' && (
                              <button onClick={() => cancelSchedule(s)} className="text-slate-600 hover:text-red-600 underline">
                                取り消す
                              </button>
                            )}
                            {changed && <span className="text-amber-700 font-bold">⚠ 予約後に画面の内容が変わっています（送られるのは予約した時点の内容）</span>}
                            {s.status === 'failed' && s.error && <span className="text-red-600 break-all">理由: {s.error}</span>}
                          </li>
                        );
                      })}
                  </ul>
                )}
              </div>
              {sendNote && <p className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 whitespace-pre-wrap">{sendNote}</p>}
              {/* 今月の通数（LINE から取得。API で送った分も含む。LINE公式アカウントの管理画面の配信一覧には API 分は出ない） */}
              {quota && (
                <p
                  className={`text-sm font-bold rounded-lg px-3 py-1.5 border ${
                    quota.limit != null && quota.limit - quota.used < 50 ? 'text-red-700 bg-red-50 border-red-200' : 'text-slate-700 bg-slate-50 border-slate-200'
                  }`}
                >
                  📨 今月の通数:{' '}
                  {quota.limit != null
                    ? `残り ${Math.max(0, quota.limit - quota.used)} 通（上限 ${quota.limit} 通のうち ${quota.used} 通使用）`
                    : `${quota.used} 通使用（上限なし）`}
                </p>
              )}
              <p className="text-xs text-slate-600">
                テスト送信と全員配信は、送るたびに公式LINEの通数（無料枠は月200通）を使います。全員配信は「友だちの人数」ぶん減ります。テスト送信は1通です。チラシ画像は送信時に自動でアップロードされます。
              </p>

              {history.length > 0 && (
                <div className="pt-1">
                  <p className="text-sm font-bold text-slate-600 mb-1">
                    配信履歴 <span className="font-normal text-xs">（# は下書きの版番号。保存のたびに 1 つ増え、いま開いている版は上の「下書き #」と同じ）</span>
                  </p>
                  <ul className="text-xs text-slate-600 space-y-1">
                    {history.slice(0, 8).map((h) => {
                      return (
                        <li key={h.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          {/* 版番号＋題名（どの内容を送ったか）。一押しは載せない（2026-11-08 ユーザー指示） */}
                          <span className="font-bold text-slate-700">
                            #{h.draft_revision ?? '—'} {sentTitle(h.text)}
                          </span>
                          {/* 今までの情報（いつ・誰に・配信日） */}
                          <span>
                            {new Date(h.sent_at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}{' '}
                            <span className={`px-1.5 py-0.5 rounded font-bold ${h.mode === 'broadcast' ? 'bg-red-50 text-red-700' : 'bg-slate-100 text-slate-600'}`}>
                              {h.mode === 'broadcast' ? '全員配信' : h.mode === 'admins' ? '管理者' : h.mode === 'user' ? '指定の1人' : 'テスト（開発者用）'}
                            </span>{' '}
                            配信日 {h.base_date}
                            {h.line_status && h.line_status >= 300 ? ` （LINE ${h.line_status}）` : ''}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>

            <div>
              <label className="text-sm font-bold text-slate-600 block mb-1">見た目のプレビュー（実際の描画はテスト送信で確認）</label>
              <FlexPreview digest={digest} flyerSrcs={flyerSrcs} flyerAspects={flyerAspects} linkKinds={linkKinds} />
            </div>
          </div>
        </div>
      )}

      <div className="bg-white p-5 rounded-2xl shadow border border-slate-200 text-sm text-slate-600 space-y-1">
        <p className="font-bold text-slate-600">組み立てのルール</p>
        <p>・⭐一押し: 配信候補（⭐）のうち開催が近いもの1件。紹介文（1〜2文）と、チラシPDF→記事→予定ページの順でいちばん直接的なURLを添えます ／ 📰レポート: 直近14日に公開したもの最大2件</p>
        <p>・📅今週の予定: 配信日から7日間（日曜配信のときは翌月曜〜日曜）に開催されるもの、最大6件。要予約の催しも開催の週に載ります</p>
        <p>・申込の締切は、一押しにした予定にだけ出ます（今週が締切なら赤い帯）。締切が未入力の要予約は「開催7日前」を仮締切にして「頃」を付けます</p>
        <p>・対象者・参加費は ⭐一押し にだけ「（65歳以上・無料）」の形で添えます（📅今週の予定には付けません）</p>
        <p>・件数の上限を超えた分は載りません。載せたいものは ⭐一押しに選ぶと必ず載ります</p>
      </div>
    </div>
  );
};
