/**
 * イベントカード管理サービス
 */

import { getSupabaseClient } from '../supabaseClient.js';
import { fetchRowsForTrash, saveToTrash } from './trashService.js';

export interface EventCard {
  id: string;
  newsletter_id: string;
  title: string;
  event_date: string | null;
  event_time: string | null;
  event_location: string | null;
  linked_article_id: string | null;
  display_order: number;
  created_at: string;
  /** 主催団体（AI抽出。列が無い/未設定の場合はundefined） */
  organizer?: string | null;
  /** このイベントの抽出元PDFのURL（PDF抽出時のみ。列が無い/記事由来はnull/undefined） */
  source_pdf_url?: string | null;
  /** 種別: 'reserve'(要予約) / 'recurring'(連続) / 'open'(当日参加OK) / null(一般)。列が無い場合はundefined */
  category?: 'reserve' | 'recurring' | 'open' | null;
  /** 性質: 'community'(地域交流) / 'support'(福祉・健康支援) / 'class'(定例教室) / null。列が無い場合はundefined */
  kind?: 'community' | 'support' | 'class' | null;
  /** 週次LINE配信のトピック候補（1枚ものチラシ・複数掲載・AI判定から。列が無い場合はundefined） */
  weekly_topic?: boolean | null;
  /** weekly_topic の根拠（例: 単独チラシ / 複数掲載 / 年1回の芸術祭） */
  topic_reason?: string | null;
  /** 申込締切日 YYYY-MM-DD（要予約イベント。不明なら null。列が無い場合はundefined） */
  apply_deadline?: string | null;
  /** 対象者（例: 65歳以上）。週次配信の一押し・申込受付中に添える。列が無い場合はundefined */
  target_audience?: string | null;
  /** 参加費（例: 無料 / 400円/回） */
  fee?: string | null;
  /** 紹介文（1〜2文・60字程度）。週次配信の一押しと予定ページ(/?event=<ID>)に表示。列が無い場合はundefined */
  description?: string | null;
  /** 週次配信（今週のお知らせ）に載せない（役員向け会議など）。公開カレンダーには影響しない。列が無い場合はundefined */
  digest_exclude?: boolean | null;
  /** 一押しカードに載せるチラシ画像の切り出し位置（0=上端〜1=下端。横長チラシなら左〜右）。null は上端（旧。hero_crop に置き換え） */
  hero_crop_y?: number | null;
  /** 一押しカードの画像の切り出し（x,y: 0〜1 の位置、scale: 拡大率 1〜3）。null は上端・等倍 */
  hero_crop?: { x: number; y: number; scale: number; page?: number } | null;
  /**
   * 一押しカードに載せる画像の元を人が選んだもの。
   * 'pdf'=由来PDF（チラシ）の1ページ目 / 'photo'=リンク記事の写真 / 'newsletter_pdf'=出典号の先頭PDF。
   * null は自動（チラシ → 記事の写真 → 号の先頭PDF の順）。列が無い場合はundefined
   */
  hero_source?: 'pdf' | 'photo' | 'newsletter_pdf' | null;
}

/** 公開カレンダー表示用に、出典（リンク記事・由来PDF）を含めたイベントカード */
export interface PublicEventCard extends EventCard {
  /** リンク記事（linked_article_id先。無ければnull）。thumbnail_url / attachments は一押しカードの写真用 */
  linked_article?: {
    id: string;
    title: string;
    source: string | null;
    thumbnail_url?: string | null;
    attachments?: Array<{ type?: string; url?: string; label?: string }> | null;
    /** 記事の載っている号（管理画面の取得でだけ入る） */
    newsletter_id?: string;
    /** 記事の載っている号の状態（draft / published / archived。公開中でなければ住民は記事を開けない） */
    newsletter_status?: string | null;
  } | null;
  /** 出典号の状態（includeDraftNewsletters で下書きの号も取ったときに見分ける用） */
  newsletter_status?: string | null;
  /** 出典号の元PDF（source_pdf_url が無い場合のフォールバック＝号の先頭PDF） */
  newsletter_pdf_url?: string | null;
  /** 出典PDFの表示名（「にしかぜ」等。source_pdf_urls のlabel/publisherから解決） */
  source_pdf_label?: string | null;
  /** 出典号のタイトル（個別ページの「◯月号より」表示用。getPublishedEventCardById のみ） */
  newsletter_title?: string | null;
}

