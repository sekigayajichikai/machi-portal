/**
 * 回覧板のお知らせ（毎月。「〇月号を公開しました」の文＋一部の記事のカルーセル）を LINE のメッセージに組み立てる
 *
 * 載せる記事の選び方（2026-12-01）:
 *   1. ☆を付けた記事（articles.is_pinned）を先頭に
 *   2. 続けて、残りの記事を重要度の高い順に 5 件
 *   合計は 10 件まで（LINE のカルーセルは 12 枚まで。最後の1枚を「回覧板を全部見る」に使う）
 * サムネイル: 記事の画像があればそれ。無ければ、記事のタイトルをそのまま大きな文字にした色つきの箱
 *   （画像は作らない。LINE の Flex は、画像の代わりに箱と文字を置ける）
 *
 * 画面: CircularCarousel.tsx（管理画面「回覧板のお知らせ」）。送信は週次配信と同じ line-broadcast
 */

import type { Article, LineMessage } from '@cc-saas/shared';
import { siteUrl } from './weeklyDigestCore';
import { issuePath, articlePath, pdfPath } from '@/lib/issueLink';

/** 重要度の順に載せる件数（☆とは別に） */
export const CAROUSEL_BY_PRIORITY = 5;
/** 載せる記事の上限（☆＋重要度） */
export const CAROUSEL_MAX = 10;

const PRIORITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };

/** 住民に見せてよい記事か（下書き・非公開は載せない） */
export const isPublicArticle = (a: Article): boolean => a.visibility === 'public' || a.visibility === 'members-only';

/** 並べ方: 重要度 → 管理画面の並び順 → 新しい順 */
function byImportance(a: Article, b: Article): number {
  const p = (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9);
  if (p !== 0) return p;
  if (a.display_order !== null && b.display_order !== null) return a.display_order - b.display_order;
  if (a.display_order !== null) return -1;
  if (b.display_order !== null) return 1;
  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
}

/** カルーセルに載せる記事（☆を先頭に、続けて重要度の高い順に5件。合計10件まで） */
export function pickCarouselArticles(articles: Article[]): Article[] {
  const visible = articles.filter(isPublicArticle);
  const starred = visible.filter((a) => a.is_pinned).sort(byImportance);
  const rest = visible.filter((a) => !a.is_pinned).sort(byImportance).slice(0, CAROUSEL_BY_PRIORITY);
  return [...starred, ...rest].slice(0, CAROUSEL_MAX);
}

/** 記事の画像（サムネイル → 添付の最初の画像）。無ければ null */
export function articleImageUrl(a: Article): string | null {
  const att = (a.attachments ?? []).find((x: any) => x.type === 'image') as { url?: string } | undefined;
  return a.thumbnail_url || att?.url || null;
}

/**
 * 画像が無いときの箱の色と絵（カテゴリごと）。絵は絵文字（文字として送るので、画像を置く場所が要らない。
 * LINE の Flex は SVG を出せない）。カテゴリのキーは記事の category（admin / event / info など）
 */
const BOX_STYLES: Record<string, { color: string; icon: string }> = {
  admin: { color: '#3b6fb6', icon: '📝' }, // 会議・運営
  event: { color: '#1f8f8f', icon: '🗓️' }, // 行事・予定
  info: { color: '#6a8f2b', icon: '📢' }, // お知らせ
  facility: { color: '#b8860b', icon: '🏠' }, // 会館・施設
  culture: { color: '#8a4fa8', icon: '🎨' }, // 文化・サークル
  column: { color: '#7a6a58', icon: '✏️' }, // コラム
  safety: { color: '#d9541e', icon: '⚠️' }, // 防犯・防災
};
const BOX_DEFAULT = { color: '#1f8f8f', icon: '📄' };
/** タイトルの言葉で絵を決める（カテゴリの絵より優先。上から順に見る） */
const ICON_BY_WORD: Array<[RegExp, string]> = [
  [/詐欺|注意|不審|危険|防犯/, '⚠️'],
  [/防災|訓練|消火|避難|安否/, '🚒'],
  [/清掃|掃除|草刈|美化/, '🧹'],
  [/ごみ|ゴミ|資源|回収/, '🗑️'],
  [/どんど|焚き|火の用心/, '🔥'],
  [/餅|もち/, '🍡'],
  [/祭|まつり|盆踊|夜店/, '🎉'],
  [/休館|年末年始|会館/, '🏠'],
  [/会議|総会|決定|報告|議事/, '📝'],
  [/募集|参加者|申込|申し込み/, '🙋'],
  [/会費|集金|募金|寄付/, '💰'],
  [/こども|子ども|子供|育成/, '🧒'],
  [/敬老|高齢|シニア/, '👵'],
  [/予定|カレンダー|日程/, '🗓️'],
  [/公園|花|植/, '🌳'],
  [/映画|上映|コンサート|音楽/, '🎬'],
];
export function boxColorFor(a: Article): string {
  return (BOX_STYLES[a.category] ?? BOX_DEFAULT).color;
}
/** 画像が無いときに、タイトルの上に出す絵（絵文字1つ） */
export function boxIconFor(a: Article): string {
  const hit = ICON_BY_WORD.find(([re]) => re.test(a.title || ''));
  return hit ? hit[1] : (BOX_STYLES[a.category] ?? BOX_DEFAULT).icon;
}

