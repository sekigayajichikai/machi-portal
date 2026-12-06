/**
 * 予定カードの編集ダイアログ（予定タブ・号の画面・週次配信の3か所から同じものを開く）
 *
 * 以前は号の画面のインライン編集（日付・時間・題名・場所・紹介文・配信除外）と、
 * 週次配信の一押し枠（紹介文・切り出し・今後も載せない）に編集機能が分かれていた。
 * ここに集約し、号をまたぐ記事リンク（ArticleLinkPicker）もここで選ぶ。
 * 号の移動はできない（第1段）。仕様: docs/予定管理-設計.md
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  getAdminEventCardById,
  getNewsletterPdfChoices,
  type NewsletterPdfChoice,
  updateEventCard,
  deleteEventCard,
  removeCalendarEventByCard,
  getOrganizersSafe,
  addOrganizer,
  resolveOrganizerName,
  getVenuesSafe,
  resolveVenueName,
  getArticleById,
  convertPdfUrlToBase64,
  generateEventDescriptionWithGemini,
  hasGeminiEventAccess,
  type AdminEventCard,
  type EventCard,
  type Venue,
  type Organizer, locateEventOnPageWithGemini } from '@cc-saas/shared';
import { X, Trash2, Sparkles } from 'lucide-react';
import { showError, showToast, appConfirm } from '@/components/ui/feedback';
import { Button, Badge, Field, Said, useSaid, DelayedSpinner, inputClass, selectClass, textareaClass, labelClass } from '@/components/ui/kit';
import { OrganizerSelect, CATEGORY_KEYS, CATEGORY_META, KIND_KEYS, KIND_META } from './EventCandidateDialog';
import { ArticleLinkPicker } from './ArticleLinkPicker';
import { CropEditor } from './CropEditor';
import { type HeroCrop, DEFAULT_CROP, normalizeCrop, resolveCrop, loadImageCanvas, renderPdfPageForCard, pdfPageCount, heroPageOf, withPage, cropFromBox, canvasToJpegBase64 } from './heroCrop';
import { PdfPagePicker } from './PdfPagePicker';
import { inspectPdf, type PdfInfo } from './pdfInspect';
import { PdfPagePeek } from './PdfPagePeek';
import { topicImageSource, topicImageKind, availableImageKinds, IMAGE_KINDS, IMAGE_KIND_LABEL, type ImageKind } from './weeklyDigestCore';

interface EventCardEditDialogProps {
  cardId: string;
  onClose: () => void;
  /** 保存・削除のあと（呼び出し元で一覧を読み直す） */
  onChanged: () => void;
}

/** ダイアログで編集する項目（文字列は空欄＝null として保存） */
interface Form {
  title: string;
  event_date: string;
  event_time: string;
  event_location: string;
  organizer: string | null;
  category: EventCard['category'];
  kind: EventCard['kind'];
  weekly_topic: boolean;
  topic_reason: string;
  apply_deadline: string;
  target_audience: string;
  fee: string;
  description: string;
  digest_exclude: boolean;
  linked_article_id: string | null;
  source_pdf_url: string | null;
  /** 週次配信カードの画像の元（null は自動） */
  hero_source: EventCard['hero_source'];
}

function toForm(c: AdminEventCard): Form {
  return {
    title: c.title,
    event_date: c.event_date ?? '',
    event_time: c.event_time ?? '',
    event_location: c.event_location ?? '',
    organizer: c.organizer ?? null,
    category: c.category ?? null,
    kind: c.kind ?? null,
    weekly_topic: !!c.weekly_topic,
    topic_reason: c.topic_reason ?? '',
    apply_deadline: c.apply_deadline ?? '',
    target_audience: c.target_audience ?? '',
    fee: c.fee ?? '',
    description: c.description ?? '',
    digest_exclude: !!c.digest_exclude,
    linked_article_id: c.linked_article_id,
    source_pdf_url: c.source_pdf_url ?? null,
    hero_source: c.hero_source ?? null,
  };
}

/** フォームを保存用の値にする（空欄は null） */
function toValues(f: Form): Partial<EventCard> {
  const s = (v: string) => v.trim() || null;
  return {
    title: f.title.trim(),
    event_date: f.event_date || null,
    event_time: s(f.event_time),
    event_location: s(f.event_location),
    organizer: f.organizer,
    category: f.category,
    kind: f.kind,
    weekly_topic: f.weekly_topic,
    topic_reason: s(f.topic_reason),
    apply_deadline: f.apply_deadline || null,
    target_audience: s(f.target_audience),
    fee: s(f.fee),
    description: s(f.description),
    digest_exclude: f.digest_exclude,
    linked_article_id: f.linked_article_id,
    source_pdf_url: f.source_pdf_url,
    hero_source: f.hero_source ?? null,
  };
}