export async function getEventCards(newsletterId: string): Promise<EventCard[]> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase未接続');
  const { data, error } = await supabase
    .from('event_cards')
    .select('*')
    .eq('newsletter_id', newsletterId)
    .order('event_date', { ascending: true, nullsFirst: false })
    .order('display_order');
  if (error) throw error;
  return data || [];
}

/** 号をまたいだイベントカード（重複判定用に号の題名を添える） */
export type EventCardWithNewsletter = EventCard & { newsletter_title: string | null; newsletter_status: string | null };

/**
 * 指定日以降のイベントカードを号をまたいで取得（イベント抽出の重複判定用）
 * 9月号の行事予定と10月号の行事予定のように、別の号に同じ予定が載ることがあるため、
 * 抽出時は「同じ号」だけでなく全部の号の登録済みカードと突き合わせる。
 */
export async function getEventCardsFrom(fromDate: string): Promise<EventCardWithNewsletter[]> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase未接続');
  const { data, error } = await supabase
    .from('event_cards')
    .select('*, newsletters(title,status)')
    .gte('event_date', fromDate)
    .order('event_date', { ascending: true });
  if (error) throw error;
  return (data || []).map((row: any) => {
    const { newsletters, ...card } = row;
    return { ...card, newsletter_title: newsletters?.title ?? null, newsletter_status: newsletters?.status ?? null };
  });
}

/**
 * 管理画面（予定タブ・号の予定カード・編集ダイアログ）用の予定カード。
 * 号の題名・状態・PDF一覧と、リンク記事（別の号の記事でもよい）の題名・写真・号名を添える。
 * 週次配信の画像の元（topicImageSource）にもそのまま渡せるよう PublicEventCard の形に揃える。
 */
export interface AdminEventCard extends PublicEventCard {
  newsletter_title: string | null;
  /** 号の状態（draft / published / archived） */
  newsletter_status: string | null;
  /** 号の発行日。同じ催しが2つの号に載っているとき、どちらが新しい案内かの目安に使う */
  newsletter_issue_date?: string | null;
  /** 号の元PDF一覧（由来PDFの選択肢） */
  newsletter_pdfs: PdfChoice[];
  /** リンク記事の載っている号の題名（同じ号なら出さない判断は画面側で） */
  linked_article_newsletter_title?: string | null;
}

/**
 * 管理画面用に予定カードを取得する（号の状態は問わない。下書き・旧版の号のカードも含む）。
 * - newsletterId … その号のカードだけ（号の画面）
 * - fromDate     … その日以降＋日付未定（予定タブの「今日以降」）
 * どちらも無ければ全件（予定タブの「過去も表示」）。日付順・日付未定は末尾。
 */
export async function getAdminEventCards(opts: { newsletterId?: string; fromDate?: string } = {}): Promise<AdminEventCard[]> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase未接続');
  let query = supabase.from('event_cards').select(ADMIN_CARD_SELECT);
  if (opts.newsletterId) query = query.eq('newsletter_id', opts.newsletterId);
  if (opts.fromDate) query = query.or(`event_date.gte.${opts.fromDate},event_date.is.null`);
  const { data, error } = await query
    .order('event_date', { ascending: true, nullsFirst: false })
    .order('display_order');
  if (error) throw error;
  return fillPdfLabelsAcross((data || []).map(toAdminEventCard), data || []);
}

/** 管理画面用に予定カードを1件取得する（編集ダイアログ用。無ければ null） */
export async function getAdminEventCardById(id: string): Promise<AdminEventCard | null> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase未接続');
  const { data, error } = await supabase.from('event_cards').select(ADMIN_CARD_SELECT).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const card = toAdminEventCard(data);
  if (card.source_pdf_url && !card.source_pdf_label) {
    // 由来PDFが他の号のものなら、その号の一覧から名前を補う
    const choices = await getNewsletterPdfChoices().catch(() => [] as NewsletterPdfChoice[]);
    const label = choices.flatMap((c) => c.pdfs).find((p) => p.url === card.source_pdf_url)?.label;
    if (label) card.source_pdf_label = label;
  }
  return card;
}