/**
 * 画像が無いときに大きく出す文字＝記事のタイトルそのまま（2026-12-01。AI が縮めた見出し（5文字以内）は使わない。
 * 「会議報告」のように縮めると、何の記事か分からなくなるため）。長いタイトルは文字を小さくして折り返す
 */
export function boxTextFor(a: Article): string {
  return (a.title || a.headline || '').trim().replace(/\s+/g, ' ');
}
/** 箱の文字の大きさ（文字数で決める）。flex は LINE の Flex の size、cls は見本（画面）のクラス */
export function boxTextSize(text: string): { flex: string; cls: string } {
  const n = [...text].length;
  if (n <= 8) return { flex: 'xl', cls: 'text-2xl' };
  if (n <= 18) return { flex: 'lg', cls: 'text-xl' };
  return { flex: 'md', cls: 'text-base' };
}

/** 一言の行数の上限（LINE のカード。長すぎるとカードが縦に伸びる） */
export const NOTE_MAX_LINES = 12;

/**
 * 記事の本文（Markdown）を、LINE のカードに出せる素の文にする。
 * 先頭の見出し（### …）は、タイトルと重なるので外す。強調の記号を外し、箇条書きは「・」にする。改行は残す（空行は詰める）
 */
export function plainContent(a: Article): string {
  return (a.content || '')
    .replace(/\r/g, '')
    .replace(/^\s*#{1,6}\s+.*\n+/, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\\([*_#\[\]()])/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '・')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/**
 * カードの下の一言の既定＝短い要約（無ければ要約）。画面で書き直せる。
 * 本文をそのまま入れる案は、カードが長くなりすぎたので自動ではやらない（2026-12-01）。
 * 短い記事で本文を載せたいときは、画面の「本文を入れる」で plainContent を一言に入れてから削る
 */
export const cardNoteFor = (a: Article): string => (a.brief || a.summary || '').trim();

/** 記事の個別ページ（ポータル）。短い形 /a/<ID の先頭8文字>（lib/issueLink.ts） */
export const articleUrl = (a: Article): string => `${siteUrl()}${articlePath(a.id)}`;

/** PDF（チラシ）のリンク。短い形 /p/<年>/<月>/<ファイル名> にできるものはそれ、できなければ元の URL */
export const pdfLinkUrl = (url: string): string => {
  const path = pdfPath(url);
  return path ? `${siteUrl()}${path}` : url;
};

/** URL の下に小さく添える一言（カードがあるときだけ。LINE の文は文字の大きさを変えられないので、かっこ書きで控えめにする） */
export const SWIPE_NOTE = '（カードは横にめくれます）';
/** URL のあと、カードの前に置く一言（既定の文。画面で書き直せる。カードがあるときだけ付く） */
export const DEFAULT_LEAD_TEXT = 'まずはここだけ！今月の大事なお知らせ ↓';

/** 最初に送る文（号の名前を入れた既定の文。画面で書き直せる） */
export function defaultIntroText(issueTitle: string): string {
  return ['【関ヶ谷自治会 回覧板】', `${issueTitle}を公開しました。`].join('\n');
}

/** 記事1件のカード */
function articleBubble(a: Article, noteOverride?: string): Record<string, unknown> {
  const img = articleImageUrl(a);
  const text = boxTextFor(a);
  const note = (noteOverride ?? cardNoteFor(a)).trim();
  const hero = img
    ? { type: 'image', url: img, size: 'full', aspectRatio: '20:13', aspectMode: 'cover', action: { type: 'uri', uri: articleUrl(a) } }
    : {
        type: 'box',
        layout: 'vertical',
        backgroundColor: boxColorFor(a),
        height: '170px',
        justifyContent: 'center',
        alignItems: 'center',
        paddingAll: 'lg',
        spacing: 'sm',
        action: { type: 'uri', uri: articleUrl(a) },
        contents: [
          { type: 'text', text: boxIconFor(a), size: '3xl', align: 'center' },
          { type: 'text', text, color: '#ffffff', weight: 'bold', size: boxTextSize(text).flex, wrap: true, maxLines: 3, align: 'center' },
        ],
      };
  // 画像が無いカードは、上の箱にタイトルが出ているので、下には一言だけ出す（一言が無ければタイトル）
  const bodyTexts = img
    ? [
        { type: 'text', text: a.title || text, weight: 'bold', size: 'md', wrap: true, maxLines: 2 },
        ...(note ? [{ type: 'text', text: note, size: 'sm', color: '#555555', wrap: true, maxLines: NOTE_MAX_LINES }] : []),
      ]
    : [{ type: 'text', text: note || text, size: 'sm', color: '#555555', wrap: true, maxLines: NOTE_MAX_LINES }];
  return {
    type: 'bubble',
    size: 'kilo',
    hero,
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: bodyTexts,
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      contents: [{ type: 'button', style: 'primary', color: '#1f8f8f', height: 'sm', action: { type: 'uri', label: '記事を読む', uri: articleUrl(a) } }],
    },
  };
}

/**
 * 号のページ。短い形（/k/2026-12）にできる号はそれ、できなければ /?issue=<号ID>（lib/issueLink.ts）。
 * 公開側の CircularsView が、どちらの形でもこの号を最初に開く。others は同じ年月の号が無いかを確かめる一覧
 */
export const issueUrl = (issue: { id: string; title: string }, others: { id: string; title: string }[] = []): string => `${siteUrl()}${issuePath(issue, others)}`;

/** 号に付いている PDF（チラシ・おたよりなど。newsletters.source_pdf_urls の1件） */
export interface IssuePdf {
  url: string;
  label: string;
  publisher: string;
  /** 1ページ目の画像の URL（まだ無い・作れなかったときは '' ） */
  thumbnail: string;
}

/** 号の PDF の一覧（source_pdf_urls。文字列だけの古い形にも対応） */
export function issuePdfs(issue: { source_pdf_urls?: unknown[] | null }): IssuePdf[] {
  const seen = new Set<string>();
  const out: IssuePdf[] = [];
  for (const e of (issue.source_pdf_urls ?? []) as any[]) {
    const url: string = typeof e === 'string' ? e : e?.url;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const thumb: string = typeof e === 'string' ? '' : (e.thumbnail ?? '');
    out.push({
      url,
      label: ((typeof e === 'string' ? '' : e.label) || decodeURIComponent(url.split('/').pop() || 'PDF')).trim(),
      publisher: (typeof e === 'string' ? '' : e.publisher) || '',
      thumbnail: /^https:\/\//.test(thumb) ? thumb : '',
    });
  }
  return out;
}

/** 足した PDF を入れる位置の既定（3枚目） */
export const EXTRA_DEFAULT_POSITION = 3;

/**
 * PDF のカード（記事ではないチラシなどを推したいとき。2026-12-01「どんど焼きサポーター大々募集」）。
 * 絵は PDF の1ページ目の画像（縦長なので 3:4）。無ければ、名前を大きな文字にした箱
 */
function pdfBubble(p: IssuePdf, noteOverride?: string): Record<string, unknown> {
  const size = boxTextSize(p.label);
  const note = (noteOverride ?? p.publisher).trim();
  const hero = p.thumbnail
    ? { type: 'image', url: p.thumbnail, size: 'full', aspectRatio: '3:4', aspectMode: 'cover', action: { type: 'uri', uri: pdfLinkUrl(p.url) } }
    : {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#b8860b',
        height: '170px',
        justifyContent: 'center',
        alignItems: 'center',
        paddingAll: 'lg',
        spacing: 'sm',
        action: { type: 'uri', uri: pdfLinkUrl(p.url) },
        contents: [
          { type: 'text', text: '📄', size: '3xl', align: 'center' },
          { type: 'text', text: p.label, color: '#ffffff', weight: 'bold', size: size.flex, wrap: true, maxLines: 3, align: 'center' },
        ],
      };
  return {
    type: 'bubble',
    size: 'kilo',
    hero,
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        { type: 'text', text: p.label, weight: 'bold', size: 'md', wrap: true, maxLines: 2 },
        ...(note ? [{ type: 'text', text: note, size: 'sm', color: '#555555', wrap: true, maxLines: NOTE_MAX_LINES }] : []),
      ],
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      contents: [{ type: 'button', style: 'primary', color: '#1f8f8f', height: 'sm', action: { type: 'uri', label: 'チラシを見る', uri: pdfLinkUrl(p.url) } }],
    },
  };
}

