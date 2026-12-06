import React, { useRef, useState } from 'react';
import {
  Circular,
  PublicEvent,
  extractEventsFromText,
  Newsletter,
  Article,
  saveNewsletter,
  addArticlesToNewsletter,
  getArticlesByNewsletterId,
  getNewsletters,
  findDuplicateArticles,
  DuplicatePair,
  filterDuplicateArticles,
  deleteArticle,
  addPdfUrlToNewsletter,
  removePdfUrlFromNewsletter,
} from '@cc-saas/shared';
// 統合AIサービスを使用（Anthropic/OpenRouterを自動選択）
import { extractArticlesFromPDF, extractBriefArticleFromPDF, convertPDFToBase64, extractPDFMetadata } from '@cc-saas/shared/services/ai/aiService';
import { uploadPDF, uploadImage } from '@cc-saas/shared/services/data/storageService';
import { MOCK_CIRCULARS, MOCK_CATEGORIES, MOCK_ARTICLES } from '@cc-saas/shared/constants';
import { Sparkles, Loader2, FileText, Upload, Trash2, ArrowLeft, X, Plus } from 'lucide-react';
import { showError, appConfirm, ProcessingIndicator } from '@/components/ui/feedback';
import { Button, btnClass, Panel, PageTitle, Field, Said, useSaid, Notice, areaClass, selectClass, inputClass } from '@/components/ui/kit';
import { isPdfFile, isImageFile, imagesToPdfFile } from '@/lib/imageToPdf';
import { PDFJS_DOC_OPTIONS } from '@/lib/pdfConfig';
import { MonthlyGuide } from './MonthlyGuide';
import { ArticleList } from './ArticleList';
import { PDFMetadataDialog } from './PDFMetadataDialog';
import { NewsletterList } from './NewsletterList';
import { DuplicateDetectionDialog, DuplicateAction } from './DuplicateDetectionDialog';

/** PDFファイルからサムネイル画像を生成してStorageにアップロード */
async function generatePdfThumbnail(pdfFile: File): Promise<string> {
  const pdfjsLib = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

  const arrayBuffer = await pdfFile.arrayBuffer();
  const doc = await pdfjsLib.getDocument({
    data: arrayBuffer,
    ...PDFJS_DOC_OPTIONS,
  }).promise;
  const page = await doc.getPage(1);
  const scale = 2.0;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d')!;
  // JPEG保存のため下地を白で塗る（透過部分が黒くなるのを防ぐ）
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;

  const blob = await new Promise<Blob>((resolve) => {
    canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9);
  });
  doc.destroy();

  const thumbFile = new File([blob], `thumb-${Date.now()}.jpg`, { type: 'image/jpeg' });
  const result = await uploadImage(thumbFile);
  return result.url;
}