const ADMIN_CARD_SELECT =
  '*, newsletters(title,status,issue_date,source_pdf_url,source_pdf_urls), linked_article:articles!linked_article_id(id,title,source,thumbnail_url,attachments,newsletter_id,newsletters(title))';

/** 号の元PDF一覧（source_pdf_urls。古いデータは文字列の配列）を { url, label } の配列にする */
/** 号のPDF 1本（由来PDFの選択肢）。publisher は同じ題名のPDFを見分けるために添える */
export type PdfChoice = { url: string; label: string; publisher?: string };
type PdfSourceRow ={ source_pdf_urls?: unknown; source_pdf_url?: string | null } | null | undefined;
function parsePdfEntries(nl: PdfSourceRow): PdfChoice[] {
  const entries: unknown[] = Array.isArray(nl?.source_pdf_urls) ? nl.source_pdf_urls : [];
  const pdfs = entries
    .map((raw, i): PdfChoice | null => {
      if (typeof raw === 'string') return { url: raw, label: `PDF ${i + 1}` };
      const e = raw as { url?: string; label?: string; publisher?: string } | null;
      return e?.url ? { url: e.url, label: e.label || e.publisher || `PDF ${i + 1}`, publisher: e.publisher || '' } : null;
    })
    .filter((p): p is PdfChoice => !!p);
  if (pdfs.length === 0 && nl?.source_pdf_url) pdfs.push({ url: nl.source_pdf_url, label: 'PDF 1' });
  return pdfs;
}

/** 由来PDFの選択肢に使う、号ごとのPDF一覧 */
export interface NewsletterPdfChoice {
  newsletter_id: string;
  title: string;
  status: string;
  issue_date: string | null;
  pdfs: PdfChoice[];
}

/**
 * 下書きと公開中のすべての号のPDF一覧（発行日の新しい順。旧版は含めない）。
 * 予定の編集ダイアログの「由来PDF」で、予定の号と違う号のチラシも名前で選べるようにする（2026-10-27）。
 * 前の号の予定に次の号のチラシが付く（10月号の予定、チラシは11月号）のは毎月起きるため
 */
export async function getNewsletterPdfChoices(): Promise<NewsletterPdfChoice[]> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase未接続');
  const { data, error } = await supabase
    .from('newsletters')
    .select('id,title,status,issue_date,source_pdf_url,source_pdf_urls')
    .in('status', ['draft', 'published'])
    .order('issue_date', { ascending: false });
  if (error) throw error;
  return (data || []).map((nl) => ({
    newsletter_id: nl.id,
    title: nl.title ?? '',
    status: nl.status ?? '',
    issue_date: nl.issue_date ?? null,
    pdfs: parsePdfEntries(nl),
  }));
}

/**
 * 由来PDFの名前が自分の号のPDF一覧に無いカードに、他の号のPDF一覧から名前を補う（同じ一覧の中で見つかる分だけ。追加の問い合わせはしない）。
 * 予定の号と違う号のチラシが付いているカード（10月号の予定に11月号のチラシ）で「出典」や📎の名前が空になっていた
 */
function fillPdfLabelsAcross<T extends { source_pdf_url?: string | null; source_pdf_label?: string | null }>(cards: T[], rows: any[]): T[] {
  const byUrl = new Map<string, string>();
  for (const row of rows) for (const p of parsePdfEntries(row.newsletters)) if (!byUrl.has(p.url)) byUrl.set(p.url, p.label);
  return cards.map((c) => (c.source_pdf_url && !c.source_pdf_label && byUrl.has(c.source_pdf_url) ? { ...c, source_pdf_label: byUrl.get(c.source_pdf_url)! } : c));
}

