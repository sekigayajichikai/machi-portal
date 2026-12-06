/**
 * 電子回覧板一覧コンポーネント
 *
 * 保存された電子回覧板の一覧を表示し、選択すると記事を表示します。
 */

import { PDFJS_DOC_OPTIONS } from '@/lib/pdfConfig';
import React, { useEffect, useState } from 'react';
import { getNewsletters, getArticlesByNewsletterId, deleteNewsletter, deleteArticle, addArticlesToNewsletter, publishNewsletter, unpublishNewsletter, duplicateNewsletterAsDraft, removePdfUrlFromNewsletter, updatePdfLabel, getPublisherNames, addPublisher, getAdminEventCards, addEventCard, updateEventCard, deleteEventCard, requestReview, cancelReview, type AdminEventCard } from '@cc-saas/shared';
import { Newsletter, Article } from '@cc-saas/shared/types';
import { FileText, Calendar, ChevronRight, ChevronUp, ChevronDown, GripVertical, ArrowLeft, AlertCircle, Edit, Trash2, Scissors, Globe, EyeOff, Copy, Eye, X, Smartphone, Plus, Sparkles, ClipboardCheck, CheckCircle2, MessageSquareWarning, Pencil, Send } from 'lucide-react';
import { ArticleList } from './ArticleList';
import { EventCandidateDialog } from './EventCandidateDialog';
import { EventCardEditDialog } from './EventCardEditDialog';
import { PdfCheckDialog } from './PdfCheckDialog';
import { ImageCropPage } from './ImageCropPage';
import { ArticleCropPage } from './ArticleCropPage';
import { ImageAssignmentDialog } from './ImageAssignmentDialog';
import { getPendingImagesByNewsletterId } from '@cc-saas/shared/services/image/pendingImageService';
import CircularsView from '../public/CircularsView';
import { MOCK_CATEGORIES } from '@cc-saas/shared/constants';
import { showError, appConfirm, appPrompt, appPromptEx, ProcessingIndicator } from '@/components/ui/feedback';
import { Button, btnClass, Badge, Panel, panelClass, Said, useSaid, Notice, DelayedSpinner, inputClass, areaClass } from '@/components/ui/kit';
import { publicSiteUrl } from '@/lib/siteUrl';

/**
 * 回覧板一覧から除外する号のタイトル。
 * 「関ヶ谷レポート」は記事の器（常設枠）で、管理は ReportBoard が担当する。
 * ここに出すと号ごと削除できてしまい、レポート記事が巻き添えで消えるため除外する。
 */
const EXCLUDED_NEWSLETTER_TITLES = ['関ヶ谷レポート'];

/** 回覧板として扱う号だけを取得する（レポート枠を除外） */
async function loadCircularNewsletters() {
  const all = await getNewsletters();
  return all.filter((n) => !EXCLUDED_NEWSLETTER_TITLES.includes(n.title));
}

/**
 * NewsletterListコンポーネントのProps
 */
interface NewsletterListProps {
  onEditNewsletter?: (newsletter: Newsletter & { article_count: number }) => void;
  /** PDF追加キャンセル時に戻る先のNewsletter ID */
  returnToNewsletterId?: string | null;
  /** 回覧板が 1 つもないときの「追加」（ルール 6-4: 空のときは最初の操作のボタン） */
  onCreateNew?: () => void;
}

/**
 * NewsletterListコンポーネント
 *
 * 保存された電子回覧板一覧と、選択した電子回覧板の記事を表示します。
 */
/** 登録済みPDFの1件（画面表示用） */
interface PdfEntry {
  url: string;
  label: string;
  publisher: string;
  filename: string;
  thumbnail: string;
  /** 'source'=記事のPDF版（PDF版で読む） / 'attachment'=回覧板PDF（PDFのまま載せる） */
  type: string;
}

/**
 * newsletters.source_pdf_urls（文字列 or オブジェクトの配列）を画面に出す順に並べる。
 * 「PDF版で読む」→「回覧板PDF」の順（同じ種類の中は元の順のまま）。
 * 画面の一覧・「上へ/下へ」・ドラッグはすべてこの順の番号で扱う。
 */
function toPdfEntries(raw: any[]): PdfEntry[] {
  const entries: PdfEntry[] = raw.map((e: any) => {
    const url = typeof e === 'string' ? e : e.url;
    const label = typeof e === 'string' ? '' : (e.label || '');
    const publisher = typeof e === 'string' ? '' : (e.publisher || '');
    const thumbnail = typeof e === 'string' ? '' : (e.thumbnail || '');
    const type = typeof e === 'string' ? 'source' : (e.type || 'source');
    const filename = url.split('/').pop() || 'file.pdf';
    return { url, label, publisher, thumbnail, filename, type };
  });
  entries.sort((a, b) => (a.type === 'source' ? 0 : 1) - (b.type === 'source' ? 0 : 1));
  return entries;
}