export const CircularBoard: React.FC = () => {
  // タブ管理
  const [activeTab, setActiveTab] = useState<'pdf' | 'saved'>('saved');
  /** ガイドの再判定と一覧の再マウント用（ガイドのボタンで号を開くときに使う） */
  const [guideNavCount, setGuideNavCount] = useState(0);

  // テキスト回覧板の状態
  const [circulars, setCirculars] = useState<Circular[]>(MOCK_CIRCULARS);
  /** 回覧板を作成中（二重押しで同じ号が 2 つできるのを防ぐ。月号・自由入力の両方の作成ボタンで使う） */
  const [isCreating, setIsCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [isExtracting, setIsExtracting] = useState(false);

  // 電子回覧板の状態
  const [newsletters, setNewsletters] = useState<Newsletter[]>([]);
  const [newsletterTitle, setNewsletterTitle] = useState('');

  // 複数PDF対応の新しい状態管理
  const [currentNewsletter, setCurrentNewsletter] = useState<Newsletter | null>(null);
  const [uploadedPDFs, setUploadedPDFs] = useState<{
    file: File;
    articleCount: number;
    uploadedAt: string;
    title: string;       // PDFのタイトル（例: 関ヶ谷だより）
    issueNumber: string; // 号数（例: 第123号）
    pdfId: string;       // 一意識別子
    pdfUrl: string;      // 号に添付したPDFのURL（削除時に号から外す）
    articleIds: string[]; // このPDFから保存した記事のID（削除時に一緒に消す）
  }[]>([]);
  /** 重複ダイアログで保留中の記事がどのPDFから来たか */
  const [pendingPdfId, setPendingPdfId] = useState<string | null>(null);
  /** AI読み取りの実行番号。中止すると進み、古い実行の結果は捨てる */
  const opRunRef = useRef(0);
  const [accumulatedArticles, setAccumulatedArticles] = useState<Article[]>([]);
  const [selectedPDF, setSelectedPDF] = useState<File | null>(null);
  const [isProcessingPDF, setIsProcessingPDF] = useState(false);
  /** 作業中インジケーターに表示する現在の工程（nullなら非表示） */
  const [processingStage, setProcessingStage] = useState<string | null>(null);

  // メタデータ入力ダイアログの状態
  const [showMetadataDialog, setShowMetadataDialog] = useState(false);
  const [suggestedMetadata, setSuggestedMetadata] = useState({
    suggestedTitle: '',
    suggestedIssueNumber: '',
    suggestedPublisher: '',
  });
  /** 発行元マスターの選択肢（メタデータダイアログ用） */
  const [publisherOptions, setPublisherOptions] = useState<string[]>([]);
  const [pendingPDFBase64, setPendingPDFBase64] = useState<string | null>(null);
  const [isMetadataLoading, setIsMetadataLoading] = useState(false);

  // 編集モードの状態
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingNewsletterId, setEditingNewsletterId] = useState<string | null>(null);
  const [returnToNewsletterId, setReturnToNewsletterId] = useState<string | null>(null);

  // 重複検出の状態
  const [showDuplicateDialog, setShowDuplicateDialog] = useState(false);
  const [detectedDuplicates, setDetectedDuplicates] = useState<DuplicatePair[]>([]);
  const [pendingNewArticles, setPendingNewArticles] = useState<Article[]>([]);

  // 月号形式の状態
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth() + 1);

  // 抽出モードの状態（'detailed' = 詳細な4段階要約、'brief' = 簡易要約+PDF添付）
  const [extractionMode, setExtractionMode] = useState<'detailed' | 'brief'>('detailed');

  // バルクインポート
  const [isBulkImporting, setIsBulkImporting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState({ current: 0, total: 0 });

  /** 押したボタンの横に出す知らせ（ルール 5-5。勝手に消える知らせは使わない） */
  const { said, saidOf } = useSaid();
  /** 画面が切り替わったあとの結果（一覧に戻ったあとの取り込み結果など）。自分で閉じるまで出しておく */
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // 年と月の選択肢を生成
  const currentYear = new Date().getFullYear();
  const yearOptions = Array.from({ length: 5 }, (_, i) => currentYear - 2 + i);
  const monthOptions = Array.from({ length: 12 }, (_, i) => i + 1);

  /**
   * 月号形式のタイトルを生成
   */
  const generateMonthlyTitle = () => {
    return `${selectedYear}年${selectedMonth}月号`;
  };

  /**
   * 抽出した記事をその号に保存し、DB上のID付きの記事を返す
   *
   * 号は作成した時点でDBにあるので、記事は「追加したら即保存」に統一している。
   * （以前は重複ダイアログの有無で保存タイミングが変わり、取り消し・削除の結果が画面とDBで食い違っていた）
   */
  const saveArticlesToCurrentNewsletter = async (articles: Article[]): Promise<Article[]> => {
    const newsletterId = editingNewsletterId || currentNewsletter?.id;
    if (!newsletterId || articles.length === 0) return [];
    const articlesToAdd = articles.map((article) => ({
      organization_id: import.meta.env.VITE_DEFAULT_ORGANIZATION_ID || null,
      title: article.title,
      category: article.category,
      article_type: article.article_type,
      priority: article.priority,
      control_date: article.control_date,
      headline: article.headline,
      brief: article.brief,
      summary: article.summary,
      content: article.content,
      tags: article.tags,
      visibility: article.visibility,
      source: article.source,
      attachments: article.attachments,
      thumbnail_url: article.thumbnail_url,
      display_order: null,
      is_pinned: article.is_pinned,
    }));
    return addArticlesToNewsletter(newsletterId, articlesToAdd);
  };

  /** PDFの一覧に、保存できた記事のIDを記録する（PDFを削除するときに一緒に消すため） */
  const recordSavedArticleIds = (pdfId: string | null, saved: Article[]) => {
    if (!pdfId) return;
    setUploadedPDFs((prev) =>
      prev.map((p) =>
        p.pdfId === pdfId ? { ...p, articleIds: saved.map((a) => a.id), articleCount: saved.length } : p
      )
    );
  };

  /** 処理中のAI読み取りを中止する。番号を進めると、あとから戻ってきた結果は捨てられる */
  const cancelInFlight = () => {
    opRunRef.current += 1;
    setIsProcessingPDF(false);
    setIsMetadataLoading(false);
    setShowMetadataDialog(false);
    setPendingPDFBase64(null);
    setProcessingStage(null);
  };

  const handleCreate = async () => {
    if (!newTitle || !newContent) return;

    const newCircular: Circular = {
      id: Date.now().toString(),
      title: newTitle,
      content: newContent,
      date: new Date().toISOString().split('T')[0],
      category: 'notice',
      author: '管理者',
      readCount: 0,
      totalTarget: 124,
    };

    setCirculars([newCircular, ...circulars]);
    setIsCreating(false);
    setNewTitle('');
    setNewContent('');
  };

  const handleExtractEvents = async (circular: Circular) => {
    if (circular.extractedEvents) return; // Already extracted

    setIsExtracting(true);
    try {
      const events = await extractEventsFromText(circular.content);
      const updatedCirculars = circulars.map((c) =>
        c.id === circular.id ? { ...c, extractedEvents: events } : c
      );
      setCirculars(updatedCirculars);

      if (events.length > 0) {
        console.log('抽出されたイベント:', events);
      }
    } catch (error) {
      console.error('イベント抽出エラー:', error);
      showError('予定を読み取れませんでした。時間をおいてもう一度お試しください。');
    } finally {
      setIsExtracting(false);
    }
  };

  /**
   * ファイル選択時の処理（自治会のお知らせ）。
   * PDF ならそのまま。写真（JPG/PNG/WebP）なら、その場で PDF に変換して PDF として扱う（複数選べば1枚＝1ページ）。
   * あとの処理はすべて PDF 前提なので、入口でそろえる（lib/imageToPdf.ts）
   */
  const handlePDFSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = ''; // 同じファイルをもう一度選べるように
    if (files.length === 0) return;
    said('pdfSelect', null);
    const pdfs = files.filter(isPdfFile);
    const images = files.filter(isImageFile);
    if (pdfs.length > 0) {
      setSelectedPDF(pdfs[0]);
      if (files.length > 1) said('pdfSelect', 'PDF は1つずつ登録します。最初の PDF を使います。');
      return;
    }
    if (images.length === 0) {
      showError('PDF か写真（JPG・PNG）を選んでください');
      return;
    }
    try {
      const pdf = await imagesToPdfFile(images);
      setSelectedPDF(pdf);
      said('pdfSelect', images.length > 1 ? `✓ 写真 ${images.length} 枚を ${images.length} ページの PDF にしました` : '✓ 写真を PDF にしました');
    } catch (e) {
      console.error('写真の PDF 変換エラー:', e);
      showError('写真を PDF にできませんでした。別の写真で試すか、スマホの「書類をスキャン」で PDF にしてください。');
    }
  };

  /**
   * 共通の電子回覧板作成処理
   *
   * Newsletter作成時に即座にSupabaseに保存します（記事0件で保存）。
   * 保存後は編集モードとして扱い、後からPDFを追加できます。
   */
  const createNewsletter = async (title: string) => {
    if (isCreating) return;
    setIsCreating(true);
    try {
      console.log('📝 Newsletter作成開始:', title);

      // 既存のタイトルをチェック
      console.log('🔍 既存のタイトルをチェック中…');
      const existingNewsletters = await getNewsletters();
      const duplicateTitle = existingNewsletters.find(
        (n) => n.title.toLowerCase() === title.toLowerCase()
      );

      if (duplicateTitle) {
        showError(`同じ名前の回覧板「${duplicateTitle.title}」がすでにあります。別の名前で作成してください。`);
        return;
      }

      // Supabaseに空のNewsletterを保存
      const newsletter = {
        organization_id: import.meta.env.VITE_DEFAULT_ORGANIZATION_ID || null,
        title: title,
        issue_date: new Date().toISOString().split('T')[0],
        source_pdf_url: null,
        status: 'draft' as const,
        created_by: import.meta.env.VITE_DEFAULT_USER_ID || null,
        published_at: null,
        parent_id: null,
      };

      // 記事0件で保存
      console.log('💾 Supabaseに保存中…（記事0件）');
      const result = await saveNewsletter(newsletter, []);
      console.log('✅ Newsletter保存完了:', result.newsletter.id);

      // 保存されたNewsletterを編集モードとして扱う
      setCurrentNewsletter(result.newsletter);
      setEditingNewsletterId(result.newsletter.id);
      setIsEditMode(true);
      setNewsletterTitle(title);
      setAccumulatedArticles([]);
      setUploadedPDFs([]);

      // カスタムの場合は入力欄をクリア
      if (title !== generateMonthlyTitle()) {
        setNewsletterTitle('');
      }

      // 作成した号の「PDFを追加」の画面に切り替わるので、知らせは出さない（ルール 1-5）
    } catch (error: any) {
      console.error('❌ Newsletter作成エラー:', error);
      showError('回覧板を作成できませんでした。時間をおいてもう一度お試しください。');
    } finally {
      setIsCreating(false);
    }
  };

  /**
   * 月号形式で電子回覧板を作成
   */
  const handleCreateMonthlyNewsletter = async () => {
    const title = generateMonthlyTitle();
    await createNewsletter(title);
  };

  /**
   * カスタムタイトルで電子回覧板を作成
   */
  const handleCreateCustomNewsletter = async () => {
    const title = newsletterTitle.trim();
    if (!title) {
      showError('タイトルを入力してください');
      return;
    }
    await createNewsletter(title);
  };

  /**
   * ステップ1: PDFを選択してメタデータを抽出
   */
  const handlePDFSelectAndExtractMetadata = async () => {
    if (!currentNewsletter) {
      showError('先に回覧板を作成してください');
      return;
    }

    if (!selectedPDF) {
      showError('PDFファイルを選択してください');
      return;
    }

    const runId = ++opRunRef.current;
    setIsProcessingPDF(true);
    setIsMetadataLoading(true);
    setProcessingStage('PDFを読み込んでいます…');

    try {
      // PDFをBase64に変換
      const pdfBase64 = await convertPDFToBase64(selectedPDF);
      if (runId !== opRunRef.current) return;
      setPendingPDFBase64(pdfBase64);

      // AIでメタデータ提案（登録済みの発行元一覧を渡して発行元も推測させる）
      setProcessingStage('AIがタイトルと発行元を読み取っています…');
      let publisherNames: string[] = [];
      try {
        const { getPublisherNames } = await import('@cc-saas/shared');
        publisherNames = await getPublisherNames();
      } catch (e) {
        console.warn('⚠️ 発行元一覧の取得をスキップ:', e);
      }
      setPublisherOptions(publisherNames);
      const metadata = await extractPDFMetadata(pdfBase64, publisherNames);
      // 「中止する」が押されていたら、ダイアログを出さずに捨てる
      if (runId !== opRunRef.current) return;
      console.log('🔍 CircularBoard: AIから取得したメタデータ:', metadata);

      setSuggestedMetadata(metadata);
      console.log('🔍 CircularBoard: setSuggestedMetadata実行後');

      // ダイアログを表示
      console.log('🔍 CircularBoard: ダイアログを表示します。現在のsuggestedMetadata:', metadata);
      setShowMetadataDialog(true);
    } catch (error) {
      if (runId !== opRunRef.current) return;
      console.error('メタデータ抽出エラー:', error);
      showError('PDFを読み込めませんでした。時間をおいてもう一度お試しください。');
    } finally {
      if (runId === opRunRef.current) {
        setIsProcessingPDF(false);
        setIsMetadataLoading(false);
        setProcessingStage(null);
      }
    }
  };

  /**
   * ステップ2: メタデータ確定後、記事を抽出
   */
  const handleConfirmMetadataAndExtractArticles = async (
    title: string,
    issueNumber: string,
    publisher: string
  ) => {
    if (!currentNewsletter || !selectedPDF || !pendingPDFBase64) {
      return;
    }

    const runId = ++opRunRef.current;
    const isCancelled = () => runId !== opRunRef.current;
    /** 号に添付済みのPDF URL（中止されたら号から外す） */
    let attachedPdfUrl: string | null = null;

    setShowMetadataDialog(false);
    setIsProcessingPDF(true);
    setProcessingStage('PDFを保存しています…');

    try {
      let result;
      let newArticles: Article[];
      let uploadResult;
      const pdfId = `pdf-${Date.now()}`;

      // すべてのモードで元PDFをアップロード
      console.log('📄 PDFをアップロード中…');
      const pdfPrefix = `${title}${issueNumber ? `-${issueNumber}` : ''}`;
      uploadResult = await uploadPDF(selectedPDF, pdfPrefix);
      console.log('✅ PDFアップロード完了:', uploadResult.url);

      // NewsletterのPDF URLを更新（複数対応）
      try {
        const pdfLabel = `${title}${issueNumber ? ` ${issueNumber}` : ''}`;
        const pdfType = extractionMode === 'detailed' ? 'source' : 'attachment';
        let thumbUrl = '';
        try { thumbUrl = await generatePdfThumbnail(selectedPDF); } catch (e) { console.warn('⚠️ サムネイル生成スキップ:', e); }
        await addPdfUrlToNewsletter(currentNewsletter.id, uploadResult.url, pdfLabel, publisher || undefined, pdfType as any, thumbUrl);
        attachedPdfUrl = uploadResult.url;
        console.log('✅ Newsletter PDF URL 追加完了');
      } catch (pdfUrlError) {
        console.warn('⚠️ PDF URL追加をスキップ:', pdfUrlError);
        said('extract', 'PDFを回覧板に添付できませんでした（記事の読み取りは続けます）。あとで「PDFを追加」からやり直してください。');
      }
      if (isCancelled()) {
        if (attachedPdfUrl) await removePdfUrlFromNewsletter(currentNewsletter.id, attachedPdfUrl).catch(() => {});
        return;
      }

      if (extractionMode === 'brief') {
        // 簡易モード：タイトル + 1行要約のみ
        console.log('📝 地域のお知らせ：簡単登録モード…');
        setProcessingStage('AIがお知らせの内容を読み取っています…');
        result = await extractBriefArticleFromPDF(
          pendingPDFBase64,
          MOCK_CATEGORIES,
          uploadResult.url,
          uploadResult.filename
        );

        // 記事にIDとsourceを付与、カテゴリを「地域のお知らせ」に設定
        newArticles = result.articles.map((article, index) => ({
          id: `a-${Date.now()}-${index}`,
          newsletter_id: currentNewsletter.id,
          organization_id: 'org1',
          ...article,
          category: 'local-info', // 地域のお知らせに固定
          article_type: 'local-info', // 地域情報として設定
          priority: 'low', // 地域のお知らせは常に「参考情報」
          source: `${title}${issueNumber ? ` ${issueNumber}` : ''}`,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }));
      } else {
        // 詳細モード：4段階要約で記事を抽出
        console.log('📝 自治会のお知らせ：記事を詳しく作成中…');
        setProcessingStage('AIが記事を読み取ってまとめています…');
        result = await extractArticlesFromPDF(pendingPDFBase64, MOCK_CATEGORIES);

        // 記事にIDとsourceを付与 + 元PDFを添付
        newArticles = result.articles.map((article, index) => ({
          id: `a-${Date.now()}-${index}`,
          newsletter_id: currentNewsletter.id,
          organization_id: 'org1',
          ...article,
          article_type: 'official', // 自治会公式として設定
          source: `${title}${issueNumber ? ` ${issueNumber}` : ''}`,
          thumbnail_url: null, // 初期状態ではnull（後から画像を追加可能）
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }));
      }

      console.log(`⏱️ 抽出処理時間: ${(result.processingTime / 1000).toFixed(1)}秒`);

      // 読み取り中に「中止する」が押されていたら、記事は保存せず添付したPDFも外す
      if (isCancelled()) {
        if (attachedPdfUrl) await removePdfUrlFromNewsletter(currentNewsletter.id, attachedPdfUrl).catch(() => {});
        return;
      }

      // 重複検出を実行
      const duplicates = findDuplicateArticles(newArticles, accumulatedArticles, 0.8);

      // PDFリストに追加（拡張されたメタデータ付き）
      setUploadedPDFs(prev => [
        ...prev,
        {
          file: selectedPDF,
          articleCount: newArticles.length,
          uploadedAt: new Date().toISOString(),
          title: title,
          issueNumber: issueNumber,
          pdfId: pdfId,
          pdfUrl: attachedPdfUrl ?? '',
          articleIds: [],
        },
      ]);

      if (duplicates.length > 0) {
        // 重複が見つかった場合、ダイアログで選んでもらってから保存する
        console.log(`⚠️ ${duplicates.length}件の重複を検出しました`);
        setDetectedDuplicates(duplicates);
        setPendingNewArticles(newArticles);
        setPendingPdfId(pdfId);
        setShowDuplicateDialog(true);
      } else {
        // 重複なし — すぐにDBへ保存
        setProcessingStage('記事を保存しています…');
        const savedArticles = await saveArticlesToCurrentNewsletter(newArticles);
        console.log(`✅ ${savedArticles.length}件の記事をSupabaseに保存しました`);
        setAccumulatedArticles(prev => [...prev, ...savedArticles]);
        recordSavedArticleIds(pdfId, savedArticles);

        // 選択をクリア
        setSelectedPDF(null);
        setPendingPDFBase64(null);

        // モードに応じたメッセージ（押したボタンの横に出す。ルール 5-5）
        const message = extractionMode === 'detailed'
          ? `✓ ${title}から${newArticles.length}件の記事を追加しました`
          : `✓ 「${title}」を追加しました`;

        said('extract', message);
      }
    } catch (error: any) {
      if (isCancelled()) return;
      console.error('記事抽出エラー:', error);
      showError('記事を抽出できませんでした。時間をおいてもう一度お試しください。');
    } finally {
      if (!isCancelled()) {
        setIsProcessingPDF(false);
        setProcessingStage(null);
      }
    }
  };

  /**
   * メタデータ入力をキャンセル
   */
  const handleCancelMetadata = () => {
    setShowMetadataDialog(false);
    setPendingPDFBase64(null);
    setIsProcessingPDF(false);
    setIsMetadataLoading(false);
  };

  /**
   * 記事の保存
   */
  const handleSaveArticles = (articles: Article[]) => {
    console.log('記事を保存:', articles);
    said('articles', `✓ ${articles.length}件の記事を保存しました`);
    // 将来的にSupabaseに保存
  };

  /**
   * 地域のお知らせバルクインポート
   */
  const handleBulkImport = async (files: FileList) => {
    // FileListをArrayにコピー（inputリセットで消えるため）。写真は1枚ずつ別の PDF にする（チラシは1枚＝1件のため）
    const picked = Array.from(files);
    const pdfFiles: File[] = [];
    let convertFailed = 0;
    for (const f of picked) {
      if (isPdfFile(f)) {
        pdfFiles.push(f);
      } else if (isImageFile(f)) {
        try {
          pdfFiles.push(await imagesToPdfFile([f]));
        } catch (e) {
          console.error('写真の PDF 変換エラー:', f.name, e);
          convertFailed++;
        }
      }
    }
    if (convertFailed > 0) showError(`${convertFailed} 枚の写真を PDF にできませんでした（その分は登録しません）`);

    console.log('📦 バルクインポート開始:', pdfFiles.length, '件', 'newsletter:', currentNewsletter?.id);
    if (!currentNewsletter || pdfFiles.length === 0) {
      showError('PDF か写真（JPG・PNG）が選択されていません');
      return;
    }

    setIsBulkImporting(true);
    setBulkProgress({ current: 0, total: pdfFiles.length });

    // 発行元リストを取得（AI判定用）
    let publisherNames: string[] = [];
    try {
      const { getPublisherNames } = await import('@cc-saas/shared');
      publisherNames = await getPublisherNames();
    } catch { /* 取得失敗時は空で続行 */ }

    let successCount = 0;

    for (let i = 0; i < pdfFiles.length; i++) {
      const file = pdfFiles[i];
      setBulkProgress({ current: i + 1, total: pdfFiles.length });
      console.log(`📄 処理中 ${i+1}/${pdfFiles.length}: ${file.name}`);
      try {
        // PDFアップロード
        const fallbackTitle = file.name.replace(/\.pdf$/i, '');
        const uploadResult = await uploadPDF(file, fallbackTitle);

        // AIでタイトル+号数+発行元を読み取り
        let label = fallbackTitle;
        let publisher = '';
        try {
          const pdfBase64 = await convertPDFToBase64(file);
          const metadata = await extractPDFMetadata(pdfBase64, publisherNames);
          if (metadata.suggestedTitle) {
            label = metadata.suggestedTitle;
            if (metadata.suggestedIssueNumber) {
              label += ` ${metadata.suggestedIssueNumber}`;
            }
          }
          publisher = metadata.suggestedPublisher || '';
          console.log(`📝 AI読み取り: ${label} / 発行元: ${publisher}`);
        } catch (aiError) {
          console.warn(`⚠️ AI読み取りスキップ（ファイル名を使用）:`, aiError);
        }

        let thumbUrl = '';
        try { thumbUrl = await generatePdfThumbnail(file); } catch (e) { console.warn('⚠️ サムネイル生成スキップ:', e); }
        await addPdfUrlToNewsletter(currentNewsletter.id, uploadResult.url, label, publisher, 'attachment', thumbUrl);
        successCount++;
        console.log(`✅ ${i + 1}/${pdfFiles.length}: ${label}`);
      } catch (error) {
        console.error(`❌ ${file.name} のインポート失敗:`, error);
      }
    }

    setIsBulkImporting(false);
    const bulkMessage = successCount === pdfFiles.length
      ? `✓ ${successCount}/${pdfFiles.length}件のPDFを登録しました`
      : `${successCount}/${pdfFiles.length}件のPDFを登録しました。登録できなかった分は、もう一度選んでください。`;
    // 編集中は一覧に戻るので画面の上に、それ以外は押したボタンの横に出す（ルール 5-5）
    if (isEditMode) setNotice({ tone: successCount === pdfFiles.length ? 'ok' : 'error', text: bulkMessage });
    else said('bulk', bulkMessage);

    // 一覧に戻る
    if (isEditMode) {
      setReturnToNewsletterId(editingNewsletterId);
      setIsEditMode(false);
      setEditingNewsletterId(null);
      setCurrentNewsletter(null);
      setAccumulatedArticles([]);
      setUploadedPDFs([]);
      setActiveTab('saved');
    }
  };

  /**
   * 電子回覧板編集のリセット
   */
  const handleResetNewsletter = async () => {
    // 記事は追加した時点で保存済みなので、ここでは画面を閉じるだけ（取り消しはしない）
    cancelInFlight();
    setCurrentNewsletter(null);
    setAccumulatedArticles([]);
    setUploadedPDFs([]);
    setSelectedPDF(null);
    setNewsletterTitle('');
    setIsEditMode(false);
    setEditingNewsletterId(null);
  };

  /**
   * 既存の電子回覧板を編集モードで開く
   */
  const handleStartEdit = async (newsletter: Newsletter & { article_count: number }) => {
    try {
      // 作業中のAI読み取りがあれば止める（記事は保存済みなので破棄の確認は不要）
      if (isProcessingPDF) {
        const ok = await appConfirm({
          title: 'PDFの読み取り中です。中止して別の回覧板を開きますか？',
          message: '読み取り中のPDFの記事は追加されません。すでに追加済みの記事はそのまま残ります。',
          confirmLabel: '中止して開く',
        });
        if (!ok) return;
      }
      cancelInFlight();

      console.log('📝 編集モードを開始:', newsletter.title);

      setReturnToNewsletterId(null);
      // タブをPDFタブに切り替え
      setActiveTab('pdf');

      // 編集モードを有効化
      setIsEditMode(true);
      setEditingNewsletterId(newsletter.id);
      setCurrentNewsletter(newsletter);
      setNewsletterTitle(newsletter.title);

      // 既存記事を読み込み
      console.log('📄 既存記事を読み込み中…');
      const articles = await getArticlesByNewsletterId(newsletter.id);
      setAccumulatedArticles(articles);
      console.log(`✅ ${articles.length}件の記事を読み込みました`);

      // PDFリストをリセット（新規追加のみ）
      setUploadedPDFs([]);

      // 「PDFを追加」の画面に切り替わるので、知らせは出さない（ルール 1-5）
    } catch (error: any) {
      console.error('❌ 編集モード開始エラー:', error);
      showError('編集モードを開始できませんでした。時間をおいてもう一度お試しください。');
    }
  };

  /**
   * 登録済みPDFを削除
   */
  const handleDeletePDF = async (pdfId: string) => {
    const pdf = uploadedPDFs.find(p => p.pdfId === pdfId);
    if (!pdf) return;

    const ok = await appConfirm({
      title: `「${pdf.title}」を削除しますか？`,
      message: `このPDFと、そこから作った記事${pdf.articleIds.length}件を回覧板から削除します。`,
      confirmLabel: '削除',
      danger: true,
    });
    if (!ok) {
      return;
    }

    // 画面だけでなくDBからも消す。途中で失敗したら、消せた分だけ画面に反映して知らせる
    const deletedIds: string[] = [];
    try {
      for (const id of pdf.articleIds) {
        await deleteArticle(id);
        deletedIds.push(id);
      }
      if (pdf.pdfUrl && currentNewsletter) {
        await removePdfUrlFromNewsletter(currentNewsletter.id, pdf.pdfUrl);
      }
      setUploadedPDFs(prev => prev.filter(p => p.pdfId !== pdfId));
      said('pdfs', `✓ 「${pdf.title}」とその記事を削除しました`);
    } catch (error) {
      console.error('❌ PDF削除エラー:', error);
      setUploadedPDFs(prev =>
        prev.map(p => (p.pdfId === pdfId ? { ...p, articleIds: p.articleIds.filter(id => !deletedIds.includes(id)) } : p))
      );
      showError('一部を削除できませんでした。時間をおいてもう一度「削除」を押してください。');
    } finally {
      setAccumulatedArticles(prev => prev.filter(article => !deletedIds.includes(article.id)));
    }
  };

  /**
   * 重複検出ダイアログで確定ボタンが押された時の処理
   */
  const handleDuplicateConfirm = async (action: DuplicateAction, selectedPairs: DuplicatePair[]) => {
    setShowDuplicateDialog(false);

    // 保存する新しい記事と、DBから消す既存の記事を決める
    let toSave = pendingNewArticles;
    let toRemove: Article[] = [];
    if (action === 'keep-new') {
      // 新しいものを優先：既存の重複記事はDBからも消す
      const kept = filterDuplicateArticles(accumulatedArticles, selectedPairs, true);
      toRemove = accumulatedArticles.filter(a => !kept.includes(a));
    } else if (action === 'keep-existing') {
      // 既存を優先：新しい重複記事は保存しない
      toSave = filterDuplicateArticles(pendingNewArticles, selectedPairs, false);
    }

    await finishPendingArticles(toSave, toRemove);
  };

  /**
   * 重複検出ダイアログをキャンセル（重複を気にせず、すべて追加する）
   */
  const handleDuplicateCancel = async () => {
    setShowDuplicateDialog(false);
    await finishPendingArticles(pendingNewArticles, []);
  };

  /** 重複ダイアログの結果をDBに反映する（保存→既存の削除） */
  const finishPendingArticles = async (toSave: Article[], toRemove: Article[]) => {
    const pdfId = pendingPdfId;
    setIsProcessingPDF(true);
    setProcessingStage('記事を保存しています…');
    const removedIds: string[] = [];
    try {
      const saved = await saveArticlesToCurrentNewsletter(toSave);
      setAccumulatedArticles(prev => [...prev, ...saved]);
      recordSavedArticleIds(pdfId, saved);

      for (const article of toRemove) {
        await deleteArticle(article.id);
        removedIds.push(article.id);
      }

      said(
        'extract',
        removedIds.length > 0
          ? `✓ 記事を${saved.length}件追加し、重なっていた古い記事を${removedIds.length}件削除しました`
          : `✓ 記事を${saved.length}件追加しました`
      );
    } catch (error) {
      console.error('❌ 記事保存エラー:', error);
      showError('記事を保存できませんでした。時間をおいて、もう一度PDFを追加してください。');
    } finally {
      setAccumulatedArticles(prev => prev.filter(a => !removedIds.includes(a.id)));
      setIsProcessingPDF(false);
      setProcessingStage(null);
      setSelectedPDF(null);
      setPendingPDFBase64(null);
      setPendingNewArticles([]);
      setPendingPdfId(null);
      setDetectedDuplicates([]);
    }
  };

  /**
   * 記事が更新された時の処理
   */
  const handleArticleUpdate = (articleId: string, updates: Partial<Article>) => {
    setAccumulatedArticles(prev =>
      prev.map(article =>
        article.id === articleId
          ? { ...article, ...updates, updated_at: new Date().toISOString() }
          : article
      )
    );
  };

  /**
   * 記事を削除する処理
   *
   * Supabaseに保存済みの記事はデータベースからも削除します。
   * 新規作成中の記事（IDが'a-'で始まる）はローカル状態からのみ削除します。
   */
  const handleArticleDelete = async (articleId: string) => {
    console.log('📍 handleArticleDelete開始:', articleId);

    try {
      // 新規作成中の記事かどうかを判定
      const isNewArticle = articleId.startsWith('a-');
      console.log('📍 記事タイプ:', isNewArticle ? '新規作成中' : 'Supabase保存済み');

      if (!isNewArticle) {
        // Supabaseに保存済みの記事の場合、データベースからも削除
        console.log('🗑️ Supabaseから記事を削除中…', articleId);
        await deleteArticle(articleId);
        console.log('✅ Supabaseから記事を削除しました');
      } else {
        console.log('📝 新規作成中の記事なので、ローカル状態からのみ削除します');
      }

      // ローカル状態から削除
      console.log('🗑️ ローカル状態から削除中…');
      setAccumulatedArticles(prev => {
        const filtered = prev.filter(article => article.id !== articleId);
        console.log('✅ ローカル状態から削除完了:', {
          削除前: prev.length,
          削除後: filtered.length
        });
        return filtered;
      });

      said('articles', '✓ 記事を削除しました');
      console.log('✅ handleArticleDelete完了');
    } catch (error: any) {
      console.error('❌ 記事削除エラー:', error);
      showError('記事を削除できませんでした。時間をおいてもう一度お試しください。');
      throw error; // エラーを再スロー
    }
  };

  /** 編集中の号から一覧に戻る（読み取り中なら確かめてから。戻った先で同じ号を開く） */
  const handleBackFromEdit = async () => {
    if (isProcessingPDF) {
      const ok = await appConfirm({
        title: 'PDFの読み取り中です。中止して一覧に戻りますか？',
        message: '読み取り中のPDFの記事は追加されません。すでに追加済みの記事は保存されています。',
        confirmLabel: '中止して戻る',
      });
      if (!ok) return;
    }
    setReturnToNewsletterId(editingNewsletterId);
    setActiveTab('saved');
    await handleResetNewsletter();
  };

  /** 画面の題の右の操作。一覧では「追加」、作成・編集の画面では「一覧に戻る」（ルール 6-1: 別の仕事はタブにしない） */
  const titleActions =
    activeTab === 'saved' ? (
      <Button icon={<Plus size={16} aria-hidden />} onClick={() => { setNotice(null); setActiveTab('pdf'); }}>
        追加
      </Button>
    ) : (
      <Button
        variant="text"
        icon={<ArrowLeft size={16} aria-hidden />}
        onClick={isEditMode && editingNewsletterId ? handleBackFromEdit : () => setActiveTab('saved')}
      >
        一覧に戻る
      </Button>
    );

  return (
    <div className="space-y-6">
      {/* 画面の題（パネルに入れない。ルール 3-5） */}
      <PageTitle
        actions={titleActions}
        sub={isEditMode && editingNewsletterId && activeTab === 'pdf' ? `${currentNewsletter?.title || '回覧板'}・編集中` : undefined}
      >
        回覧板
      </PageTitle>

      {/* 画面が切り替わったあとの結果（取り込みの結果など）。自分で閉じるまで出しておく */}
      {notice && (
        <Notice tone={notice.tone} className="flex flex-wrap items-center justify-between gap-2">
          <span>{notice.text}</span>
          <Button variant="text" onClick={() => setNotice(null)}>閉じる</Button>
        </Notice>
      )}

      {/* 今月の流れガイド。常に表示し、編集中はその号を対象にする（編集中に進捗チェックリストを見られる） */}
      <MonthlyGuide
        refreshKey={guideNavCount + (activeTab === 'saved' ? 0 : 1000) + (isEditMode ? 1 : 0)}
        focusNewsletterId={isEditMode ? editingNewsletterId : null}
        detailed={isEditMode}
        onCreateNew={() => setActiveTab('pdf')}
        onOpenNewsletter={(id) => {
          window.history.replaceState(null, '', `/admin#${id}`);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
          setActiveTab('saved');
          setGuideNavCount((k) => k + 1);
        }}
      />

      {/* 回覧板の追加・PDFの追加 */}
      {activeTab === 'pdf' && (
        <div className="space-y-6">
          {/* Newsletter未作成時: 作成フォーム */}
          {!currentNewsletter && (
            <Panel title="新しい回覧板">
              <div className="space-y-6">
                {/* 月号形式セクション */}
                <div className="space-y-4">
                  <h3 className="text-base font-bold text-slate-800">月号形式</h3>

                  <div className="flex gap-2">
                    <Field label="年" className="flex-1">
                      <select
                        value={selectedYear}
                        onChange={(e) => setSelectedYear(Number(e.target.value))}
                        className={selectClass}
                      >
                        {yearOptions.map(year => (
                          <option key={year} value={year}>{year}年</option>
                        ))}
                      </select>
                    </Field>
                    <Field label="月" className="flex-1">
                      <select
                        value={selectedMonth}
                        onChange={(e) => setSelectedMonth(Number(e.target.value))}
                        className={selectClass}
                      >
                        {monthOptions.map(month => (
                          <option key={month} value={month}>{month}月</option>
                        ))}
                      </select>
                    </Field>
                  </div>

                  <Button
                    variant="primary"
                    className="w-full"
                    onClick={handleCreateMonthlyNewsletter}
                    busy={isCreating}
                    busyLabel="追加中…"
                  >
                    {generateMonthlyTitle()}を追加
                  </Button>
                </div>

                {/* 自由な名前で作る */}
                <div className="space-y-4 border-t border-slate-200 pt-6">
                  <h3 className="text-base font-bold text-slate-800">表示するタイトル</h3>

                  <Field label="タイトル" hint="例: 特別号、臨時号、新年号" htmlFor="newsletter-custom-title">
                    <input
                      id="newsletter-custom-title"
                      type="text"
                      value={newsletterTitle}
                      onChange={(e) => { setNewsletterTitle(e.target.value); said('custom', null); }}
                      className={inputClass}
                    />
                  </Field>

                  <div className="flex flex-col gap-2">
                    <Button
                      className="w-full"
                      busy={isCreating}
                      onClick={() => {
                        // 名前が空なら押したところで伝える（ボタンは無効にしない。ルール 4-4）
                        if (!newsletterTitle.trim()) {
                          said('custom', 'タイトルを入力してください。');
                          return;
                        }
                        handleCreateCustomNewsletter();
                      }}
                    >
                      この名前で追加
                    </Button>
                    <Said text={saidOf('custom')} />
                  </div>
                </div>
              </div>
            </Panel>
          )}

          {/* Newsletter作成後: PDF追加セクション */}
          {currentNewsletter && (
            <div className="space-y-6">
              {/* PDFアップロードセクション */}
              <Panel
                title={isEditMode ? 'PDFを追加' : currentNewsletter.title}
                actions={
                  isEditMode ? (
                    <Button
                      variant="text"
                      className="w-11 px-0"
                      aria-label="閉じる"
                      onClick={() => {
                        setReturnToNewsletterId(editingNewsletterId);
                        cancelInFlight();
                        setSelectedPDF(null);
                        setIsEditMode(false);
                        setEditingNewsletterId(null);
                        setCurrentNewsletter(null);
                        setAccumulatedArticles([]);
                        setUploadedPDFs([]);
                        setActiveTab('saved');
                      }}
                    >
                      <X size={20} aria-hidden />
                    </Button>
                  ) : (
                    <Button variant="text" onClick={handleResetNewsletter}>
                      閉じる
                    </Button>
                  )
                }
              >
                {/* 作成中の号の情報（新規作成時のみ表示） */}
                {!isEditMode && (
                  <p className="mb-4 text-sm text-slate-600">
                    記事 {accumulatedArticles.length} 件
                    {uploadedPDFs.length > 0 && `・PDF ${uploadedPDFs.length} 件`}
                    。追加した記事はその時点で保存されるので、閉じても消えません。
                  </p>
                )}

                <div className="space-y-6">
                  {/* 抽出モード選択（選択肢が 2 つなのでラジオで全部見せる。ルール 4-7） */}
                  <fieldset className="space-y-2">
                    <legend className="mb-2 text-base font-bold text-slate-800">PDFの種類</legend>

                    {/* 選択肢1: 自治会のお知らせ */}
                    <label
                      className={`flex cursor-pointer items-start gap-2 rounded-md border p-4 ${
                        extractionMode === 'detailed'
                          ? 'border-primary-600 bg-primary-50'
                          : 'border-transparent bg-slate-100 hover:bg-slate-200'
                      }`}
                    >
                      <input
                        type="radio"
                        name="extraction-mode"
                        className="mt-1 h-4 w-4 shrink-0 accent-primary-600"
                        checked={extractionMode === 'detailed'}
                        onChange={() => setExtractionMode('detailed')}
                      />
                      <span className="min-w-0 flex-1">
                        <span className={`block text-base text-slate-800 ${extractionMode === 'detailed' ? 'font-bold' : ''}`}>自治会のお知らせ</span>
                        <span className="mt-1 block text-sm text-slate-600">「関ヶ谷だより」「会報ふれあい」など。AIが記事ごとに読み取り、要約つきの記事にします。</span>
                        <span className="mt-1 block text-sm text-slate-600">読み取りに1〜3分ほどかかります。</span>
                      </span>
                    </label>

                    {/* 選択肢2: 地域の知らせ */}
                    <label
                      className={`flex cursor-pointer items-start gap-2 rounded-md border p-4 ${
                        extractionMode === 'brief'
                          ? 'border-primary-600 bg-primary-50'
                          : 'border-transparent bg-slate-100 hover:bg-slate-200'
                      }`}
                    >
                      <input
                        type="radio"
                        name="extraction-mode"
                        className="mt-1 h-4 w-4 shrink-0 accent-primary-600"
                        checked={extractionMode === 'brief'}
                        onChange={() => setExtractionMode('brief')}
                      />
                      <span className="min-w-0 flex-1">
                        <span className={`block text-base text-slate-800 ${extractionMode === 'brief' ? 'font-bold' : ''}`}>地域のお知らせ</span>
                        <span className="mt-1 block text-sm text-slate-600">チラシ・ポスター（学校だより・地域の催しなど）。PDFのまま載せ、題名と発行元だけAIが読み取ります。</span>
                        <span className="mt-1 block text-sm text-slate-600">1件あたり数秒で終わります。</span>
                      </span>
                    </label>
                  </fieldset>

                  {/* PDFインポート（地域のお知らせモード時） */}
                  {extractionMode === 'brief' && (
                    <div className={`${areaClass} space-y-2`}>
                      <input
                        type="file"
                        accept="application/pdf,image/jpeg,image/png,image/webp"
                        multiple
                        onChange={(e) => {
                          if (e.target.files && e.target.files.length > 0) {
                            said('bulk', null);
                            handleBulkImport(e.target.files);
                            e.target.value = '';
                          }
                        }}
                        className="hidden"
                        id="pdf-bulk"
                        disabled={isBulkImporting || !currentNewsletter}
                      />
                      <p className="text-sm text-slate-600">1件でも複数でもまとめて登録できます。写真（JPG・PNG）は1枚ずつ PDF にして登録します。</p>
                      <div className="flex flex-col gap-2 md:flex-row md:items-center">
                        {isBulkImporting ? (
                          <span className={btnClass('primary', 'cursor-wait')} role="status">
                            <Loader2 size={16} className="animate-spin" aria-hidden />
                            {bulkProgress.current}/{bulkProgress.total}件 取り込み中…
                          </span>
                        ) : (
                          <label htmlFor="pdf-bulk" className={btnClass('primary', 'cursor-pointer')}>
                            <Upload size={16} aria-hidden />
                            PDFか写真を追加
                          </label>
                        )}
                        <Said text={saidOf('bulk')} />
                      </div>
                    </div>
                  )}

                  {/* PDF選択（自治会のお知らせモード時のみ） */}
                  {extractionMode !== 'brief' && (
                  <>
                  <div className={`${areaClass} space-y-2`}>
                    <input
                      type="file"
                      accept="application/pdf,image/jpeg,image/png,image/webp"
                      multiple
                      onChange={handlePDFSelect}
                      className="hidden"
                      id="pdf-add"
                    />
                    {selectedPDF ? (
                      <p className="flex min-w-0 items-center gap-2 text-base text-slate-800">
                        <FileText size={16} className="shrink-0 text-primary-600" aria-hidden />
                        <span className="min-w-0 break-all">{selectedPDF.name}</span>
                        <span className="shrink-0 text-sm text-slate-600">{(selectedPDF.size / 1024 / 1024).toFixed(2)} MB</span>
                      </p>
                    ) : (
                      <p className="text-sm text-slate-600">PDF か写真（JPG・PNG）を選びます。最大10MBまで。</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <label htmlFor="pdf-add" className={btnClass('secondary', 'cursor-pointer')}>
                        <Upload size={16} aria-hidden />
                        ファイルを選択
                      </label>
                      {selectedPDF && !isProcessingPDF && (
                        <Button variant="text" onClick={() => { setSelectedPDF(null); said('pdfSelect', null); }}>
                          選択を解除
                        </Button>
                      )}
                    </div>
                    <Said text={saidOf('pdfSelect')} />
                  </div>

                  {isProcessingPDF ? (
                    <div className="space-y-2">
                      <ProcessingIndicator
                        label={processingStage ?? '処理しています…'}
                        sublabel="このままお待ちください。内容の量によって1〜3分ほどかかります。"
                      />
                      <Button
                        className="w-full md:w-auto"
                        onClick={() => {
                          cancelInFlight();
                          setSelectedPDF(null);
                          said('extract', '✓ 読み取りをキャンセルしました。このPDFの記事は追加していません。');
                        }}
                      >
                        キャンセル
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2 md:flex-row-reverse md:items-center md:justify-start">
                      <Button
                        variant="primary"
                        icon={<Sparkles size={16} aria-hidden />}
                        onClick={() => {
                          // ファイルが無いときは押したところで伝える（ボタンは無効にしない。ルール 4-4）
                          if (!selectedPDF) {
                            said('extract', '先に「ファイルを選択」で PDF を選んでください。');
                            return;
                          }
                          said('extract', null);
                          handlePDFSelectAndExtractMetadata();
                        }}
                      >
                        記事を抽出
                      </Button>
                      <Said text={saidOf('extract')} />
                    </div>
                  )}
                  </>
                  )}
                </div>
              </Panel>

              {/* 登録済みPDF一覧 */}
              {uploadedPDFs.length > 0 && (
                <Panel title={`登録済みPDF（${uploadedPDFs.length}件）`} actions={<Said text={saidOf('pdfs')} />}>
                  <ul className="divide-y divide-slate-200">
                    {uploadedPDFs.map((pdf) => (
                      <li
                        key={pdf.pdfId}
                        className="flex flex-col gap-2 py-2 md:flex-row md:items-center md:justify-between"
                      >
                        <div className="flex min-w-0 items-start gap-2">
                          <FileText size={16} className="mt-1 shrink-0 text-primary-600" aria-hidden />
                          <div className="min-w-0">
                            <p className="text-base font-bold text-slate-800">
                              {pdf.title}
                              {pdf.issueNumber && (
                                <span className="ml-2 text-sm font-normal text-slate-600">{pdf.issueNumber}</span>
                              )}
                            </p>
                            <p className="break-all text-sm text-slate-600">
                              {pdf.articleCount}件の記事・{pdf.file.name}・{new Date(pdf.uploadedAt).toLocaleTimeString('ja-JP')}
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="text"
                          className="self-start md:self-auto"
                          icon={<Trash2 size={16} aria-hidden />}
                          onClick={() => handleDeletePDF(pdf.pdfId)}
                        >
                          削除
                        </Button>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}

              {/* 記事一覧表示 */}
              {accumulatedArticles.length > 0 && (
                <Panel
                  title={isEditMode ? `記事一覧（${accumulatedArticles.length}件）` : `抽出した記事（${accumulatedArticles.length}件）`}
                  actions={
                    <>
                      <span className="text-sm text-slate-600">記事は追加した時点で保存済み</span>
                      <Said text={saidOf('articles')} />
                    </>
                  }
                >
                  <ArticleList
                    articles={accumulatedArticles}
                    categories={MOCK_CATEGORIES}
                    onArticleUpdate={handleArticleUpdate}
                    onArticleDelete={handleArticleDelete}
                  />
                </Panel>
              )}
            </div>
          )}
        </div>
      )}

      {/* 保存済み一覧（NewsletterList がパネルを持つので、ここでは包まない。ルール 3-3） */}
      {activeTab === 'saved' && (
        <NewsletterList
          key={guideNavCount}
          onEditNewsletter={handleStartEdit}
          returnToNewsletterId={returnToNewsletterId}
          onCreateNew={() => setActiveTab('pdf')}
        />
      )}

      {/* PDFメタデータ入力ダイアログ */}
      <PDFMetadataDialog
        isOpen={showMetadataDialog}
        fileName={selectedPDF?.name || ''}
        suggestedTitle={suggestedMetadata.suggestedTitle}
        suggestedIssueNumber={suggestedMetadata.suggestedIssueNumber}
        suggestedPublisher={suggestedMetadata.suggestedPublisher}
        publisherOptions={publisherOptions}
        onConfirm={handleConfirmMetadataAndExtractArticles}
        onCancel={handleCancelMetadata}
      />

      {/* メタデータ解析中のローディング表示 */}
      {isMetadataLoading && (
        <div className="fixed inset-0 bg-black bg-opacity-40 flex items-center justify-center z-40 p-4">
          <div className="bg-white rounded-lg px-6 py-4 flex items-center gap-2" role="status">
            <Loader2 size={20} className="animate-spin text-primary-600" aria-hidden />
            <span className="text-base text-slate-800">PDFを解析中…</span>
          </div>
        </div>
      )}

      {/* 重複検出ダイアログ */}
      <DuplicateDetectionDialog
        isOpen={showDuplicateDialog}
        duplicates={detectedDuplicates}
        onConfirm={handleDuplicateConfirm}
        onCancel={handleDuplicateCancel}
      />
    </div>
  );
};