function toAdminEventCard(row: any): AdminEventCard {
  const nl = row.newsletters;
  const pdfs = parsePdfEntries(nl);
  const { newsletters: _n, linked_article, ...card } = row;
  const { newsletters: articleNl, ...article } = linked_article ?? {};
  return {
    ...card,
    linked_article: linked_article ? article : null,
    linked_article_newsletter_title: linked_article ? (articleNl?.title ?? null) : null,
    newsletter_pdf_url: pdfs[0]?.url ?? null,
    source_pdf_label: card.source_pdf_url ? (pdfs.find((p) => p.url === card.source_pdf_url)?.label ?? null) : null,
    newsletter_title: nl?.title ?? null,
    newsletter_status: nl?.status ?? null,
    newsletter_issue_date: nl?.issue_date ?? null,
    newsletter_pdfs: pdfs,
  };
}

/** 複数の号のイベントカードをまとめて取得（日付の近い順、日付未定は末尾） */
export async function getEventCardsForNewsletters(newsletterIds: string[]): Promise<EventCard[]> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase未接続');
  if (newsletterIds.length === 0) return [];
  const { data, error } = await supabase
    .from('event_cards')
    .select('*')
    .in('newsletter_id', newsletterIds)
    .order('event_date', { ascending: true, nullsFirst: false });
  if (error) throw error;
  return data || [];
}

/**
 * 公開中(status=published)の号に紐づくイベントカードをまとめて取得（日付昇順・日付未定は末尾）
 *
 * 出典表示用に、リンク記事(id/title/source)と出典号の元PDFを埋め込む。
 */
export async function getPublishedEventCards(
  previewNewsletterId?: string,
  opts: {
    /**
     * 下書きの号の予定も含める（週次配信用。2026-10-27）。公開前の号に入れた予定も配信の候補にするため。
     * 旧版（archived）は含めない。各カードに newsletter_status / newsletter_title が入る
     */
    includeDraftNewsletters?: boolean;
  } = {}
): Promise<PublicEventCard[]> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase未接続');

  let query = supabase
    .from('event_cards')
    .select(
      '*, newsletters!inner(status,title,source_pdf_url,source_pdf_urls), linked_article:articles!linked_article_id(id,title,source,thumbnail_url,attachments,newsletters(status))'
    );
  // 通常は公開済みのみ。公開プレビュー時はプレビュー対象号（下書き）も含めるため、
  // SQLでは status で絞らずJS側で「公開済み or プレビュー号」を残す。下書きも含める指定のときは JS 側で旧版だけ外す
  if (!previewNewsletterId && !opts.includeDraftNewsletters) {
    query = query.eq('newsletters.status', 'published');
  }
  const { data, error } = await query.order('event_date', { ascending: true, nullsFirst: false });
  if (error) throw error;

  const rows = opts.includeDraftNewsletters
    ? (data || []).filter((row: any) => row.newsletters?.status === 'published' || row.newsletters?.status === 'draft')
    : previewNewsletterId
      ? (data || []).filter(
          (row: any) =>
            row.newsletters?.status === 'published' || row.newsletter_id === previewNewsletterId
        )
      : data || [];

  const cards = rows.map((row: any): PublicEventCard => {
    const nl = row.newsletters;
    // source_pdf_urls は { url, label, publisher, ... } のオブジェクト配列（古いデータは文字列）
    const entries: any[] = Array.isArray(nl?.source_pdf_urls) ? nl.source_pdf_urls : [];
    const firstUrl =
      (entries[0] && (typeof entries[0] === 'string' ? entries[0] : entries[0].url)) ||
      nl?.source_pdf_url ||
      null;
    const { newsletters: _n, linked_article, ...card } = row;

    // 由来PDF（card.source_pdf_url）があればそのラベルを解決
    let source_pdf_label: string | null = null;
    if (card.source_pdf_url) {
      const matched = entries.find(
        (e: any) => e && typeof e !== 'string' && e.url === card.source_pdf_url
      );
      source_pdf_label = (matched?.label || matched?.publisher || null) as string | null;
    }

    // リンク記事の号の状態（公開中でなければ住民は記事を開けないので、リンク先の判定に使う）
    const { newsletters: articleNl, ...articleRest } = linked_article ?? {};
    return {
      ...card,
      linked_article: linked_article ? { ...articleRest, newsletter_status: articleNl?.status ?? null } : null,
      newsletter_pdf_url: firstUrl,
      source_pdf_label,
      newsletter_status: nl?.status ?? null,
      newsletter_title: nl?.title ?? null,
    };
  });
  // 由来PDFが他の号のもの（前の号の予定に次の号のチラシ）でも、同じ一覧にその号があれば名前を補う
  return fillPdfLabelsAcross(cards, data || []);
}