const STATUS_LABEL: Record<string, string> = { draft: '下書き', published: '公開中', archived: '旧版' };

/** 種別・性質・画像の元を選ぶ欄（ラジオに近い見た目。選んでいるものは薄い青・太字・青い枠） */
const choiceCls = (on: boolean) =>
  `inline-flex min-h-11 items-center rounded-md border px-4 text-base transition ${
    on ? 'border-primary-600 bg-primary-50 font-bold text-primary-800' : 'border-slate-400 bg-white text-slate-800 hover:bg-slate-50'
  }`;

export const EventCardEditDialog: React.FC<EventCardEditDialogProps> = ({ cardId, onClose, onChanged }) => {
  const [card, setCard] = useState<AdminEventCard | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [orgs, setOrgs] = useState<Organizer[]>([]);
  const [orgOptions, setOrgOptions] = useState<string[]>([]);
  const [pickingArticle, setPickingArticle] = useState(false);
  /** 記事を選び直したときの表示用（題名・号名）。保存前の表示にだけ使う */
  const [pickedArticle, setPickedArticle] = useState<{ title: string; newsletter_title: string | null } | null>(null);
  const [generatingDesc, setGeneratingDesc] = useState(false);
  /** 押したボタンの横に出す結果（5-5） */
  const { said, saidOf } = useSaid();
  /** 保存を押したときの、タイトル欄の誤り（5-7） */
  const [titleError, setTitleError] = useState<string | null>(null);
  /** 変更が無いのに保存を押したときの知らせ */
  const [saveNote, setSaveNote] = useState<string | null>(null);
  /** 画像の切り出し: 元画像（押したときだけ読み込む。PDFの描画は重いので開いた瞬間には読まない） */
  const [cropSource, setCropSource] = useState<HTMLCanvasElement | null>(null);
  const [cropState, setCropState] = useState<'idle' | 'loading' | 'error'>('idle');
  /** カード画像に使う PDF のページ（1 始まり）。null は保存値（hero_crop.page）のまま。2026-12-06 */
  const [heroPage, setHeroPage] = useState<number | null>(null);
  /** AI で紙面の中の記事の場所を探している最中か */
  const [locating, setLocating] = useState(false);
  const locateOnPage = async () => {
    if (!cropSource || !card) return;
    setLocating(true);
    said('locate', null);
    try {
      const box = await locateEventOnPageWithGemini({
        imageBase64: canvasToJpegBase64(cropSource),
        title: form?.title ?? card.title,
        eventDate: form?.event_date || card.event_date,
        location: form?.event_location || card.event_location,
        organizer: form?.organizer ?? card.organizer,
      });
      if (!box) {
        showError('この紙面の中に、この予定の記事を見つけられませんでした。手で位置を合わせてください。');
        return;
      }
      setCrop(cropFromBox(cropSource.width, cropSource.height, box));
      said('locate', '✓ 記事の場所に合わせました。確かめてから保存してください。');
    } catch (e) {
      console.error('記事の場所の探索エラー:', e);
      const msg = e instanceof Error ? e.message : String(e);
      showError(/429|RESOURCE_EXHAUSTED|quota/i.test(msg) ? 'AIの無料枠の回数制限にかかりました。1分ほど待ってからもう一度押してください。' : `探せませんでした。${msg}`);
    } finally {
      setLocating(false);
    }
  };
  const [crop, setCrop] = useState<HeroCrop | null>(null);
  /** 由来PDFの中身（スキャン画像なら「元のページと見比べる」を出す） */
  const [pdfInfo, setPdfInfo] = useState<PdfInfo | null>(null);
  /**
   * 由来PDFの選択肢: 下書きと公開中のすべての号のPDF（2026-10-27）。
   * 前の号の予定に次の号のチラシが付く（10月号の予定、チラシは11月号）のは毎月起きるので、予定の号以外のPDFも名前で選べるようにする
   */
  const [pdfChoices, setPdfChoices] = useState<NewsletterPdfChoice[]>([]);
  useEffect(() => {
    getNewsletterPdfChoices()
      .then(setPdfChoices)
      .catch(() => setPdfChoices([])); // 読めなくてもこの予定の号のPDFだけで動く
  }, []);
  /**
   * 選択肢を号ごとにまとめる。号は発行日の新しい順（この予定の号もその並びの中。一覧に無ければ先頭）。
   * 同じPDFが2つの号にあるときは、この予定の号 → 新しい号の順で先に出た方だけ。
   * 画面は「号を選ぶ → その号のPDFを選ぶ」の2段（2026-11-29。全部の号を1本の一覧に並べると100行近くになり、
   * 予定の号と違う号のPDFが見つけられなかったため）。同じ題名のPDFは発行元や「◯つ目」を添えて見分ける
   */
  const pdfGroups = useMemo(() => {
    type Group = { key: string; label: string; pdfs: Array<{ url: string; label: string }> };
    if (!card) return [] as Group[];
    const seen = new Set<string>();
    const take = (pdfs: Array<{ url: string; label: string; publisher?: string }>) => {
      const fresh = pdfs.filter((p) => !seen.has(p.url));
      fresh.forEach((p) => seen.add(p.url));
      const count = (key: string, list: string[]) => list.filter((k) => k === key).length;
      const labels = fresh.map((p) => p.label);
      const withPublisher = fresh.map((p) => (count(p.label, labels) > 1 && p.publisher ? `${p.label}（${p.publisher}）` : p.label));
      const nth = new Map<string, number>();
      return fresh.map((p, i) => {
        const label = withPublisher[i];
        if (count(label, withPublisher) < 2) return { url: p.url, label };
        const n = (nth.get(label) ?? 0) + 1;
        nth.set(label, n);
        return { url: p.url, label: `${label}（${n}つ目）` };
      });
    };
    const ownLabel = `${card.newsletter_title ?? ''}${card.newsletter_status === 'draft' ? '（下書き）' : ''}（この予定の号）`;
    const own: Group = { key: card.newsletter_id, label: ownLabel, pdfs: take(card.newsletter_pdfs) };
    const groups: Group[] = [];
    let ownPlaced = false;
    for (const c of pdfChoices) {
      if (c.newsletter_id === card.newsletter_id) {
        if (own.pdfs.length > 0) groups.push(own);
        ownPlaced = true;
        continue;
      }
      const pdfs = take(c.pdfs);
      if (pdfs.length > 0) groups.push({ key: c.newsletter_id, label: `${c.title}${c.status === 'draft' ? '（下書き）' : ''}`, pdfs });
    }
    if (!ownPlaced && own.pdfs.length > 0) groups.unshift(own);
    return groups;
  }, [card, pdfChoices]);
  /** 2段の1段目で選んでいる号。null のあいだは、今付いているPDFの号 → この予定の号 → 先頭の号 の順で決める */
  const [pdfIssueKey, setPdfIssueKey] = useState<string | null>(null);
  const pdfIssue = useMemo(() => {
    const picked = pdfIssueKey ? pdfGroups.find((g) => g.key === pdfIssueKey) : undefined;
    if (picked) return picked;
    const current = form?.source_pdf_url ? pdfGroups.find((g) => g.pdfs.some((p) => p.url === form.source_pdf_url)) : undefined;
    return current ?? pdfGroups.find((g) => g.key === card?.newsletter_id) ?? pdfGroups[0] ?? null;
  }, [pdfIssueKey, pdfGroups, form?.source_pdf_url, card?.newsletter_id]);
  /** 今の由来PDFの名前（どの号のものでも）。form は読み込みが終わるまで null なので ?. で触る（null のまま触ると開いた瞬間に真っ白になる） */
  const currentPdfLabel = useMemo(
    () => (form?.source_pdf_url ? pdfGroups.flatMap((g) => g.pdfs).find((p) => p.url === form.source_pdf_url)?.label ?? card?.source_pdf_label ?? null : null),
    [form?.source_pdf_url, pdfGroups, card?.source_pdf_label]
  );

  useEffect(() => {
    getAdminEventCardById(cardId)
      .then((c) => {
        if (!c) {
          setLoadError('この予定は見つかりませんでした（削除された可能性があります）。');
          return;
        }
        setCard(c);
        setForm(toForm(c));
      })
      .catch((e) => {
        console.error('予定の読み込みエラー:', e);
        setLoadError('予定を読み込めませんでした。');
      });
    getVenuesSafe().then(setVenues);
    getOrganizersSafe().then((os) => {
      setOrgs(os);
      setOrgOptions(os.filter((o) => o.use_as_organizer).map((o) => o.name));
    });
  }, [cardId]);

  // 由来PDFがスキャン画像かを調べる（ブラウザ内の pdf.js。AIは呼ばない）
  const sourcePdfUrl = form?.source_pdf_url ?? null;
  useEffect(() => {
    setPdfInfo(null);
    if (!sourcePdfUrl) return;
    let cancelled = false;
    inspectPdf(sourcePdfUrl)
      .then((info) => {
        if (!cancelled) setPdfInfo(info);
      })
      .catch((e) => console.warn('由来PDFの中身を調べられませんでした:', e));
    return () => {
      cancelled = true;
    };
  }, [sourcePdfUrl]);

  // Esc で閉じる（記事の選択中はそちらを閉じる）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pickingArticle) setPickingArticle(false);
      else onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pickingArticle, onClose]);

  const set = (patch: Partial<Form>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    setSaveNote(null);
  };

  /** 変更された項目だけ（「保存していない変更があります」の印と更新内容に使う） */
  const changes = useMemo(() => {
    if (!card || !form) return {};
    const before = toValues(toForm(card));
    const after = toValues(form);
    const u: Partial<EventCard> = {};
    for (const k of Object.keys(after) as Array<keyof EventCard>) {
      if ((after as any)[k] !== (before as any)[k]) (u as any)[k] = (after as any)[k];
    }
    return u;
  }, [card, form]);

  const savedCrop = card ? normalizeCrop(card.hero_crop, card.hero_crop_y) : null;
  const cropDirty =
    !!crop && !!savedCrop && (crop.x !== savedCrop.x || crop.y !== savedCrop.y || crop.scale !== savedCrop.scale || (crop.aspect ?? null) !== (savedCrop.aspect ?? null));
  const savedPage = heroPageOf(card?.hero_crop);
  const page = heroPage ?? savedPage;
  const pageDirty = heroPage !== null && heroPage !== savedPage;
  const dirty = Object.keys(changes).length > 0 || cropDirty || pageDirty;

  const close = async () => {
    if (dirty && !(await appConfirm({ title: '保存していない変更があります', confirmLabel: '破棄', cancelLabel: '編集に戻る', danger: true }))) return;
    onClose();
  };

  const save = async () => {
    if (!card || !form) return;
    // 保存ボタンは無効にせず、押したときに足りないものを伝える（4-4・5-7）
    if (!form.title.trim()) {
      setTitleError('タイトルを入力してください。');
      setSaveNote(null);
      return;
    }
    setTitleError(null);
    if (!dirty) {
      setSaveNote('変更はありません。');
      return;
    }
    setSaveNote(null);
    setSaving(true);
    try {
      const updates: Partial<EventCard> = { ...changes };
      if ('event_location' in updates) {
        updates.event_location = resolveVenueName(updates.event_location ?? null, venues);
      }
      if ('organizer' in updates) {
        updates.organizer = resolveOrganizerName(updates.organizer ?? null, orgs);
      }
      if ((cropDirty || pageDirty) && crop && cropSource) {
        // ページは PDF のときだけ意味がある（記事の写真なら入れない）
        const c = withPage(resolveCrop(crop), imgSrc?.kind === 'pdf' ? page : 1);
        updates.hero_crop = c;
        updates.hero_crop_y = c.y;
      } else if ('hero_source' in updates) {
        // 画像の元を変えたのに切り抜きを調整していない: 古い切り抜きは前の画像に合わせたものなので既定に戻す
        updates.hero_crop = DEFAULT_CROP;
        updates.hero_crop_y = DEFAULT_CROP.y;
      }
      const saved = await updateEventCard(card.id, updates);
      // 未追加の列は updateEventCard が黙って外すので、返ってきた行に列が無ければ知らせる
      const dropped = (Object.keys(updates) as string[]).filter((k) => !(k in saved));
      if (dropped.length > 0) {
        console.error('DBに列が無いため保存されなかった項目（sql/migrations を確認）:', dropped);
        showError('一部の項目が保存されませんでした。設定が足りません。管理者に連絡してください。');
      } else {
        showToast('予定を保存しました');
      }
      onChanged();
      onClose();
    } catch (e) {
      console.error('予定の保存エラー:', e);
      showError('保存できませんでした。時間をおいてもう一度お試しください。');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!card) return;
    if (!(await appConfirm({ title: '予定の削除', message: `「${card.title}」を削除します。カレンダー・週次配信からも消えます。間違えたときは「ゴミ箱」から元に戻せます。`, confirmLabel: '削除', danger: true }))) return;
    try {
      await deleteEventCard(card.id);
      // カレンダーに載せていた場合は、そちらからも消す
      await removeCalendarEventByCard(card.id).catch((e) => console.warn('カレンダーからの削除に失敗:', e));
      showToast('予定を削除しました');
      onChanged();
      onClose();
    } catch (e) {
      console.error('予定の削除エラー:', e);
      showError('削除できませんでした。');
    }
  };

  const handleCreateOrganizer = async (name: string) => {
    try {
      const created = await addOrganizer(name);
      setOrgs((prev) => (prev.some((o) => o.name === name) ? prev : [...prev, created]));
    } catch {
      // 既に存在／マスタ未作成でも選択は通す
    }
    setOrgOptions((prev) => (prev.includes(name) ? prev : [...prev, name]));
  };

  /** 紹介文を AI（Gemini・無料枠）で作って欄に入れる（保存はしない）。手がかりは チラシPDF ＞ リンク記事の本文 */
  const generateDescription = async () => {
    if (!card || !form) return;
    setGeneratingDesc(true);
    said('desc', null);
    try {
      let articleText: string | null = null;
      if (form.linked_article_id) {
        try {
          const a = await getArticleById(form.linked_article_id);
          articleText = a?.content || a?.summary || null;
        } catch (e) {
          console.warn('記事本文の取得に失敗（紹介文はタイトル等から作る）:', e);
        }
      }
      let pdfBase64: string | null = null;
      if (form.source_pdf_url) {
        try {
          pdfBase64 = await convertPdfUrlToBase64(form.source_pdf_url);
        } catch (e) {
          console.warn('チラシPDFの取得に失敗（紹介文は記事・タイトルから作る）:', e);
        }
      }
      const description = await generateEventDescriptionWithGemini({
        title: form.title,
        eventDate: form.event_date,
        eventTime: form.event_time || null,
        location: form.event_location || null,
        organizer: form.organizer,
        targetAudience: form.target_audience || null,
        fee: form.fee || null,
        articleText,
        pdfBase64,
      });
      set({ description });
      said('desc', '✓ 紹介文を作りました。読んで直してから保存してください。');
    } catch (e) {
      console.error('紹介文の生成エラー:', e);
      const msg = e instanceof Error ? e.message : String(e);
      showError(/429|RESOURCE_EXHAUSTED|quota/i.test(msg) ? 'AIの無料枠の回数制限にかかりました。1分ほど待ってからもう一度押してください。' : `紹介文を作れませんでした。${msg}`);
    } finally {
      setGeneratingDesc(false);
    }
  };

  /** 切り出しの元画像（人が選んだ元 → 保存済みの由来PDF・記事の写真・号の先頭PDFの順。週次配信と同じ） */
  const imgSrc = card ? topicImageSource(card, form?.hero_source) : null;
  const imageKindOptions = card ? availableImageKinds(card) : [];
  const currentImageKind = card ? topicImageKind(card, form?.hero_source) : null;
  /** 画像の元を切り替える。読み込んだ画像と切り抜きは前の元に合わせたものなので捨てる（押せばまた読み込める） */
  const changeImageKind = (k: ImageKind) => {
    if (currentImageKind === k) return;
    set({ hero_source: k });
    setCropSource(null);
    setCrop(null);
    setCropState('idle');
    setHeroPage(1);
  };
  /**
   * 切り抜きの元画像を読み込む。pageNo を渡したとき（ページの切り替え）は、切り抜きを既定に戻す
   * （保存済みの切り抜きは保存済みのページに合わせたものなので）
   */
  const loadCropSource = async (pageNo?: number) => {
    if (!imgSrc || !card) return;
    setCropState('loading');
    try {
      const canvas = await (imgSrc.kind === 'pdf' ? renderPdfPageForCard(imgSrc.url, pageNo ?? page) : loadImageCanvas(imgSrc.url));
      setCropSource(canvas);
      setCrop(pageNo === undefined ? normalizeCrop(card.hero_crop, card.hero_crop_y) : normalizeCrop(undefined));
      setCropState('idle');
    } catch (e) {
      console.error('切り出し画像の読み込みエラー:', e);
      setCropState('error');
    }
  };

  const linkedTitle = pickedArticle?.title ?? (form?.linked_article_id === card?.linked_article_id ? card?.linked_article?.title : null);
  const linkedNewsletter =
    pickedArticle?.newsletter_title ?? (form?.linked_article_id === card?.linked_article_id ? card?.linked_article_newsletter_title : null);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <datalist id="venue-options-edit">
        {venues.map((v) => (
          <option key={v.id} value={v.name} />
        ))}
      </datalist>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-4 py-2 md:px-6">
          <div className="min-w-0 py-1">
            <h2 className="text-xl font-bold leading-snug text-slate-800">予定の編集</h2>
            {card && (
              <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
                <span className="break-words">{card.newsletter_title ?? '回覧板なし'}</span>
                {card.newsletter_status && card.newsletter_status !== 'published' && (
                  <Badge tone="grey">{STATUS_LABEL[card.newsletter_status] ?? card.newsletter_status}</Badge>
                )}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="閉じる"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100"
          >
            <X size={20} aria-hidden />
          </button>
        </div>

        {loadError ? (
          <p className="p-4 text-base text-red-700 md:p-6">{loadError}</p>
        ) : !card || !form ? (
          <div className="p-4 md:p-6">
            <DelayedSpinner />
          </div>
        ) : (
          <div className="flex-1 space-y-4 overflow-y-auto p-4 md:p-6">
            <Field label="タイトル" htmlFor="ev-title" error={titleError}>
              <input
                id="ev-title"
                type="text"
                value={form.title}
                onChange={(e) => {
                  set({ title: e.target.value });
                  if (titleError && e.target.value.trim()) setTitleError(null);
                }}
                className={`${inputClass} ${titleError ? 'border-red-600' : ''}`}
                aria-invalid={!!titleError || undefined}
              />
            </Field>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field label="日付" htmlFor="ev-date">
                <input id="ev-date" type="date" value={form.event_date} onChange={(e) => set({ event_date: e.target.value })} className={inputClass} />
              </Field>
              <Field label="時間" htmlFor="ev-time" hint="例: 10:00-12:00">
                <input id="ev-time" type="text" value={form.event_time} onChange={(e) => set({ event_time: e.target.value })} className={inputClass} />
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field label="場所" htmlFor="ev-location" hint="会場マスタの正式名に寄せます。">
                <input
                  id="ev-location"
                  type="text"
                  list="venue-options-edit"
                  value={form.event_location}
                  onChange={(e) => set({ event_location: e.target.value })}
                  onBlur={(e) => set({ event_location: resolveVenueName(e.target.value, venues) ?? '' })}
                  className={inputClass}
                />
              </Field>
              <Field label="主催">
                <OrganizerSelect value={form.organizer} options={orgOptions} onChange={(v) => set({ organizer: v })} onCreate={handleCreateOrganizer} />
              </Field>
            </div>

            {/* 種別・性質（もう一度押すと解除。「なし」でも解除できる） */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div role="radiogroup" aria-labelledby="ev-category-label">
                <span id="ev-category-label" className={labelClass}>
                  種別
                </span>
                <div className="mt-1 flex flex-wrap gap-2">
                  <button type="button" role="radio" aria-checked={form.category === null} onClick={() => set({ category: null })} className={choiceCls(form.category === null)}>
                    なし
                  </button>
                  {CATEGORY_KEYS.map((cat) => {
                    const active = form.category === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => set({ category: active ? null : cat })}
                        className={choiceCls(active)}
                      >
                        {CATEGORY_META[cat].label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div role="radiogroup" aria-labelledby="ev-kind-label">
                <span id="ev-kind-label" className={labelClass}>
                  性質
                </span>
                <div className="mt-1 flex flex-wrap gap-2">
                  <button type="button" role="radio" aria-checked={form.kind === null} onClick={() => set({ kind: null })} className={choiceCls(form.kind === null)}>
                    なし
                  </button>
                  {KIND_KEYS.map((k) => {
                    const active = form.kind === k;
                    return (
                      <button
                        key={k}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => set({ kind: active ? null : k })}
                        className={choiceCls(active)}
                        title={KIND_META[k].title}
                      >
                        {KIND_META[k].label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <Field label="申込締切" htmlFor="ev-deadline">
                <input id="ev-deadline" type="date" value={form.apply_deadline} onChange={(e) => set({ apply_deadline: e.target.value })} className={inputClass} />
              </Field>
              <Field label="対象" htmlFor="ev-target">
                <input id="ev-target" type="text" value={form.target_audience} onChange={(e) => set({ target_audience: e.target.value })} className={inputClass} />
              </Field>
              <Field label="費用" htmlFor="ev-fee">
                <input id="ev-fee" type="text" value={form.fee} onChange={(e) => set({ fee: e.target.value })} className={inputClass} />
              </Field>
            </div>

            <Field label="紹介文" htmlFor="ev-desc" hint="週次配信の一押しと予定ページに出る 1〜2 文です。">
              <textarea
                id="ev-desc"
                value={form.description}
                rows={3}
                onChange={(e) => set({ description: e.target.value })}
                className={`${textareaClass} resize-none`}
              />
              {hasGeminiEventAccess() && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button variant="secondary" icon={<Sparkles size={16} aria-hidden />} onClick={generateDescription} busy={generatingDesc} busyLabel="作成中…">
                    AIで作成
                  </Button>
                  <Said text={saidOf('desc')} />
                </div>
              )}
            </Field>

            <div className="space-y-2">
              <label className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-base text-slate-800">
                <input type="checkbox" className="h-5 w-5" checked={form.weekly_topic} onChange={(e) => set({ weekly_topic: e.target.checked })} />
                ⭐ 週次配信の一押し候補
              </label>
              {form.weekly_topic && (
                <Field label="一押しの根拠" htmlFor="ev-topic-reason" hint="例: 単独チラシ" className="md:max-w-xs">
                  <input id="ev-topic-reason" type="text" value={form.topic_reason} onChange={(e) => set({ topic_reason: e.target.value })} className={inputClass} />
                </Field>
              )}
              <div>
                <label className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-base text-slate-800">
                  <input type="checkbox" className="h-5 w-5" checked={form.digest_exclude} onChange={(e) => set({ digest_exclude: e.target.checked })} />
                  週次配信に載せない
                </label>
                <p className="text-sm text-slate-600">役員向けの会議などに使い、カレンダーには載ります。</p>
              </div>
            </div>

            {/* 記事リンク（号をまたいで選べる） */}
            <div>
              <span className={labelClass}>記事リンク</span>
              <p className="mt-1 text-sm text-slate-600">読者側の「詳しく読む」のリンク先です。</p>
              <div className="mt-1">
                {form.linked_article_id ? (
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className="min-w-0 break-words text-base text-primary-700">{linkedTitle ?? '（記事）'}</span>
                    {linkedNewsletter && <span className="text-sm text-slate-600">{linkedNewsletter}</span>}
                    <Button variant="text" onClick={() => setPickingArticle(true)}>
                      変更
                    </Button>
                    <Button
                      variant="text"
                      onClick={() => {
                        set({ linked_article_id: null });
                        setPickedArticle(null);
                      }}
                    >
                      解除
                    </Button>
                  </div>
                ) : (
                  !pickingArticle && (
                    <Button variant="secondary" onClick={() => setPickingArticle(true)}>
                      記事を選ぶ
                    </Button>
                  )
                )}
                {pickingArticle && (
                  <div className="mt-2">
                    <ArticleLinkPicker
                      newsletterId={card.newsletter_id}
                      value={form.linked_article_id}
                      onChange={(a) => {
                        set({ linked_article_id: a?.id ?? null });
                        setPickedArticle(a ? { title: a.title, newsletter_title: a.newsletter_id === card.newsletter_id ? null : a.newsletter_title } : null);
                        setPickingArticle(false);
                      }}
                      onClose={() => setPickingArticle(false)}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* 由来PDF（号のPDFから選ぶ） */}
            <div>
              <span className={labelClass}>由来PDF</span>
              <p className="mt-1 text-sm text-slate-600">週次配信の画像とリンク先に使うチラシで、号を選ぶとその号のPDFが出ます。</p>
              {/* 2段: 号を選ぶ → その号のPDFを選ぶ。号を切り替えただけでは由来PDFは変わらない（PDFを選んだときに変わる） */}
              <div className="mt-1 flex flex-col gap-2 md:flex-row">
                <select
                  aria-label="由来PDFの号"
                  value={pdfIssue?.key ?? ''}
                  onChange={(e) => setPdfIssueKey(e.target.value)}
                  className={`${selectClass} md:w-2/5`}
                  disabled={pdfGroups.length === 0}
                >
                  {pdfGroups.length === 0 && <option value="">（PDFのある号がありません）</option>}
                  {pdfGroups.map((g) => (
                    <option key={g.key} value={g.key}>
                      {g.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="由来PDF"
                  value={form.source_pdf_url ?? ''}
                  onChange={(e) => set({ source_pdf_url: e.target.value || null })}
                  className={`${selectClass} md:flex-1`}
                  disabled={pdfGroups.length === 0 && !form.source_pdf_url}
                >
                  <option value="">（なし）</option>
                  {(pdfIssue?.pdfs ?? []).map((p) => (
                    <option key={p.url} value={p.url}>
                      {p.label}
                    </option>
                  ))}
                  {/* 今付いているPDFが、選んでいる号のものでないとき（別の号・一覧に無い）も、選択中として見えるようにする */}
                  {form.source_pdf_url && !(pdfIssue?.pdfs ?? []).some((p) => p.url === form.source_pdf_url) && (
                    <option value={form.source_pdf_url}>
                      {currentPdfLabel ? `${currentPdfLabel}（いま付いているPDF・別の号）` : '（回覧板の一覧に無いPDF）'}
                    </option>
                  )}
                </select>
              </div>
              {/* 他の号のPDFが付いているときは、どの号のものかを欄の下に出す */}
              {form.source_pdf_url && !card.newsletter_pdfs.some((p) => p.url === form.source_pdf_url) && (
                <p className="mt-1 text-sm text-slate-600">
                  {(() => {
                    const g = pdfGroups.find((x) => x.pdfs.some((p) => p.url === form.source_pdf_url));
                    return g ? `この予定の号とは別の号「${g.label}」のPDFです。` : 'この予定の号のPDF一覧には無いPDFです（直接URLで付いています）。';
                  })()}
                </p>
              )}
              {/* スキャン画像のPDFは日付を読み違えていることがあるので、元のページを開いて見比べられるようにする */}
              {form.source_pdf_url && pdfInfo?.isScan && (
                <div className="mt-2">
                  <p className="mb-1 text-sm text-amber-900">
                    ⚠ このPDFは<strong>スキャン画像</strong>なので、日付や予定の名前を読み違えていることがあります。
                  </p>
                  <PdfPagePeek
                    url={form.source_pdf_url}
                    label={currentPdfLabel ?? '由来PDF'}
                    pages={pdfInfo.pages}
                  />
                </div>
              )}
            </div>

            {/* 画像の元と切り出し（週次配信の一押しカード用） */}
            <div>
              <span className={labelClass}>週次配信カードの画像</span>
              {imageKindOptions.length > 0 && (
                <div className="mt-1 mb-2 flex flex-wrap gap-2" role="radiogroup" aria-label="週次配信カードの画像">
                  {/* 3種類を常に並べ、この予定に無いものは「（なし）」を添えて選べなくする。「詳しく見る」のリンク先とは別 */}
                  {IMAGE_KINDS.map((k) => {
                    const available = imageKindOptions.includes(k);
                    const on = currentImageKind === k;
                    return (
                      <label
                        key={k}
                        className={
                          !available
                            ? 'inline-flex min-h-11 cursor-not-allowed items-center rounded-md border border-slate-300 bg-slate-100 px-4 text-base text-slate-500'
                            : `${choiceCls(on)} cursor-pointer`
                        }
                        title={
                          !available
                            ? k === 'pdf'
                              ? 'この予定にはチラシPDFがありません'
                              : k === 'photo'
                                ? 'この予定のリンク記事には写真がありません'
                                : 'この予定の回覧板にはPDFがありません'
                            : ''
                        }
                      >
                        <input type="radio" name="hero-source" className="sr-only" disabled={!available} checked={on} onChange={() => available && changeImageKind(k)} />
                        {IMAGE_KIND_LABEL[k]}
                        {!available && '（なし）'}
                      </label>
                    );
                  })}
                </div>
              )}
              <span className={`${labelClass} mt-2`}>切り抜き</span>
              {imgSrc && (
                <p className="mt-1 text-sm text-slate-600">
                  {imgSrc.kind === 'photo' ? '記事の写真から切り抜きます。' : imgSrc.fallback ? `回覧板の先頭PDFの${page}ページ目で代用しています。` : `チラシPDFの${page}ページ目から切り抜きます。`}
                </p>
              )}
              <div className="mt-1">
                {imgSrc?.kind === 'pdf' && cropSource && (
                  <PdfPagePicker
                    count={pdfPageCount(imgSrc.url)}
                    value={page}
                    onChange={(p) => {
                      setHeroPage(p);
                      loadCropSource(p);
                    }}
                    disabled={cropState === 'loading'}
                  />
                )}
                {!imgSrc ? (
                  <p className="text-sm text-slate-600">チラシPDFも記事の写真も無いので、カードは文字だけになります。</p>
                ) : cropSource && crop ? (
                  <>
                    <CropEditor source={cropSource} value={crop} onChange={setCrop} />
                    {hasGeminiEventAccess() && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Button variant="secondary" icon={<Sparkles size={16} aria-hidden />} onClick={locateOnPage} busy={locating} busyLabel="探しています…">
                          AIで記事の場所を探す
                        </Button>
                        <Said text={saidOf('locate')} />
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-sm text-slate-600">
                    <Button variant="secondary" onClick={() => loadCropSource()} busy={cropState === 'loading'} busyLabel="画像を読み込み中…">
                      切り抜きを編集
                    </Button>
                    {cropState === 'error' && <p className="mt-1 font-bold text-red-700">画像を読み込めませんでした。もう一度押してください。</p>}
                    {(form.source_pdf_url ?? null) !== (card.source_pdf_url ?? null) && (
                      <p className="mt-1">由来PDFを変えた場合は、保存してから開き直すと新しいPDFで切り出せます。</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-col-reverse gap-2 border-t border-slate-200 px-4 py-4 md:flex-row md:items-center md:justify-between md:px-6">
          <Button variant="secondary" icon={<Trash2 size={16} aria-hidden />} onClick={remove}>
            削除
          </Button>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {saveNote ? (
              <span className="text-sm text-slate-600" role="status">
                {saveNote}
              </span>
            ) : (
              dirty && <span className="text-sm text-slate-700">保存していない変更があります</span>
            )}
            <Button variant="secondary" onClick={close}>
              キャンセル
            </Button>
            <Button variant="primary" onClick={save} busy={saving} busyLabel="保存中…">
              保存
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