/** カードの並び（記事のあいだに、足した PDF を position 枚目から入れる）。合計は 11 枚まで（最後のボタンのカードを足して 12 枚） */
export type CarouselItem = { kind: 'article'; article: Article } | { kind: 'pdf'; pdf: IssuePdf };
export function carouselItems(picked: Article[], extras: IssuePdf[], position: number): CarouselItem[] {
  const items: CarouselItem[] = picked.map((article) => ({ kind: 'article', article }));
  const at = Math.max(0, Math.min(items.length, Math.round(position) - 1));
  items.splice(at, 0, ...extras.map((pdf) => ({ kind: 'pdf' as const, pdf })));
  return items.slice(0, 11);
}

/** カードを見分ける名前（順番と一言を覚えるのに使う） */
export const itemKey = (it: CarouselItem): string => (it.kind === 'article' ? `a:${it.article.id}` : `p:${it.pdf.url}`);
/** カードの下の一言の既定（記事＝短い要約、PDF＝発行元） */
export const defaultNoteOf = (it: CarouselItem): string => (it.kind === 'article' ? cardNoteFor(it.article) : it.pdf.publisher);

/**
 * 手で付け替えた順番（order＝カードの名前の並び）に並べ直す。
 * order に無いカード（あとから☆を付けた記事など）は、もとの位置のまま入る
 */