/**
 * 予定カード1件を個別URL（/?event=<ID>）表示用に取得する。
 *
 * 公開中(status=published)の号に紐づくカードだけを返す（下書きの号のカードは null）。
 * 出典表示用にリンク記事(id/title/source)と号のPDF情報を埋め込む（getPublishedEventCards と同じ形）。
 */
export async function getPublishedEventCardById(id: string): Promise<PublicEventCard | null> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase未接続');
  const { data, error } = await supabase
    .from('event_cards')
    .select(
      '*, newsletters!inner(status,title,source_pdf_url,source_pdf_urls), linked_article:articles!linked_article_id(id,title,source)'
    )
    .eq('id', id)
    .eq('newsletters.status', 'published')
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const row: any = data;
  const nl = row.newsletters;
  const entries: any[] = Array.isArray(nl?.source_pdf_urls) ? nl.source_pdf_urls : [];
  const firstUrl =
    (entries[0] && (typeof entries[0] === 'string' ? entries[0] : entries[0].url)) || nl?.source_pdf_url || null;
  const { newsletters: _n, linked_article, ...card } = row;
  let source_pdf_label: string | null = null;
  if (card.source_pdf_url) {
    const matched = entries.find((e: any) => e && typeof e !== 'string' && e.url === card.source_pdf_url);
    source_pdf_label = (matched?.label || matched?.publisher || null) as string | null;
  }
  return {
    ...card,
    linked_article: linked_article ?? null,
    newsletter_pdf_url: firstUrl,
    source_pdf_label,
    newsletter_title: (nl?.title as string | undefined) ?? null,
  };
}

/**
 * マイグレーション未適用で未追加の列に起因するエラーなら、その列名を返す。
 * organizer / source_pdf_url など、後から足した任意列に対応する。
 */
function missingColumnName(error: any): string | null {
  const msg = String(error?.message ?? '');
  const isColumnError = error?.code === 'PGRST204' || /column/i.test(msg);
  if (!isColumnError) return null;
  // PostgREST: Could not find the 'xxx' column ... / SQL: column "xxx" does not exist
  const m = msg.match(/'([a-z_]+)'/i) || msg.match(/"([a-z_]+)"/);
  return m ? m[1] : null;
}

export async function addEventCard(card: Omit<EventCard, 'id' | 'created_at'>): Promise<EventCard> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase未接続');

  // 未追加の列(organizer/source_pdf_url等)があればそれを外して再試行し、登録自体は通す
  let payload: Record<string, unknown> = { ...card };
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await supabase.from('event_cards').insert(payload).select().single();
    if (!error) return data;
    const col = missingColumnName(error);
    if (col && col in payload) {
      delete payload[col];
      continue;
    }
    throw error;
  }
  throw new Error('イベントカードの登録に失敗しました');
}

export async function updateEventCard(id: string, updates: Partial<EventCard>): Promise<EventCard> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase未接続');
  // 未追加の列（apply_deadline / kind 等）があればそれを外して再試行し、更新自体は通す
  let payload: Record<string, unknown> = { ...updates };
  for (let attempt = 0; attempt < 6; attempt++) {
    if (Object.keys(payload).length === 0) {
      const { data, error } = await supabase.from('event_cards').select('*').eq('id', id).single();
      if (error) throw error;
      return data;
    }
    const { data, error } = await supabase.from('event_cards').update(payload).eq('id', id).select().single();
    if (!error) return data;
    const col = missingColumnName(error);
    if (col && col in payload) {
      delete payload[col];
      continue;
    }
    throw error;
  }
  throw new Error('イベントカードの更新に失敗しました');
}

export async function deleteEventCard(id: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase未接続');
  const rows = await fetchRowsForTrash('event_cards', 'id', id);
  await saveToTrash('event_card', String(rows[0]?.title ?? '予定カード'), [{ table: 'event_cards', rows }]);
  const { error } = await supabase.from('event_cards').delete().eq('id', id);
  if (error) throw error;
}