export const NewsletterList: React.FC<NewsletterListProps> = ({ onEditNewsletter, returnToNewsletterId, onCreateNew }) => {
  /** 押したボタンの横に出す知らせ（ルール 5-5。勝手に消える知らせは使わない） */
  const { said, saidOf } = useSaid();
  const [newsletters, setNewsletters] = useState<(Newsletter & { article_count: number })[]>([]);
  const [selectedNewsletter, setSelectedNewsletter] = useState<Newsletter | null>(null);
  const [articles, setArticles] = useState<Article[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingArticles, setIsLoadingArticles] = useState(false);
  const [error, setError] = useState<string | null>(null);


  // 画像切り抜きの状態
  const [showImageCrop, setShowImageCrop] = useState(false);

  // 公開版比較タブ
  const [viewingPublished, setViewingPublished] = useState(false);
  // 公開中の回覧板を、その場で直しているときの回覧板ID（「その場で直す」で確かめたもの）
  const [liveEditId, setLiveEditId] = useState<string | null>(null);
  const [publishedArticles, setPublishedArticles] = useState<Article[]>([]);

  // プレビュー
  const [showPreview, setShowPreview] = useState(false);

  // 担当者確認リンクのダイアログ（nullなら非表示）
  const [reviewLinkUrl, setReviewLinkUrl] = useState<string | null>(null);
  /** 号の予定カード（リンク記事の題名・号名付き。別の号の記事へのリンクも表示するため） */
  const [eventCards, setEventCards] = useState<AdminEventCard[]>([]);
  /**
   * 号の予定を読み込む。公開版の編集コピー（下書きで parent_id あり）のときは、公開版の号に付いた予定も一緒に出す。
   * 編集コピーは号と記事だけを複製し、予定は公開版に付いたまま（公開するときに新しい号へ付け替わる）。
   * 編集コピーの予定だけを数えると「0件」と出て、予定が消えたように見えるため（2026-11-23）
   */
  const editCopyParentId = (nl: Newsletter | null | undefined) => (nl && nl.parent_id && nl.status === 'draft' ? nl.parent_id : null);
  const reloadEventCards = async (newsletterId: string, parentId: string | null = selectedNewsletter?.id === newsletterId ? editCopyParentId(selectedNewsletter) : null) => {
    const [own, inherited] = await Promise.all([
      getAdminEventCards({ newsletterId }),
      parentId ? getAdminEventCards({ newsletterId: parentId }) : Promise.resolve([] as AdminEventCard[]),
    ]);
    // 日付順（日付未定は末尾）。同じ日は元の並びのまま
    const all = [...inherited, ...own].sort((a, b) => (a.event_date ?? '9999') < (b.event_date ?? '9999') ? -1 : (a.event_date ?? '9999') > (b.event_date ?? '9999') ? 1 : 0);
    setEventCards(all);
  };
  const [showEventExtract, setShowEventExtract] = useState(false);
  /** 編集ダイアログで開いている予定カード（予定タブ・週次配信と同じダイアログ） */
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  /** 「PDFの点検」ダイアログ（開けるか・使われているか・同封物一覧との突き合わせ） */
  const [showPdfCheck, setShowPdfCheck] = useState(false);
  const [showArticleCrop, setShowArticleCrop] = useState(false);
  /** Drive の pic フォルダから自動で入った写真（保留画像）の件数と、記事に付ける画面の表示（2026-10-27） */
  const [pendingImageCount, setPendingImageCount] = useState(0);
  const [showImageAssign, setShowImageAssign] = useState(false);
  const reloadPendingImageCount = async (newsletterId: string) => {
    try {
      const list = await getPendingImagesByNewsletterId(newsletterId, true);
      setPendingImageCount(list.length);
    } catch {
      setPendingImageCount(0);
    }
  };
  useEffect(() => {
    if (selectedNewsletter?.id) reloadPendingImageCount(selectedNewsletter.id);
    else setPendingImageCount(0);
  }, [selectedNewsletter?.id]);
  /** 記事の手動追加中（二重送信防止＋ボタン内スピナー表示） */
  const [isAddingArticle, setIsAddingArticle] = useState(false);
  /** 公開版から編集用コピーを作成中 */
  const [isDuplicating, setIsDuplicating] = useState(false);
  /** PDF関連の時間のかかる作業（サムネイル生成・削除・画像保存）の進行メッセージ（nullなら非表示） */
  const [pdfTaskMessage, setPdfTaskMessage] = useState<string | null>(null);
  /** 公開・非公開・確認依頼の送信中（二重押しを防ぎ、ボタンのアイコンを回す） */
  const [isPublishing, setIsPublishing] = useState(false);
  const [isUnpublishing, setIsUnpublishing] = useState(false);
  const [isRequestingReview, setIsRequestingReview] = useState(false);

  // 発行元リスト
  const [publisherPresets, setPublisherPresets] = useState<string[]>([]);

  /**
   * コンポーネントマウント時に電子回覧板一覧と発行元を読み込み
   */
  useEffect(() => {
    loadNewsletters();
    getPublisherNames().then(setPublisherPresets).catch(() => {});
  }, []);

  // リロード時にURLハッシュからNewsletterを復元
  useEffect(() => {
    const hash = window.location.hash.replace('#', '');
    if (hash && newsletters.length > 0 && !selectedNewsletter) {
      const target = newsletters.find(n => n.id === hash);
      if (target) handleSelectNewsletter(target);
    }
  }, [newsletters]);

  // PDF追加・バルクインポート後に戻ってきた場合、一覧を再取得して自動選択
  useEffect(() => {
    if (returnToNewsletterId && !selectedNewsletter) {
      const refresh = async () => {
        const freshList = await loadCircularNewsletters();
        setNewsletters(freshList);
        const target = freshList.find((n) => n.id === returnToNewsletterId);
        if (target) {
          handleSelectNewsletter(target);
        }
      };
      refresh();
    }
  }, [returnToNewsletterId]);

  /**
   * 電子回覧板一覧を取得
   */
  const loadNewsletters = async () => {
    setIsLoading(true);
    setError(null);
    try {
      console.log('📋 電子回覧板一覧を読み込み中…');
      const data = await loadCircularNewsletters();
      setNewsletters(data);
      console.log('✅ 電子回覧板読み込み完了:', data.length, '件');
    } catch (error: any) {
      console.error('❌ 電子回覧板読み込みエラー:', error);
      const msg = error?.message ?? '';
      const isFailedFetch = typeof msg === 'string' && msg.includes('Failed to fetch');
      const userMessage = isFailedFetch
        ? '回覧板を読み込めませんでした（接続エラー）。インターネット接続を確認して、もう一度お試しください。'
        : '回覧板を読み込めませんでした。時間をおいてもう一度お試しください。';
      setError(userMessage);
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * 電子回覧板選択時に記事を読み込み
   */
  const handleSelectNewsletter = async (newsletter: Newsletter & { article_count: number }) => {
    setSelectedNewsletter(newsletter);
    window.history.replaceState(null, '', `/admin#${newsletter.id}`);
    // 今月の流れガイドを開いた号に追従させる（replaceStateはhashchangeを発火しないため手動発火）
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    setIsLoadingArticles(true);
    setError(null);
    setViewingPublished(false);
    setPublishedArticles([]);
    try {
      console.log('📄 記事を読み込み中… 電子回覧板:', newsletter.title);
      const articleData = await getArticlesByNewsletterId(newsletter.id);
      setArticles(articleData);
      console.log('✅ 記事読み込み完了:', articleData.length, '件');

      // イベントカードも取得
      try { await reloadEventCards(newsletter.id, editCopyParentId(newsletter)); } catch { setEventCards([]); }

    } catch (error: any) {
      console.error('❌ 記事読み込みエラー:', error);
      setError('記事を読み込めませんでした。時間をおいてもう一度お試しください。');
    } finally {
      setIsLoadingArticles(false);
    }
  };

  /** ドラッグ中のPDFの位置（nullなら非ドラッグ） */
  const [dragPdfIndex, setDragPdfIndex] = useState<number | null>(null);
  /** AIで予定を取り込んだ直後か（予定タブで重複・日時の確認を促す注意を出す。×か号を離れると消える） */
  const [eventsJustImported, setEventsJustImported] = useState(false);
  /**
   * 号の画面の各欄（予定・記事一覧・登録済みPDF）を畳むか。号の全体を見渡すとき、
   * 記事が多いと下の欄まで遠いため（2026-10-26）。ブラウザごとに覚える（localStorage。読めなくても動く）
   */
  type CollapsibleSection = 'events' | 'articles' | 'pdfs';
  const [collapsed, setCollapsed] = useState<Record<CollapsibleSection, boolean>>(() => {
    const read = (key: CollapsibleSection) => {
      try {
        return localStorage.getItem(`newsletter-collapsed:${key}`) === '1';
      } catch {
        return false;
      }
    };
    return { events: read('events'), articles: read('articles'), pdfs: read('pdfs') };
  });
  const toggleCollapsed = (key: CollapsibleSection) =>
    setCollapsed((prev) => {
      const next = !prev[key];
      try {
        localStorage.setItem(`newsletter-collapsed:${key}`, next ? '1' : '0');
      } catch {
        /* 保存できなくても画面は動く */
      }
      return { ...prev, [key]: next };
    });
  /**
   * 畳める欄の見出し。左端の「＞／∨」マーク付きで、見出しごと押すと畳む／開く（2026-10-27）。
   * 畳んでいる間は「折りたたみ中」を補足の大きさで添える（2026-12-06 UI ルール 2・4-1 に合わせて塗りをやめた）。
   * canCollapse が false のとき（中身が0件）はマーク無しのただの見出し。
   */
  const collapsibleHeading = (key: CollapsibleSection, canCollapse: boolean, label: string, content: React.ReactNode) => (
    <h2 className="text-xl font-bold leading-snug text-slate-800 flex items-center gap-2 min-w-0">
      {canCollapse ? (
        <button
          type="button"
          onClick={() => toggleCollapsed(key)}
          aria-expanded={!collapsed[key]}
          data-label={label}
          className="flex min-h-11 items-center gap-2 -ml-2 px-2 rounded-md hover:bg-slate-100 text-left"
        >
          {collapsed[key] ? <ChevronRight size={20} className="shrink-0" aria-hidden /> : <ChevronDown size={20} className="shrink-0" aria-hidden />}
          {content}
          {collapsed[key] && <span className="text-sm font-normal text-slate-600">折りたたみ中</span>}
        </button>
      ) : (
        content
      )}
    </h2>
  );

  /**
   * PDFの表示順を移動して保存
   *
   * 先にローカル状態へ反映してから裏でDBに保存する
   * （1回ごとに全再取得すると遅くて「効いていない」ように見えるため）
   */
  /**
   * PDFを並べ替える。from / to は **画面に出ている順**（toPdfEntries の順。PDF版で読む → 回覧板PDF）の番号。
   * 保存する source_pdf_urls も画面の順に揃える。以前は元の配列の番号で動かしていたため、
   * 2種類が混在する号では「上へ」で別のPDFが動いて見えた（2026-10-26 修正）。
   */
  const movePdfEntry = async (from: number, to: number) => {
    if (!selectedNewsletter || from === to) return;
    const raw: any[] = [...(selectedNewsletter.source_pdf_urls || [])];
    const shown = toPdfEntries(raw);
    if (from < 0 || from >= shown.length || to < 0 || to >= shown.length) return;
    const [moved] = shown.splice(from, 1);
    shown.splice(to, 0, moved);
    const rawByUrl = new Map(raw.map((e) => [typeof e === 'string' ? e : e.url, e]));
    const entries: any[] = shown.map((p) => rawByUrl.get(p.url)).filter((e) => e !== undefined);

    setSelectedNewsletter({ ...selectedNewsletter, source_pdf_urls: entries } as any);
    setNewsletters((prev) =>
      prev.map((n) => (n.id === selectedNewsletter.id ? { ...n, source_pdf_urls: entries } : n))
    );

    try {
      const { getSupabaseClient } = await import('@cc-saas/shared/services/supabaseClient');
      const supabase = getSupabaseClient();
      if (supabase) {
        await supabase.from('newsletters').update({ source_pdf_urls: entries }).eq('id', selectedNewsletter.id);
      }
    } catch (error) {
      console.error('PDF並べ替え保存エラー:', error);
      showError('並べ替えを保存できませんでした。時間をおいてもう一度お試しください。');
    }
  };

  /**
   * 一覧に戻る
   */
  const handleBackToList = () => {
    setEventsJustImported(false);
    setSelectedNewsletter(null);
    setArticles([]);
    setError(null);
    window.history.replaceState(null, '', '/admin');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };

  // 記事・PDFを直せるか。下書きはいつでも。公開中は「その場で直す」を押したあとだけ
  // （以前は下書きだけで、少し足すにも非公開→確認依頼→承認→公開をやり直す必要があった）
  const canEdit = !!selectedNewsletter &&
    (selectedNewsletter.status === 'draft' || (selectedNewsletter.status === 'published' && liveEditId === selectedNewsletter.id));

  // PDFの発行元・サムネイルは記事本文ではない付帯情報なので、公開中でも「その場で直す」なしで直せる
  // （サムネイル差替えは元から常時出ていたが、発行元だけ隠れて「欄がない」ように見えていた）
  const canEditPdfMeta = !!selectedNewsletter;

  /**
   * 記事が更新された時の処理
   */
  const handleArticleUpdate = (articleId: string, updates: Partial<Article>) => {
    setArticles(prev =>
      prev.map(article =>
        article.id === articleId
          ? { ...article, ...updates, updated_at: new Date().toISOString() }
          : article
      )
    );
  };

  /**
   * 記事を削除する処理
   */
  const handleArticleDelete = async (articleId: string) => {
    console.log('📍 NewsletterList: handleArticleDelete開始:', articleId);

    try {
      // Supabaseから削除
      console.log('🗑️ Supabaseから記事を削除中…', articleId);
      await deleteArticle(articleId);
      console.log('✅ Supabaseから記事を削除しました');

      // ローカル状態から削除
      console.log('🗑️ ローカル状態から削除中…');
      setArticles(prev => {
        const filtered = prev.filter(article => article.id !== articleId);
        console.log('✅ ローカル状態から削除完了:', {
          削除前: prev.length,
          削除後: filtered.length
        });
        return filtered;
      });

      // Newsletterデータも再取得（PDF一覧の表示を維持するため）
      const freshList = await loadCircularNewsletters();
      setNewsletters(freshList);
      const updated = freshList.find((n) => n.id === selectedNewsletter?.id);
      if (updated) setSelectedNewsletter(updated as any);

      said('articles', '✓ 記事を削除しました');
      console.log('✅ handleArticleDelete完了');
    } catch (error: any) {
      console.error('❌ 記事削除エラー:', error);
      showError('記事を削除できませんでした。時間をおいてもう一度お試しください。');
      throw error; // エラーを再スロー
    }
  };

  /**
   * 電子回覧板を削除
   */
  const handleDeleteNewsletter = async (
    newsletter: Newsletter & { article_count: number },
    event?: React.MouseEvent
  ) => {
    // イベントのバブリングを停止（カードのクリックイベントが発火しないように）
    if (event) {
      event.stopPropagation();
    }

    // 確認ダイアログ
    const confirmed = await appConfirm({
      title: `「${newsletter.title}」を削除しますか？`,
      message: `記事数: ${newsletter.article_count}件\n記事と予定も一緒に削除します。間違えたときは「ゴミ箱」から元に戻せます。`,
      confirmLabel: '削除',
      danger: true,
    });

    if (!confirmed) return;

    try {
      console.log('🗑️ 電子回覧板を削除中…', newsletter.id);
      await deleteNewsletter(newsletter.id);
      console.log('✅ 削除完了');

      // 一覧を再読み込み
      await loadNewsletters();

      // 削除したNewsletterが選択中だった場合、一覧に戻る
      if (selectedNewsletter && selectedNewsletter.id === newsletter.id) {
        handleBackToList();
      }

      said('list', `✓ 「${newsletter.title}」を削除しました`);
    } catch (error: any) {
      console.error('❌ 削除エラー:', error);
      showError('削除できませんでした。時間をおいてもう一度お試しください。');
    }
  };

  // 記事表示モード
  if (selectedNewsletter) {
    const nl = selectedNewsletter;
    const hasPdf = !!(nl.source_pdf_urls?.length || nl.source_pdf_url);
    const isDraft = nl.status === 'draft';
    const isPublished = nl.status === 'published';
    /**
     * ボタンは共通部品（kit.tsx）を使う（UI ルール 4-1・4-2）。
     * 主ボタン: 「そのときの次の一手」1 つだけ（確認を依頼 → 公開）。
     * 副ボタン: 号の操作の中で 1 つだけ（「PDFを追加」か「編集」）。ほかは文字だけ。幅が足りなければ折り返す。
     * 文言は押しても変えない（「…しています…」で幅が動くのを防ぐ）。アイコンだけ回す。
     */

    /** 記事を手で 1 つ足す（下書き・その場で直すとき） */
    const handleAddArticle = async () => {
      const title = await appPrompt({
        title: '記事のタイトルを入力',
        placeholder: '例: 秋祭りのお知らせ',
        confirmLabel: '追加',
      });
      if (!title?.trim()) return;
      setIsAddingArticle(true);
      try {
        const newArticle = {
          organization_id: import.meta.env.VITE_DEFAULT_ORGANIZATION_ID || null,
          title: title.trim(),
          category: 'info',
          article_type: 'official' as const,
          priority: 'medium' as const,
          control_date: null,
          headline: title.trim(),
          brief: '',
          summary: '',
          content: '',
          tags: [],
          visibility: 'public' as const,
          source: '',
          attachments: [],
          display_order: articles.length,
          is_pinned: false,
          thumbnail_url: null,
        };
        await addArticlesToNewsletter(nl.id, [newArticle]);
        const articleData = await getArticlesByNewsletterId(nl.id);
        setArticles(articleData);
      } catch (err: any) { console.error('記事追加エラー:', err); showError('記事を追加できませんでした。時間をおいてもう一度お試しください。'); }
      finally { setIsAddingArticle(false); }
    };

    /** 公開中のまま、その場で直す（すぐ住民に見える） */
    const handleStartLiveEdit = async () => {
      if (!(await appConfirm({
        title: '公開中の回覧板の編集',
        message: '記事やPDFの追加・手直しが、すぐ住民向けページに出ます。担当者の確認は通りません。大きく作り直すときは「下書きを作成」を使ってください。',
        confirmLabel: '編集',
      }))) return;
      setLiveEditId(nl.id);
    };

    /** 公開版のコピーを下書きとして作る */
    const handleDuplicate = async () => {
      if (!(await appConfirm({
        title: '公開版のコピーを下書きとして作成しますか？',
        message: '公開中の内容はそのまま表示され続けます。',
        confirmLabel: '下書きを作成',
      }))) return;
      setIsDuplicating(true);
      try {
        const { newsletter: copy } = await duplicateNewsletterAsDraft(nl.id);
        const updatedList = await loadCircularNewsletters();
        setNewsletters(updatedList);
        const copyWithCount = updatedList.find((n) => n.id === copy.id);
        if (copyWithCount) {
          handleSelectNewsletter(copyWithCount);
        }
        // 作った下書きの画面に切り替わるので、知らせは出さない（ルール 1-5）
      } catch (error) {
        console.error('コピー作成エラー:', error);
        showError('コピーを作成できませんでした。時間をおいてもう一度お試しください。');
      } finally {
        setIsDuplicating(false);
      }
    };

    /** 担当者に確認を依頼する（確認待ち中はリンクの再表示だけ。トークンは変えない） */
    const handleRequestReview = async () => {
      if (nl.review_status === 'pending' && nl.review_token) {
        setReviewLinkUrl(`${publicSiteUrl()}/review/${nl.review_token}`);
        return;
      }
      if (!(await appConfirm({
        title: '担当者に確認を依頼しますか？',
        message: '確認リンクが発行されるので、LINEやメールで担当者に送ってください。',
        confirmLabel: '依頼',
      }))) return;
      setIsRequestingReview(true);
      try {
        const updated = await requestReview(nl.id);
        setSelectedNewsletter({ ...nl, ...updated } as any);
        setNewsletters((prev) => prev.map((n) => n.id === updated.id ? { ...n, ...updated } : n));
        setReviewLinkUrl(`${publicSiteUrl()}/review/${updated.review_token}`);
      } catch (error) {
        console.error('確認依頼エラー:', error);
        showError('確認依頼を作成できませんでした。時間をおいてもう一度お試しください。');
      } finally {
        setIsRequestingReview(false);
      }
    };

    /** 公開する（承認済みの下書きだけ） */
    const handlePublish = async () => {
      // 開発環境は本番と同じDBに繋がっているため、公開前に本番反映の警告を出す
      const isDev = import.meta.env.DEV;
      if (!(await appConfirm({
        title: isDev ? '⚠️ 開発環境から本番に公開されます' : `「${nl.title}」を公開しますか？`,
        message: isDev
          ? '今は開発環境ですが、本番と同じデータベースに接続しています。公開すると本番サイトにも即反映されます。本当に公開しますか？'
          : '公開すると住民に表示されます。',
        confirmLabel: isDev ? '本番に公開' : '公開',
        danger: isDev,
      }))) return;
      setIsPublishing(true);
      try {
        const updated = await publishNewsletter(nl.id);
        setSelectedNewsletter({ ...nl, ...updated } as any);
        setNewsletters((prev) => prev.map((n) => n.id === updated.id ? { ...n, ...updated } : n));
        said('publish', '✓ 公開しました。住民向けページに表示されています。');
      } catch (error) {
        console.error('公開エラー:', error);
        showError('公開できませんでした。時間をおいてもう一度お試しください。');
      } finally {
        setIsPublishing(false);
      }
    };

    /** 非公開にする */
    const handleUnpublish = async () => {
      if (!(await appConfirm({
        title: `「${nl.title}」を非公開にしますか？`,
        message: '住民に表示されなくなります。',
        confirmLabel: '非公開にする',
      }))) return;
      setIsUnpublishing(true);
      try {
        const updated = await unpublishNewsletter(nl.id);
        setSelectedNewsletter({ ...nl, ...updated } as any);
        setNewsletters((prev) => prev.map((n) => n.id === updated.id ? { ...n, ...updated } : n));
        said('publish', '✓ 非公開にしました。住民向けページには表示されません。');
      } catch (error) {
        console.error('非公開エラー:', error);
        showError('非公開にできませんでした。時間をおいてもう一度お試しください。');
      } finally {
        setIsUnpublishing(false);
      }
    };

    /** 上段右に出す「次の一手」。下書き: 確認を依頼 → 承認後: 公開。公開中: 非公開にする（控えめ・文字だけ） */
    const primaryAction = (() => {
      if (isDraft && nl.review_status === 'approved') {
        return (
          <Button
            variant="primary"
            busy={isPublishing}
            icon={<Globe size={16} aria-hidden />}
            onClick={() => {
              // 記事が無いときは押したところで理由を伝える（ボタンは無効にしない。ルール 4-4）
              if (articles.length === 0) {
                said('publish', '記事が1つもないため公開できません。記事を追加してください。');
                return;
              }
              said('publish', null);
              handlePublish();
            }}
          >
            公開
          </Button>
        );
      }
      if (isDraft) {
        const label = nl.review_status === 'pending' ? '確認リンクを表示'
          : nl.review_status === 'changes_requested' ? '再度確認を依頼'
          : '確認を依頼';
        return (
          <Button
            variant="primary"
            busy={isRequestingReview}
            icon={<ClipboardCheck size={16} aria-hidden />}
            onClick={() => {
              if (articles.length === 0) {
                said('publish', '記事が1つもないため依頼できません。記事を追加してください。');
                return;
              }
              said('publish', null);
              handleRequestReview();
            }}
          >
            {label}
          </Button>
        );
      }
      if (isPublished) {
        return (
          <Button variant="text" busy={isUnpublishing} icon={<EyeOff size={16} aria-hidden />} onClick={handleUnpublish}>
            非公開にする
          </Button>
        );
      }
      return null;
    })();

    /** 号の状態の札。1 つの号に札は 1 枚（ルール 4-5）。確認の状態は下書きのときだけあるので、あれば下書きの代わりに出す */
    const statusBadge = isPublished ? <Badge tone="green">公開中</Badge>
      : isDraft && nl.review_status === 'approved' ? <Badge tone="green">承認済み</Badge>
      : isDraft && nl.review_status === 'pending' ? <Badge tone="blue">確認待ち</Badge>
      : isDraft && nl.review_status ? <Badge tone="yellow">修正依頼</Badge>
      : isDraft ? <Badge tone="grey">下書き</Badge>
      : <Badge tone="grey">アーカイブ</Badge>;

    return (
      <div className="space-y-6">
        {/* 一覧へ戻る */}
        <Button variant="text" icon={<ArrowLeft size={16} aria-hidden />} onClick={handleBackToList}>
          一覧に戻る
        </Button>

        {/* 回覧板の名前・状態と操作。右上は「そのときの次の一手」1つだけ。下段は副 1 つと文字だけのボタン（折り返し可） */}
        <section className={panelClass}>
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-bold leading-snug text-slate-800">{nl.title}</h2>
                {statusBadge}
                {nl.parent_id && isDraft && <span className="text-sm text-slate-600">編集版</span>}
              </div>
              <div className="flex items-center gap-4 text-sm text-slate-600 mt-2 flex-wrap">
                <span className="flex items-center gap-1">
                  <Calendar size={16} aria-hidden />
                  {new Date(nl.created_at).toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' })}
                </span>
                <span className="flex items-center gap-1">
                  <FileText size={16} aria-hidden />
                  {articles.length}件の記事
                </span>
                <span className="flex items-center gap-1">
                  <FileText size={16} aria-hidden />
                  {nl.source_pdf_urls?.length || 0}件のPDF
                </span>
              </div>
            </div>
            {primaryAction && (
              <div className="flex flex-col gap-2 md:items-end">
                {primaryAction}
                <Said text={saidOf('publish')} />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap mt-4 pt-4 border-t border-slate-200">
            {onEditNewsletter && canEdit && (
              <Button icon={<Edit size={16} aria-hidden />} onClick={() => onEditNewsletter(nl as Newsletter & { article_count: number })}>
                PDFを追加
              </Button>
            )}
            {isPublished && liveEditId !== nl.id && (
              <Button icon={<Pencil size={16} aria-hidden />} onClick={handleStartLiveEdit}>
                編集
              </Button>
            )}
            {canEdit && (
              <Button variant="text" busy={isAddingArticle} icon={<Plus size={16} aria-hidden />} onClick={handleAddArticle}>
                記事を追加
              </Button>
            )}
            {hasPdf && canEdit && (
              <Button variant="text" icon={<Scissors size={16} aria-hidden />} onClick={() => setShowArticleCrop(true)}>
                PDFの切り抜き
              </Button>
            )}
            {pendingImageCount > 0 && canEdit && (
              <Button variant="text" onClick={() => setShowImageAssign(true)}>
                写真を付ける
                <Badge tone="blue">Drive {pendingImageCount}枚</Badge>
              </Button>
            )}
            {isPublished && (
              <Button variant="text" busy={isDuplicating} icon={<Copy size={16} aria-hidden />} onClick={handleDuplicate}>
                下書きを作成
              </Button>
            )}
            <Button variant="text" icon={<Smartphone size={16} aria-hidden />} onClick={() => setShowPreview(true)}>
              住民の画面で見る
            </Button>
            <Button
              variant="text"
              className="ml-auto text-slate-700"
              icon={<Trash2 size={16} aria-hidden />}
              onClick={() => handleDeleteNewsletter(nl as Newsletter & { article_count: number })}
            >
              削除
            </Button>
          </div>
          {/* マウスを乗せたときだけ出ていた説明を、いつも見える 1 文にした（ルール 7-6） */}
          {isPublished && liveEditId !== nl.id && (
            <p className="mt-2 text-sm text-slate-600">「編集」は公開中のまま直します（すぐ住民に見えます）。大きく直すときは「下書きを作成」を使います。</p>
          )}
          {pendingImageCount > 0 && canEdit && (
            <p className="mt-2 text-sm text-slate-600">Google Drive の pic フォルダから入った写真が {pendingImageCount} 枚あります。「写真を付ける」で記事に付けます。</p>
          )}
        </section>

        {/* まだ確認を依頼していないとき（ここが抜けていて、公開ボタンが押せない理由が分からなかった） */}
        {selectedNewsletter.status === 'draft' && !selectedNewsletter.review_status && (
          <Notice tone="info" className="flex items-start gap-2">
            <ClipboardCheck size={16} className="mt-1 shrink-0" aria-hidden />
            <div>
              <p className="font-bold">
                {articles.length === 0 ? '記事はありません。' : '公開するには、担当者の確認が必要です。'}
              </p>
              <p className="mt-1">
                {articles.length === 0
                  ? '「PDFを追加」か「記事を追加」で記事を入れると、確認の依頼と公開ができます。'
                  : '「確認を依頼」で出る確認リンクを担当者に送り、承認されると「公開」に変わります。'}
              </p>
            </div>
          </Notice>
        )}

        {/* 担当者確認の状況バナー（下書きのみ） */}
        {selectedNewsletter.status === 'draft' && selectedNewsletter.review_status === 'pending' && (
          <Notice tone="info" className="flex items-start gap-2">
            <ClipboardCheck size={16} className="mt-1 shrink-0" aria-hidden />
            <div>
              <p className="font-bold">担当者の確認待ち</p>
              <p className="mt-1">
                まだ送っていなければ、「確認リンクを表示」から LINE で担当者に送ってください。承認されると「公開」に変わります。
              </p>
              <Button
                variant="text"
                className="-ml-2 mt-1"
                onClick={async () => {
                  if (!(await appConfirm({
                    title: '確認依頼を取り消しますか？',
                    message: '送ったリンクは無効になります。',
                    confirmLabel: '取り消す',
                  }))) return;
                  try {
                    const updated = await cancelReview(selectedNewsletter.id);
                    setSelectedNewsletter({ ...selectedNewsletter, ...updated } as any);
                    setNewsletters((prev) => prev.map((n) => n.id === updated.id ? { ...n, ...updated } : n));
                  } catch (error) {
                    console.error('取り下げエラー:', error);
                    showError('確認依頼を取り消せませんでした。時間をおいてもう一度お試しください。');
                  }
                }}
              >
                確認依頼を取り消す
              </Button>
            </div>
          </Notice>
        )}
        {selectedNewsletter.status === 'draft' && selectedNewsletter.review_status === 'approved' && (
          <Notice tone="ok" className="flex items-start gap-2">
            <CheckCircle2 size={16} className="mt-1 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="font-bold">
                承認済み
                {selectedNewsletter.reviewer_name ? `（${selectedNewsletter.reviewer_name}さん）` : ''}
                {selectedNewsletter.reviewed_at ? ` ・ ${new Date(selectedNewsletter.reviewed_at).toLocaleString('ja-JP')}` : ''}
              </p>
              <p className="mt-1">「公開」から公開できます。</p>
              {selectedNewsletter.review_comment && (
                <p className="mt-2 p-2 bg-white rounded-md whitespace-pre-wrap text-slate-800">{selectedNewsletter.review_comment}</p>
              )}
            </div>
          </Notice>
        )}
        {selectedNewsletter.status === 'draft' && selectedNewsletter.review_status === 'changes_requested' && (
          <Notice tone="warn" className="flex items-start gap-2">
            <MessageSquareWarning size={16} className="mt-1 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="font-bold">
                修正依頼
                {selectedNewsletter.reviewer_name ? `（${selectedNewsletter.reviewer_name}さん）` : ''}
                {selectedNewsletter.reviewed_at ? ` ・ ${new Date(selectedNewsletter.reviewed_at).toLocaleString('ja-JP')}` : ''}
              </p>
              {selectedNewsletter.review_comment && (
                <p className="mt-2 p-2 bg-white rounded-md whitespace-pre-wrap text-slate-800">{selectedNewsletter.review_comment}</p>
              )}
              <p className="mt-2">修正が終わったら「再度確認を依頼」で新しいリンクを送ってください。</p>
            </div>
          </Notice>
        )}

        {/* 公開中のまま編集しているときの知らせ */}
        {selectedNewsletter.status === 'published' && liveEditId === selectedNewsletter.id && (
          <Notice tone="warn" className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
            <div>
              <p className="font-bold flex items-center gap-2"><Pencil size={16} aria-hidden />公開中の回覧板を編集中</p>
              <p className="mt-1">記事やPDFの追加・手直しは、保存したときにすぐ住民向けページに出ます。</p>
            </div>
            <Button className="shrink-0" onClick={() => setLiveEditId(null)}>
              編集を終了
            </Button>
          </Notice>
        )}

        {/* 編集コピーバナー */}
        {selectedNewsletter.parent_id && selectedNewsletter.status === 'draft' && (
          <Notice tone="info">
            <p className="font-bold flex items-center gap-2">
              <Edit size={16} aria-hidden />
              公開版の編集コピー
            </p>
            <p className="mt-1">
              公開中の内容は変更されません。編集が終わったら「公開」で差し替えてください。
            </p>

            {/* 編集中 / 公開版 タブ（同じ号の見方の切り替え。ルール 6-1） */}
            <div className="flex gap-2 mt-2 flex-wrap" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={!viewingPublished}
                onClick={() => setViewingPublished(false)}
                className={`min-h-11 px-4 rounded-md border text-base transition ${
                  !viewingPublished
                    ? 'border-primary-600 bg-primary-50 font-bold text-primary-800'
                    : 'border-slate-400 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                編集中の内容
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewingPublished}
                onClick={async () => {
                  if (publishedArticles.length === 0 && selectedNewsletter.parent_id) {
                    try {
                      const pubArticles = await getArticlesByNewsletterId(selectedNewsletter.parent_id);
                      setPublishedArticles(pubArticles);
                    } catch (err) {
                      console.error('公開版記事の取得エラー:', err);
                    }
                  }
                  setViewingPublished(true);
                }}
                className={`min-h-11 px-4 rounded-md border text-base transition ${
                  viewingPublished
                    ? 'border-primary-600 bg-primary-50 font-bold text-primary-800'
                    : 'border-slate-400 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                現在の公開版
              </button>
            </div>
          </Notice>
        )}

        {/* エラー表示 */}
        {error && (
          <Notice tone="error" className="flex items-start gap-2">
            <AlertCircle size={16} className="mt-1 shrink-0" aria-hidden />
            <p>{error}</p>
          </Notice>
        )}

        {/* イベントカード管理 */}
        <section className={panelClass}>
          <div className="mb-4 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            {collapsibleHeading('events', eventCards.length > 0, '予定', <>今後の予定（{eventCards.length}件）</>)}
            {/* イベントカードは予定情報のメンテナンスなので公開後も編集可能 */}
            <div className="flex items-center gap-2 flex-wrap">
              <Said text={saidOf('events')} />
              <Button
                icon={<Sparkles size={16} aria-hidden />}
                onClick={() => {
                  // 記事もPDFも無いときは押したところで理由を伝える（ボタンは無効にしない。ルール 4-4）
                  if (articles.length === 0 && !((selectedNewsletter.source_pdf_urls?.length || 0) > 0 || selectedNewsletter.source_pdf_url)) {
                    said('events', '記事かPDFを追加すると、予定を抽出できます。');
                    return;
                  }
                  said('events', null);
                  setShowEventExtract(true);
                }}
              >
                AIで抽出
              </Button>
              <Button
                variant="text"
                icon={<Plus size={16} aria-hidden />}
                onClick={async () => {
                  // 名前だけ聞いて作り、日付・時間・場所などは予定タブと同じ編集ダイアログで入れる（B4）
                  const title = await appPrompt({
                    title: '予定の名前を入力',
                    message: '次の画面で、日付（カレンダーから選べます）・時間・場所・主催などを入れます。',
                    placeholder: '例: 秋祭り',
                    confirmLabel: '次へ',
                  });
                  if (!title?.trim()) return;
                  try {
                    const card = await addEventCard({
                      newsletter_id: selectedNewsletter.id,
                      title: title.trim(),
                      event_date: null,
                      event_time: null,
                      event_location: null,
                      linked_article_id: null,
                      display_order: eventCards.length,
                    });
                    await reloadEventCards(selectedNewsletter.id);
                    setEditingCardId(card.id);
                  } catch (error) { console.error('イベント追加エラー:', error); showError('予定を追加できませんでした。時間をおいてもう一度お試しください。'); }
                }}
              >
                追加
              </Button>
            </div>
          </div>
          {/* 編集コピーでは公開版の予定を出している。その説明 */}
          {editCopyParentId(selectedNewsletter) && (() => {
            const inheritedCount = eventCards.filter((c) => c.newsletter_id !== selectedNewsletter.id).length;
            const ownCount = eventCards.length - inheritedCount;
            return (
              <Notice tone="info" className="mb-4">
                公開中の号の予定 {inheritedCount}件を表示しています。「公開」で差し替えると、そのまま新しい号に引き継がれます（入れ直しは不要です）。
                ここで予定を編集すると、すぐ住民向けページに出ます。
                {ownCount > 0 && ` この編集コピーで追加した予定が ${ownCount}件あります（「編集コピー」の札。公開するまで住民向けページには出ません）。`}
              </Notice>
            );
          })()}
          {/* AIで予定を取り込んだ直後の注意: 別の号との重複・日時の間違いは予定タブで確かめる */}
          {eventsJustImported && (
            <Notice tone="warn" className="mb-4 flex flex-col gap-2 md:flex-row md:items-start">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <AlertCircle size={16} className="mt-1 shrink-0" aria-hidden />
                <div className="min-w-0">
                  <p className="font-bold">予定を取り込みました。「予定」の画面で確認してください。</p>
                  <p className="mt-1">
                    前の号（行事予定表など）と二重になっていないか、日付・時間が紙面と合っているかを見てください。二重なら片方を削除します（ゴミ箱から戻せます）。
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a href="/admin?mode=events" className={btnClass('secondary')}>
                  予定を開く
                </a>
                <Button variant="text" className="w-11 px-0" aria-label="閉じる" onClick={() => setEventsJustImported(false)}>
                  <X size={16} aria-hidden />
                </Button>
              </div>
            </Notice>
          )}
          {showEventExtract && selectedNewsletter && (
            <EventCandidateDialog
              newsletter={selectedNewsletter}
              articles={articles}
              existingCards={eventCards}
              onRegistered={async () => {
                try {
                  await reloadEventCards(selectedNewsletter.id);
                } catch { /* 再取得失敗時は既存表示を維持 */ }
                setEventsJustImported(true);
              }}
              onClose={() => setShowEventExtract(false)}
            />
          )}
          {editingCardId && (
            <EventCardEditDialog
              cardId={editingCardId}
              onClose={() => setEditingCardId(null)}
              onChanged={() => reloadEventCards(selectedNewsletter.id).catch(() => {})}
            />
          )}
          {collapsed.events && eventCards.length > 0 ? null : (
            <>
          {eventCards.length === 0 ? (
            <p className="text-base text-slate-600">予定はありません。</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {eventCards.map((card) => {
                const linkedArticle = card.linked_article;
                /** リンク記事が別の号の記事なら、その号名を添える */
                const linkedFrom = linkedArticle && linkedArticle.newsletter_id !== card.newsletter_id ? card.linked_article_newsletter_title : null;
                return (
                  <div key={card.id} className="flex min-w-0 flex-col gap-1 rounded-md bg-slate-100 p-2">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-sm font-bold text-primary-700 shrink-0">{card.event_date || '日付未定'}</span>
                      {card.event_time && <span className="text-sm text-slate-600 shrink-0">{card.event_time}</span>}
                      {editCopyParentId(selectedNewsletter) && card.newsletter_id === selectedNewsletter.id && (
                        <Badge tone="blue">編集コピー</Badge>
                      )}
                    </div>
                    <p className="text-base font-bold text-slate-800 break-words">{card.title}</p>
                    {(card.event_location || card.organizer) && (
                      <p className="text-sm text-slate-600 truncate">
                        {card.event_location && `📍 ${card.event_location}`}
                        {card.event_location && card.organizer && '　'}
                        {card.organizer && `🏛 ${card.organizer}`}
                      </p>
                    )}
                    {card.description && (
                      <p className="text-sm text-slate-600 line-clamp-2">
                        {card.weekly_topic ? '⭐ ' : ''}{card.description}
                      </p>
                    )}
                    {card.digest_exclude && (
                      <p className="text-sm text-slate-600">週次配信に載せない（カレンダーには載せる）</p>
                    )}
                    {linkedArticle && (
                      <p className="text-sm text-slate-700 flex items-center gap-1 min-w-0">
                        <span className="truncate">🔗 {linkedArticle.title}</span>
                        {linkedFrom && <span className="shrink-0 text-slate-600">（{linkedFrom}）</span>}
                      </p>
                    )}
                    {/* 行の操作は 3 つまで・文字だけ（ルール 4-2）。マウスを乗せなくても見えるようにした（ルール 7-6） */}
                    <div className="flex flex-wrap items-center gap-2">
                      {linkedArticle ? (
                        <Button
                          variant="text"
                          onClick={async () => {
                            if (!(await appConfirm({
                              title: `「${card.title}」の記事リンクを解除しますか？`,
                              message: '読者側の「詳しく読む」表示が消えます。',
                              confirmLabel: '解除',
                            }))) return;
                            await updateEventCard(card.id, { linked_article_id: null });
                            await reloadEventCards(selectedNewsletter.id);
                          }}
                        >
                          リンクを解除
                        </Button>
                      ) : (
                        <Button variant="text" onClick={() => setEditingCardId(card.id)}>
                          記事をリンク
                        </Button>
                      )}
                      <Button variant="text" icon={<Edit size={16} aria-hidden />} onClick={() => setEditingCardId(card.id)}>
                        編集
                      </Button>
                      <Button
                        variant="text"
                        className="text-slate-700"
                        icon={<Trash2 size={16} aria-hidden />}
                        onClick={async () => {
                          if (!(await appConfirm({
                            title: `「${card.title}」を削除しますか？`,
                            confirmLabel: '削除',
                            danger: true,
                          }))) return;
                          await deleteEventCard(card.id);
                          await reloadEventCards(selectedNewsletter.id);
                        }}
                      >
                        削除
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
            </>
          )}
        </section>

        {/* 公開版プレビュー表示中 */}
        {viewingPublished && (
          <Notice tone="ok" className="flex items-center gap-2">
            <Globe size={16} className="shrink-0" aria-hidden />
            <span>現在公開中の記事を表示しています（読み取り専用）</span>
          </Notice>
        )}

        {/* 記事一覧の見出し（「畳む」で一覧を隠し、下の「登録済みPDF」にすぐ行けるようにする） */}
        {(() => {
          const count = viewingPublished ? publishedArticles.length : articles.length;
          // 「今後の予定」「登録済みPDF」と同じパネルに入れる（見出しだけ地の上にあると、そこだけ凹んで見えた。2026-10-27）。
          // 記事の一覧（ArticleList）は自前の枠を持つので、枠が二重にならないようパネルの外に置く。空・読み込み中・失敗の表示はパネルの中
          const showList = !(collapsed.articles && count > 0);
          return (
            <section className={panelClass}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {collapsibleHeading('articles', count > 0, '記事一覧', <><FileText size={20} aria-hidden />記事一覧（{count}件）</>)}
                <Said text={saidOf('articles')} />
              </div>
              {showList && isLoadingArticles && (
                <div className="mt-4"><DelayedSpinner label="記事を読み込み中…" /></div>
              )}
              {showList && !isLoadingArticles && viewingPublished && publishedArticles.length === 0 && (
                <p className="mt-4 text-base text-slate-600">公開版の記事を読み込めませんでした。少し待ってから「現在の公開版」をもう一度押してください。</p>
              )}
              {showList && !isLoadingArticles && !viewingPublished && articles.length === 0 && !selectedNewsletter.source_pdf_urls?.length && !selectedNewsletter.source_pdf_url && (
                <p className="mt-4 text-base text-slate-600">記事はありません。</p>
              )}
            </section>
          );
        })()}
        {/* 記事一覧 */}
        {collapsed.articles && (viewingPublished ? publishedArticles.length : articles.length) > 0 ? null : isLoadingArticles ? null : viewingPublished ? (
          publishedArticles.length > 0 ? (
            <ArticleList
              articles={publishedArticles}
              categories={MOCK_CATEGORIES}
            />
          ) : null
        ) : articles.length > 0 ? (
          <ArticleList
            articles={articles}
            categories={MOCK_CATEGORIES}
            onArticleUpdate={canEdit ? handleArticleUpdate : undefined}
            onArticleDelete={canEdit ? handleArticleDelete : undefined}
            enableDragAndDrop={canEdit}
            onArticlesReorder={canEdit ? (reordered) => setArticles(reordered) : undefined}
            availablePdfs={selectedNewsletter.source_pdf_urls?.map((p: any) => ({ url: p.url, label: p.label || 'PDF' }))}
          />
        ) : null}

        {/* 登録済みPDF一覧（画面の順は toPdfEntries。並べ替え・タグもこの順の番号で扱う） */}
        {(() => {
          const pdfEntries = toPdfEntries(selectedNewsletter.source_pdf_urls || []);
          const sourcePdfs = pdfEntries.filter(p => p.type === 'source');
          const attachPdfs = pdfEntries.filter(p => p.type !== 'source');
          if (pdfEntries.length === 0) return null;

          return (
            <section className={panelClass}>
              <div className="mb-4 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                {collapsibleHeading('pdfs', true, 'PDF一覧', <><FileText size={20} aria-hidden />登録済みPDF（{pdfEntries.length}件）</>)}
                <div className="flex items-center gap-2 flex-wrap">
                <Said text={saidOf('pdfs')} />
                {showPdfCheck && (
                  <PdfCheckDialog
                    newsletterId={selectedNewsletter.id}
                    newsletterTitle={selectedNewsletter.title}
                    pdfs={pdfEntries.map((p) => ({ url: p.url, label: p.label || p.filename }))}
                    onClose={() => setShowPdfCheck(false)}
                  />
                )}
                <Button icon={<ClipboardCheck size={16} aria-hidden />} onClick={() => setShowPdfCheck(true)}>
                  PDFの点検
                </Button>
                {pdfEntries.length > 0 && (
                  <Button
                    variant="text"
                    onClick={async () => {
                      said('pdfs', null);
                      setPdfTaskMessage('サムネイル画像の作成準備をしています…');
                      try {
                      const pdfjsLib = await import('pdfjs-dist');
                      const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
                      pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
                      const { uploadImage } = await import('@cc-saas/shared/services/data/storageService');
                      const { getSupabaseClient } = await import('@cc-saas/shared/services/supabaseClient');

                      let count = 0;
                      const entries: any[] = [...(selectedNewsletter.source_pdf_urls || [])];
                      for (let i = 0; i < entries.length; i++) {
                        setPdfTaskMessage(`PDFの表紙からサムネイル画像を作っています…（${i + 1}件目 / 全${entries.length}件）`);
                        const entry = entries[i];
                        const url = typeof entry === 'string' ? entry : entry.url;
                        // 全件再生成（既存サムネイルも上書き）
                        try {
                          const res = await fetch(url);
                          const buf = await res.arrayBuffer();
                          const doc = await pdfjsLib.getDocument({
                            data: buf,
                            ...PDFJS_DOC_OPTIONS,
                          }).promise;
                          const page = await doc.getPage(1);
                          const vp = page.getViewport({ scale: 2.0 });
                          const canvas = document.createElement('canvas');
                          canvas.width = vp.width; canvas.height = vp.height;
                          const ctx = canvas.getContext('2d')!;
                          // JPEG保存のため下地を白で塗る（透過部分が黒くなるのを防ぐ）
                          ctx.fillStyle = '#ffffff';
                          ctx.fillRect(0, 0, canvas.width, canvas.height);
                          await page.render({ canvasContext: ctx, viewport: vp, canvas } as any).promise;
                          const blob = await new Promise<Blob>(r => canvas.toBlob(b => r(b!), 'image/jpeg', 0.9));
                          doc.destroy();
                          const thumbFile = new File([blob], `thumb-${Date.now()}.jpg`, { type: 'image/jpeg' });
                          const result = await uploadImage(thumbFile);
                          entries[i] = { ...(typeof entry === 'string' ? { url: entry, label: '' } : entry), thumbnail: result.url };
                          count++;
                        } catch (e) {
                          console.warn('サムネイル生成スキップ:', url, e);
                          entries[i] = { ...(typeof entry === 'string' ? { url: entry, label: '' } : entry), thumbnail: 'failed' };
                        }
                      }
                      // DB更新
                      const supabase = getSupabaseClient();
                      if (supabase) {
                        await supabase.from('newsletters').update({ source_pdf_urls: entries }).eq('id', selectedNewsletter.id);
                      }
                      const freshList = await loadCircularNewsletters();
                      setNewsletters(freshList);
                      const updated = freshList.find(n => n.id === selectedNewsletter.id);
                      if (updated) setSelectedNewsletter(updated as any);
                      const failed = entries.filter((e: any) => e.thumbnail === 'failed').length;
                      said('pdfs', failed > 0
                        ? `${count}件のサムネイルを作成しました。${failed}件は自動で作れなかったので、「サムネイルを追加」から画像を登録してください。`
                        : `✓ ${count}件のサムネイルを作成しました`);
                      } finally {
                        setPdfTaskMessage(null);
                      }
                    }}
                    disabled={pdfTaskMessage !== null}
                  >
                    サムネイルを作成
                  </Button>
                )}
                {canEdit && pdfEntries.length > 1 && (
                  <Button
                    variant="text"
                    className="text-slate-700"
                    onClick={async () => {
                      if (!(await appConfirm({
                        title: `${pdfEntries.length}件のPDFをすべて削除しますか？`,
                        confirmLabel: '削除',
                        danger: true,
                      }))) return;
                      setPdfTaskMessage(`${pdfEntries.length}件のPDFを削除しています…`);
                      try {
                        for (const pdf of pdfEntries) {
                          await removePdfUrlFromNewsletter(selectedNewsletter.id, pdf.url);
                        }
                        const freshList = await loadCircularNewsletters();
                        setNewsletters(freshList);
                        const updated = freshList.find((n) => n.id === selectedNewsletter.id);
                        if (updated) setSelectedNewsletter(updated as any);
                      } catch (error) { console.error('PDF一括削除エラー:', error); showError('削除できませんでした。時間をおいてもう一度お試しください。'); }
                      finally { setPdfTaskMessage(null); }
                    }}
                    disabled={pdfTaskMessage !== null}
                  >
                    すべて削除
                  </Button>
                )}
                </div>
              </div>
              {collapsed.pdfs ? null : (
                <>
              {/* サムネイル生成・削除など時間のかかる作業の進行表示 */}
              {pdfTaskMessage && (
                <div className="mb-4">
                  <ProcessingIndicator
                    label={pdfTaskMessage}
                    sublabel="このままお待ちください。画面を閉じたり移動したりしないでください。"
                  />
                </div>
              )}
              {sourcePdfs.length > 0 && <h3 className="text-base font-bold text-slate-800 mb-2">記事をPDF版で読む（{sourcePdfs.length}件）</h3>}
              <div>
                {pdfEntries.map((pdf, i) => (
                  <React.Fragment key={`pdf-${i}`}>
                  {/* 回覧板PDFセクションヘッダー */}
                  {pdf.type !== 'source' && (i === 0 || pdfEntries[i - 1]?.type === 'source') && (
                    <h3 className={`text-base font-bold text-slate-800 mb-2 ${i === 0 ? '' : 'mt-6'}`}>回覧板PDF（{attachPdfs.length}件）</h3>
                  )}
                  <div
                    draggable={canEdit}
                    onDragStart={() => setDragPdfIndex(i)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragPdfIndex !== null) movePdfEntry(dragPdfIndex, i);
                      setDragPdfIndex(null);
                    }}
                    onDragEnd={() => setDragPdfIndex(null)}
                    className={`flex flex-col gap-2 border-t border-slate-200 py-2 md:flex-row md:items-start md:justify-between transition ${
                      dragPdfIndex === i ? 'opacity-50 ring-2 ring-primary-300' : ''
                    }`}
                  >
                    <div className="flex items-start gap-2 flex-1 min-w-0">
                      {canEdit && (
                        <GripVertical
                          size={16}
                          className="text-slate-400 cursor-grab shrink-0 mt-1"
                          aria-label="ドラッグで並べ替え"
                        />
                      )}
                      <a href={pdf.url} target="_blank" rel="noopener noreferrer" className="shrink-0">
                        {pdf.thumbnail && pdf.thumbnail !== 'failed' ? (
                          <img src={pdf.thumbnail} alt="" className="w-10 h-14 object-cover rounded-md border border-slate-200" />
                        ) : (
                          <FileText size={20} className="text-primary-600 mt-1" aria-hidden />
                        )}
                      </a>
                      <div className="min-w-0 flex-1">
                        {/* 表示名（編集できるときは押すと名前を編集。「クリックして編集」の吹き出しの代わりに鉛筆の印を見せる。ルール 7-6） */}
                        <button
                          type="button"
                          disabled={!canEdit}
                          className={`flex min-h-11 max-w-full items-center gap-2 text-left text-base font-bold text-slate-800 ${
                            canEdit ? 'hover:text-primary-700' : 'cursor-default'
                          }`}
                          onClick={async () => {
                            if (!canEdit) return;
                            const newLabel = await appPrompt({
                              title: 'PDFの表示名を編集',
                              defaultValue: pdf.label || pdf.filename,
                              confirmLabel: '保存',
                            });
                            if (newLabel === null || newLabel === pdf.label) return;
                            updatePdfLabel(selectedNewsletter.id, pdf.url, newLabel).then((updated) => {
                              setSelectedNewsletter({ ...selectedNewsletter, ...updated } as any);
                              setNewsletters((prev) => prev.map((n) => n.id === updated.id ? { ...n, ...updated } : n));
                            }).catch((error) => { console.error('ラベル更新エラー:', error); showError('ラベルを更新できませんでした。時間をおいてもう一度お試しください。'); });
                          }}
                        >
                          <span className="min-w-0 truncate">{pdf.label || pdf.filename}</span>
                          {canEdit && <Pencil size={16} className="shrink-0 text-slate-500" aria-label="名前を編集" />}
                        </button>
                        {/* 発行元（PDFの付帯情報なので公開中でも編集できる） */}
                        <button
                          type="button"
                          disabled={!canEditPdfMeta}
                          className={`flex max-w-full items-center gap-1 text-left text-sm ${
                            canEditPdfMeta ? (pdf.publisher ? 'text-slate-600 hover:text-primary-700' : 'text-primary-700 hover:underline') : 'text-slate-600 cursor-default'
                          }`}
                          onClick={async () => {
                            if (!canEditPdfMeta) return;
                            const result = await appPromptEx({
                              title: '発行元を選択',
                              message: 'タップして選ぶか、下の欄に入力してください',
                              choices: publisherPresets,
                              defaultValue: pdf.publisher,
                              confirmLabel: '保存',
                              // 選択肢に無い名前を入れたときだけ出す。チェックすると団体マスタに「発行元として使う」で登録され、次から選択肢とAIの候補に出る
                              checkbox: { label: 'マスタにも追加（次から選択肢に出ます）', onlyForNewValue: true },
                            });
                            if (result === null) return;
                            const newPublisher = result.value.trim();
                            if (result.checked && newPublisher) {
                              try {
                                await addPublisher(newPublisher);
                                setPublisherPresets(await getPublisherNames());
                                said('pdfs', `✓ 「${newPublisher}」をマスタに登録しました`);
                              } catch (error) {
                                console.error('発行元マスタ登録エラー:', error);
                                showError('マスタに登録できませんでした（発行元の設定は続けます）。マスタタブから登録してください。');
                              }
                            }
                            updatePdfLabel(selectedNewsletter.id, pdf.url, pdf.label, newPublisher).then((updated) => {
                              setSelectedNewsletter({ ...selectedNewsletter, ...updated } as any);
                              setNewsletters((prev) => prev.map((n) => n.id === updated.id ? { ...n, ...updated } : n));
                            }).catch((error) => { console.error('発行元更新エラー:', error); showError('発行元を更新できませんでした。時間をおいてもう一度お試しください。'); });
                          }}
                        >
                          <span className="min-w-0 truncate">{pdf.publisher ? `📍 ${pdf.publisher}` : (canEditPdfMeta ? '発行元を設定' : '')}</span>
                          {canEditPdfMeta && pdf.publisher && <Pencil size={16} className="shrink-0" aria-label="発行元を編集" />}
                        </button>
                        <div className="flex flex-wrap items-center gap-2">
                        {(
                          <label className={btnClass('text', 'cursor-pointer -ml-2')}>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                setPdfTaskMessage('サムネイル画像を保存しています…');
                                try {
                                  const { uploadImage } = await import('@cc-saas/shared/services/data/storageService');
                                  const { getSupabaseClient } = await import('@cc-saas/shared/services/supabaseClient');
                                  const result = await uploadImage(file);
                                  const entries: any[] = [...(selectedNewsletter.source_pdf_urls || [])];
                                  const idx = entries.findIndex((en: any) => (typeof en === 'string' ? en : en.url) === pdf.url);
                                  if (idx >= 0) entries[idx] = { ...entries[idx], thumbnail: result.url };
                                  const supabase = getSupabaseClient();
                                  if (supabase) await supabase.from('newsletters').update({ source_pdf_urls: entries }).eq('id', selectedNewsletter.id);
                                  const freshList = await loadCircularNewsletters();
                                  setNewsletters(freshList);
                                  const updated = freshList.find(n => n.id === selectedNewsletter.id);
                                  if (updated) setSelectedNewsletter(updated as any);
                                } catch (error) { console.error('サムネイルアップロードエラー:', error); showError('画像を保存できませんでした。時間をおいてもう一度お試しください。'); }
                                finally { setPdfTaskMessage(null); }
                                e.target.value = '';
                              }}
                            />
                            {pdf.thumbnail && pdf.thumbnail !== 'failed' && pdf.thumbnail !== 'pending' ? 'サムネイルを差し替え' : 'サムネイルを追加'}
                            {pdf.thumbnail === 'pending' && <Badge tone="yellow">未作成</Badge>}
                          </label>
                        )}
                        {canEdit && (
                          <Button
                            variant="text"
                            onClick={async () => {
                              try {
                                const { getSupabaseClient } = await import('@cc-saas/shared/services/supabaseClient');
                                const entries: any[] = [...(selectedNewsletter.source_pdf_urls || [])];
                                const idx = entries.findIndex((en: any) => (typeof en === 'string' ? en : en.url) === pdf.url);
                                if (idx >= 0) {
                                  const current = typeof entries[idx] === 'string' ? { url: entries[idx], label: '' } : entries[idx];
                                  const newType = current.type === 'source' ? 'attachment' : 'source';
                                  entries[idx] = { ...current, type: newType };
                                  const supabase = getSupabaseClient();
                                  if (supabase) await supabase.from('newsletters').update({ source_pdf_urls: entries }).eq('id', selectedNewsletter.id);
                                  const freshList = await loadCircularNewsletters();
                                  setNewsletters(freshList);
                                  const updated = freshList.find(n => n.id === selectedNewsletter.id);
                                  if (updated) setSelectedNewsletter(updated as any);
                                }
                              } catch (error) { console.error('PDF種別変更エラー:', error); showError('変更できませんでした。時間をおいてもう一度お試しください。'); }
                            }}
                          >
                            {/* 種類の札のように見えていた切り替えを、押すと何が起きるかの言葉にした（ルール 4-5・7-6） */}
                            {pdf.type === 'source' ? '回覧板PDFに移す' : '「PDF版で読む」に移す'}
                          </Button>
                        )}
                        </div>
                      </div>
                    </div>
                    {canEdit && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {/* 上下入替（ドラッグでも移動可能）。動かせないときはボタンを出さない（ルール 4-4・6-4） */}
                        {!(i === 0 || pdfEntries[i - 1].type !== pdf.type) && (
                          <Button variant="text" icon={<ChevronUp size={16} aria-hidden />} onClick={() => movePdfEntry(i, i - 1)}>
                            上へ
                          </Button>
                        )}
                        {!(i >= pdfEntries.length - 1 || pdfEntries[i + 1].type !== pdf.type) && (
                          <Button variant="text" icon={<ChevronDown size={16} aria-hidden />} onClick={() => movePdfEntry(i, i + 1)}>
                            下へ
                          </Button>
                        )}
                        {/* 削除 */}
                        <Button
                          variant="text"
                          className="text-slate-700"
                          icon={<Trash2 size={16} aria-hidden />}
                          onClick={async () => {
                            if (!(await appConfirm({
                              title: `「${pdf.label || pdf.filename}」を削除しますか？`,
                              confirmLabel: '削除',
                              danger: true,
                            }))) return;
                            try {
                              const updated = await removePdfUrlFromNewsletter(selectedNewsletter.id, pdf.url);
                              setSelectedNewsletter({ ...selectedNewsletter, ...updated } as any);
                              setNewsletters((prev) => prev.map((n) => n.id === updated.id ? { ...n, ...updated } : n));
                            } catch (err) {
                              console.error('PDF削除エラー:', err);
                              showError('削除できませんでした。時間をおいてもう一度お試しください。');
                            }
                          }}
                        >
                          削除
                        </Button>
                      </div>
                    )}
                  </div>
                  </React.Fragment>
                ))}
              </div>
                </>
              )}
            </section>
          );
        })()}

        {/* Drive の pic フォルダから入った写真（保留画像）を記事に付ける */}
        {selectedNewsletter && (
          <ImageAssignmentDialog
            isOpen={showImageAssign}
            newsletterId={selectedNewsletter.id}
            articles={articles}
            onClose={() => {
              setShowImageAssign(false);
              reloadPendingImageCount(selectedNewsletter.id);
            }}
            onAssigned={async () => {
              const articleData = await getArticlesByNewsletterId(selectedNewsletter.id);
              setArticles(articleData);
              reloadPendingImageCount(selectedNewsletter.id);
            }}
          />
        )}
        {/* 画像切り抜きページ（フルスクリーン） */}
        {showImageCrop && (selectedNewsletter?.source_pdf_urls?.length || selectedNewsletter?.source_pdf_url) && (
          <ImageCropPage
            pdfUrls={selectedNewsletter.source_pdf_urls?.length
              ? selectedNewsletter.source_pdf_urls.map((e: any) => typeof e === 'string' ? e : e.url)
              : [selectedNewsletter.source_pdf_url!]}
            newsletterId={selectedNewsletter.id}
            articles={articles}
            onClose={async () => {
              setShowImageCrop(false);
              // 閉じた時も記事を再読み込み（新規記事が作成されている可能性）
              const articleData = await getArticlesByNewsletterId(selectedNewsletter.id);
              setArticles(articleData);
            }}
            onSaved={async () => {
              const articleData = await getArticlesByNewsletterId(selectedNewsletter.id);
              setArticles(articleData);
            }}
          />
        )}

        {/* 記事クロップページ（フルスクリーン） */}
        {showArticleCrop && (selectedNewsletter?.source_pdf_urls?.length || selectedNewsletter?.source_pdf_url) && (
          <ArticleCropPage
            pdfUrls={selectedNewsletter.source_pdf_urls?.length
              ? selectedNewsletter.source_pdf_urls.map((e: any) => typeof e === 'string' ? e : e.url)
              : [selectedNewsletter.source_pdf_url!]}
            pdfLabels={selectedNewsletter.source_pdf_urls?.length
              ? selectedNewsletter.source_pdf_urls.map((e: any) => typeof e === 'string' ? '' : (e.label || ''))
              : []}
            newsletterId={selectedNewsletter.id}
            articles={articles}
            onClose={async () => {
              setShowArticleCrop(false);
              const articleData = await getArticlesByNewsletterId(selectedNewsletter.id);
              setArticles(articleData);
            }}
            onSaved={async () => {
              const articleData = await getArticlesByNewsletterId(selectedNewsletter.id);
              setArticles(articleData);
            }}
          />
        )}

        {/* 確認リンクダイアログ */}
        {reviewLinkUrl && (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="review-link-title" className="bg-white rounded-lg max-w-lg w-full max-h-full overflow-y-auto p-4 md:p-6 space-y-4">
              <div>
                <h2 id="review-link-title" className="text-xl font-bold leading-snug text-slate-800">確認リンク</h2>
                <p className="mt-1 text-sm text-slate-600">
                  担当者に送ると、ログインなしでプレビューを見て「承認」か「修正依頼」を回答できます。
                </p>
              </div>
              <input
                type="text"
                readOnly
                aria-label="確認リンク"
                value={reviewLinkUrl}
                onFocus={(e) => e.currentTarget.select()}
                className={`${inputClass} bg-slate-50`}
              />
              <div className={`${areaClass} text-sm text-slate-700 space-y-1`}>
                <h3 className="text-base font-bold text-slate-800">このあとの流れ</h3>
                <p>1. 「LINEで送る」を押して、担当の方のトークを選びます（LINE が使えないときは「リンクをコピー」してメールなどで送ります）。</p>
                <p>2. 担当の方が回答すると、この回覧板に「承認済み」または「修正依頼」が付きます。</p>
                <p className="text-slate-600">
                  回答があってもお知らせは届きません。しばらくしてから、この画面を開いて確かめてください。
                </p>
              </div>
              <div className="flex flex-col-reverse gap-2 md:flex-row md:items-center md:justify-end">
                <Said text={saidOf('copy')} />
                <Button variant="text" onClick={() => { said('copy', null); setReviewLinkUrl(null); }}>
                  閉じる
                </Button>
                <Button
                  icon={<Copy size={16} aria-hidden />}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(reviewLinkUrl);
                      said('copy', '✓ コピーしました');
                    } catch (error) {
                      console.error('リンクコピーエラー:', error);
                      showError('コピーできませんでした。リンクを長押し（または選択）してコピーしてください。');
                    }
                  }}
                >
                  リンクをコピー
                </Button>
                {/* サービスの色（LINE の緑）はボタンに使わない。名前は文字で書く（ルール 4-1） */}
                <a
                  href={`https://line.me/R/share?text=${encodeURIComponent(`「${selectedNewsletter.title}」の公開前の確認をお願いします。下のリンクを開いて「承認」か「修正依頼」を押してください。\n${reviewLinkUrl}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={btnClass('primary', 'whitespace-nowrap')}
                >
                  <Send size={16} aria-hidden />
                  LINEで送る
                </a>
              </div>
            </div>
          </div>
        )}

        {/* スマホプレビュー */}
        {showPreview && (
          <div className="fixed inset-0 bg-black/60 z-50 flex flex-col items-center justify-center gap-4 p-4">
            {/* 閉じるボタン */}
            <button
              type="button"
              aria-label="閉じる"
              onClick={() => setShowPreview(false)}
              className="absolute top-4 right-4 inline-flex h-11 w-11 items-center justify-center bg-white rounded-full hover:bg-slate-100 transition z-10"
            >
              <X size={24} className="text-slate-700" aria-hidden />
            </button>

            {/* ラベルと、住民ページ全体を見る導線（以前は「公開プレビュー」という別ボタンだった） */}
            <div className="flex max-w-full flex-wrap items-center justify-center gap-2 pr-12 md:pr-0">
              <div className="bg-white px-4 py-2 rounded-full text-sm text-slate-800 flex items-center gap-2">
                <Smartphone size={16} aria-hidden />
                {selectedNewsletter.status === 'draft' ? 'この下書きを住民の画面で見ています' : '公開中のものを住民の画面で見ています'}
              </div>
              <Button
                onClick={() => window.open(`/?preview=${selectedNewsletter.id}`, '_blank', 'noopener')}
                icon={<Eye size={16} aria-hidden />}
              >
                ページ全体を別タブで見る
              </Button>
            </div>
            <p className="text-sm text-white">レポートやカレンダーも含めた住民ページ全体を別のタブで開きます（公開はされません）。</p>

            {/* スマホフレーム */}
            {/* 端末の絵なので、角の丸みは実物に合わせる（UI の部品ではない） */}
            <div className="bg-slate-900 rounded-[3rem] p-2 min-h-0" style={{ width: 390, maxWidth: '100%', height: 750, maxHeight: '100%' }}>
              {/* ノッチ */}
              <div className="bg-slate-900 h-7 rounded-t-[2.5rem] flex items-center justify-center">
                <div className="w-24 h-5 bg-black rounded-full" />
              </div>
              {/* 画面 */}
              <div className="bg-white rounded-[2rem] overflow-hidden" style={{ height: 'calc(100% - 28px)' }}>
                <div className="h-full overflow-y-auto p-4">
                  <CircularsView
                    isSimpleMode={false}
                    previewNewsletterId={selectedNewsletter.id}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Newsletter一覧モード
  /** 号の状態の札。1 つの号に札は 1 枚（ルール 4-5）。確認の状態は下書きのときだけあるので、あれば下書きの代わりに出す */
  const listStatusBadge = (n: Newsletter) =>
    n.status === 'published' ? <Badge tone="green">公開中</Badge>
      : n.status === 'draft' && n.review_status === 'approved' ? <Badge tone="green">承認済み</Badge>
      : n.status === 'draft' && n.review_status === 'pending' ? <Badge tone="blue">確認待ち</Badge>
      : n.status === 'draft' && n.review_status ? <Badge tone="yellow">修正依頼</Badge>
      : n.status === 'draft' ? <Badge tone="grey">下書き</Badge>
      : <Badge tone="grey">アーカイブ</Badge>;

  return (
    <Panel title="保存済みの回覧板" actions={<Said text={saidOf('list')} />}>
      <div className="space-y-6">
      {/* エラー表示（何が起きたか・どうすればよいか・再読み込み。ルール 6-6） */}
      {error && (
        <Notice tone="error" className="flex items-start gap-2">
          <AlertCircle size={16} className="mt-1 shrink-0" aria-hidden />
          <div>
            <p>{error}</p>
            <Button variant="text" className="-ml-2 mt-1" onClick={loadNewsletters}>
              再読み込み
            </Button>
          </div>
        </Notice>
      )}

      {/* ローディング（1 秒たっても終わらないときだけ印を出す。ルール 6-5） */}
      {isLoading ? (
        <DelayedSpinner />
      ) : newsletters.length === 0 ? (
        /* 空状態（ルール 6-4） */
        <div className="space-y-2">
          <p className="text-base text-slate-800">回覧板はありません。</p>
          <p className="text-sm text-slate-600">
            今月の回覧板を追加し、「PDFを追加」からPDFを入れると、ここに並びます。
          </p>
          {onCreateNew && (
            <Button icon={<Plus size={16} aria-hidden />} onClick={onCreateNew}>
              追加
            </Button>
          )}
        </div>
      ) : (
        /* Newsletter一覧（縦に並ぶ一覧はカードにせず区切り線で並べる。ルール 3-4） */
        <ul className="divide-y divide-slate-200 border-y border-slate-200">
          {newsletters.filter((n) => n.status !== 'archived').map((newsletter) => (
            <li
              key={newsletter.id}
              onClick={() => handleSelectNewsletter(newsletter)}
              className="flex items-center justify-between gap-2 py-2 cursor-pointer hover:bg-slate-50"
            >
              <div className="min-w-0 flex-1 px-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-slate-800">{newsletter.title}</h3>
                  {listStatusBadge(newsletter)}
                  {newsletter.parent_id && newsletter.status === 'draft' && (
                    <span className="text-sm text-slate-600">編集版</span>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-4 flex-wrap text-sm text-slate-600">
                  <span className="flex items-center gap-1">
                    <Calendar size={16} aria-hidden />
                    {new Date(newsletter.created_at).toLocaleDateString('ja-JP')}
                  </span>
                  <span className="flex items-center gap-1">
                    <FileText size={16} aria-hidden />
                    {newsletter.article_count}件の記事
                  </span>
                  <span className="flex items-center gap-1">
                    <FileText size={16} aria-hidden />
                    {newsletter.source_pdf_urls?.length || 0}件のPDF
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {/* 削除ボタン（行の決まった操作なのでアイコンだけ。名前は aria-label。ルール 4-6） */}
                <Button
                  variant="text"
                  className="w-11 px-0 text-slate-600"
                  aria-label={`「${newsletter.title}」を削除`}
                  onClick={(e) => handleDeleteNewsletter(newsletter, e)}
                >
                  <Trash2 size={16} aria-hidden />
                </Button>
                <ChevronRight className="text-slate-500" size={20} aria-hidden />
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* アーカイブ一覧 */}
      {newsletters.filter((n) => n.status === 'archived').length > 0 && (
        <div>
          <h3 className="text-base font-bold text-slate-800 mb-2">アーカイブ（旧版）</h3>
          <ul className="divide-y divide-slate-200 border-y border-slate-200">
            {newsletters.filter((n) => n.status === 'archived').map((newsletter) => (
              <li
                key={newsletter.id}
                className="flex items-center justify-between gap-2 py-2"
              >
                <div className="flex min-w-0 items-center gap-2 px-2 text-base text-slate-700">
                  <FileText size={16} className="shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{newsletter.title}</span>
                  <span className="shrink-0 text-sm text-slate-600">（{newsletter.article_count}件）</span>
                </div>
                <Button
                  variant="text"
                  className="w-11 px-0 shrink-0 text-slate-600"
                  aria-label={`「${newsletter.title}」を削除`}
                  onClick={(e) => { e.stopPropagation(); handleDeleteNewsletter(newsletter, e); }}
                >
                  <Trash2 size={16} aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      </div>
    </Panel>
  );
};