export function orderItems(base: CarouselItem[], order: string[]): CarouselItem[] {
  if (order.length === 0) return base;
  const known = base.filter((it) => order.includes(itemKey(it))).sort((x, y) => order.indexOf(itemKey(x)) - order.indexOf(itemKey(y)));
  const out = [...known];
  base.forEach((it, i) => {
    if (!order.includes(itemKey(it))) out.splice(Math.min(i, out.length), 0, it);
  });
  return out;
}

/** 最後のカード: 「回覧板を全部見る」（この号のページ。前の号は、開いた先のページの上で選べる） */
function allBubble(issueTitle: string, issueLink: string): Record<string, unknown> {
  return {
    type: 'bubble',
    size: 'kilo',
    body: {
      type: 'box',
      layout: 'vertical',
      justifyContent: 'center',
      spacing: 'md',
      contents: [
        { type: 'text', text: issueTitle, weight: 'bold', size: 'lg', wrap: true, align: 'center' },
        { type: 'text', text: 'ほかの記事や、PDF版、前の号も見られます', size: 'sm', color: '#555555', wrap: true, align: 'center' },
      ],
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        { type: 'button', style: 'primary', color: '#1f8f8f', height: 'sm', action: { type: 'uri', label: '回覧板を全部見る', uri: issueLink } },
      ],
    },
  };
}

/** 送るメッセージ（文 → カルーセル）。載せる記事が無ければ文だけ */
/**
 * items は並べ終えたカード（carouselItems → orderItems）。notes はカードごとの一言の書き直し（無ければ既定）。
 * 文の並び（2026-12-01）: 最初の文 → 号のページの URL → カードへの一言 → 「（カードは横にめくれます）」
 * カードが無いときは、最初の文と URL だけ
 */
export function buildCircularMessages(issueTitle: string, issueLink: string, intro: string, lead: string, items: CarouselItem[], notes: Record<string, string> = {}): LineMessage[] {
  const tail = items.length > 0 ? [lead.trim(), SWIPE_NOTE].filter(Boolean) : [];
  const msgs: LineMessage[] = [{ type: 'text', text: [intro.trim(), issueLink, ...tail].join('\n') }];
  if (items.length > 0) {
    msgs.push({
      type: 'flex',
      altText: `${issueTitle}の回覧板を公開しました`,
      contents: { type: 'carousel', contents: [...items.map((it) => (it.kind === 'article' ? articleBubble(it.article, notes[itemKey(it)]) : pdfBubble(it.pdf, notes[itemKey(it)]))), allBubble(issueTitle, issueLink)] },
    });
  }
  return msgs;
}
