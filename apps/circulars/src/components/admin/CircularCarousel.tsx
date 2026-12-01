/**
 * 回覧板のお知らせ（管理画面「回覧板のお知らせ」タブ）
 *
 * 毎月の回覧板の公開を LINE で知らせる文と、一部の記事のカルーセルを、送る前に見本で確かめる画面。
 *   - 号を選ぶ → 載せる記事は自動で決まる（☆を付けた記事が先頭、続けて重要度の高い順に5件。合計10件まで）
 *   - 記事の ☆ はここで付け外しできる（articles.is_pinned。回覧板のページでも、同じ重要度の中で先に出る）
 *   - 右に LINE での見え方の見本。画像が無い記事は、見出しを大きな文字にした色つきの箱になる
 *   - 「この人に送る」で、選んだ相手にだけテストとして送る（相手の一覧は週次配信と共通）
 * 全員への配信は、まだこの画面には無い（見本で形を決めてから足す）。
 *
 * 組み立て: circularCarouselFlex.ts ／ 送信: Edge Function line-broadcast（週次配信と同じ）
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  getNewsletters,
  getArticlesByNewsletterId,
  updateArticle,
  sendLineMessages,
  listLineTestRecipients,
  type Article,
  type Newsletter,
  type LineTestRecipient,
} from '@cc-saas/shared';
import { Loader2, Newspaper, Send, Star } from 'lucide-react';
import { showError, showToast } from '@/components/ui/feedback';
import { siteUrl } from './weeklyDigestCore';
import { markAsTestMessages } from './weeklyFlex';
import { TestRecipientsButton } from './TestRecipients';
import {
  CAROUSEL_BY_PRIORITY,
  CAROUSEL_MAX,
  SWIPE_NOTE,
  DEFAULT_LEAD_TEXT,
  EXTRA_DEFAULT_POSITION,
  carouselItems,
  defaultNoteOf,
  plainContent,
  itemKey,
  orderItems,
  issuePdfs,
  type IssuePdf,
  articleImageUrl,
  boxColorFor,
  boxIconFor,
  boxTextFor,
  boxTextSize,
  buildCircularMessages,
  cardNoteFor,
  defaultIntroText,
  issueUrl,
  isPublicArticle,
  pickCarouselArticles,
} from './circularCarouselFlex';

const PRIORITY_LABEL: Record<string, string> = { high: '高', medium: '中', low: '低' };

export const CircularCarousel: React.FC = () => {
  const [issues, setIssues] = useState<Newsletter[]>([]);
  const [issueId, setIssueId] = useState('');
  const [articles, setArticles] = useState<Article[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  /** 最初に送る文。号を変えたら既定の文に戻す */
  const [intro, setIntro] = useState('');
  /** URL のあと、カードの前に置く一言 */
  const [lead, setLead] = useState(DEFAULT_LEAD_TEXT);

  /** 送る相手（週次配信の「この人に送る」と同じ一覧・同じ「最後に選んだ人」） */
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

  // 号（新しい順）。公開前の号も選べる（公開する前に見本を確かめるため）。最初はいちばん新しい号を選ぶ。
  // 関ヶ谷レポートの枠と、公開済みの号を直すための編集用の写し（parent_id あり）は出さない
  useEffect(() => {
    getNewsletters()
      .then((all) => {
        const rows = all.filter((n) => n.status !== 'archived' && !n.parent_id && !n.title.includes('関ヶ谷レポート'));
        const sorted = [...rows].sort((a, b) => (b.issue_date || '').localeCompare(a.issue_date || ''));
        setIssues(sorted);
        if (sorted[0]) setIssueId(sorted[0].id);
      })
      .catch((e) => showError(e?.message ?? '号の一覧を読めませんでした'));
    listLineTestRecipients().then(setRecipients).catch(() => undefined);
  }, []);

  const issue = issues.find((n) => n.id === issueId) ?? null;

  useEffect(() => {
    if (!issueId) return;
    setLoading(true);
    getArticlesByNewsletterId(issueId)
      .then((rows) => setArticles(rows.filter(isPublicArticle)))
      .catch((e) => showError(e?.message ?? '記事を読めませんでした'))
      .finally(() => setLoading(false));
  }, [issueId]);
  useEffect(() => {
    if (issue) setIntro(defaultIntroText(issue.title));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issueId, issues.length]);

  const picked = useMemo(() => pickCarouselArticles(articles), [articles]);

  /**
   * 足すカード（号の PDF。記事になっていないチラシなどを推したいとき）と、入れる位置（何枚目か）。
   * 号ごとに、このブラウザに覚える（まだ DB には保存していない。別のパソコンでは選び直す）
   */
  const pdfs = useMemo<IssuePdf[]>(() => (issue ? issuePdfs(issue as any) : []), [issue]);
  const [extraUrls, setExtraUrls] = useState<string[]>([]);
  const extraPos = EXTRA_DEFAULT_POSITION;
  /** 手で付け替えた順番（カードの名前の並び。空なら自動の順）と、カードごとの一言の書き直し */
  const [order, setOrder] = useState<string[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`circular-notice-extra:${issueId}`) ?? 'null');
      setExtraUrls(Array.isArray(saved?.urls) ? saved.urls : []);
      setOrder(Array.isArray(saved?.order) ? saved.order : []);
      setNotes(saved?.notes && typeof saved.notes === 'object' ? saved.notes : {});
    } catch {
      setExtraUrls([]);
      setOrder([]);
      setNotes({});
    }
  }, [issueId]);
  /** 足した PDF・順番・一言を、号ごとにこのブラウザに覚える */
  const persist = (next: { urls?: string[]; order?: string[]; notes?: Record<string, string> }) => {
    const data = { urls: next.urls ?? extraUrls, order: next.order ?? order, notes: next.notes ?? notes };
    setExtraUrls(data.urls);
    setOrder(data.order);
    setNotes(data.notes);
    try {
      localStorage.setItem(`circular-notice-extra:${issueId}`, JSON.stringify(data));
    } catch {
      /* 保存できなくても画面は動く */
    }
  };
  /** 選んだ順のまま（いまの号に無い URL は捨てる） */
  const extras = useMemo(() => extraUrls.map((u) => pdfs.find((p) => p.url === u)).filter((p): p is IssuePdf => !!p), [extraUrls, pdfs]);
  const items = useMemo(() => orderItems(carouselItems(picked, extras, extraPos), order), [picked, extras, extraPos, order]);
  /** カードを newIndex 番目（0始まり）へ動かす。動かしたら、いまの並び全体を「手で決めた順番」として覚える */
  const moveItem = (key: string, newIndex: number) => {
    const keys = items.map(itemKey);
    const from = keys.indexOf(key);
    if (from < 0) return;
    keys.splice(from, 1);
    keys.splice(Math.max(0, Math.min(keys.length, newIndex)), 0, key);
    persist({ order: keys });
  };
  /** PDF の付け外し。順番を手で決めているときは、足した PDF を 3枚目に入れる */
  const toggleExtra = (url: string) => {
    const on = extraUrls.includes(url);
    const urls = on ? extraUrls.filter((u) => u !== url) : [...extraUrls, url];
    const key = `p:${url}`;
    const nextOrder = order.length === 0 ? order : on ? order.filter((k) => k !== key) : [...order.slice(0, EXTRA_DEFAULT_POSITION - 1), key, ...order.slice(EXTRA_DEFAULT_POSITION - 1)];
    persist({ urls, order: nextOrder });
  };
  const pickedIds = useMemo(() => new Set(picked.map((a) => a.id)), [picked]);
  const messages = useMemo(() => (issue ? buildCircularMessages(issue.title, issue.id, intro, lead, items, notes) : []), [issue, intro, lead, items, notes]);
  /** 一覧は、載る記事を先に（載る順）、そのあとに載らない記事 */
  const listed = useMemo(() => [...picked, ...articles.filter((a) => !pickedIds.has(a.id))], [picked, articles, pickedIds]);

  /** ☆の付け外し（すぐ保存する） */
  const toggleStar = async (a: Article) => {
    setBusy(`star-${a.id}`);
    try {
      await updateArticle(a.id, { is_pinned: !a.is_pinned });
      setArticles((rows) => rows.map((r) => (r.id === a.id ? { ...r, is_pinned: !a.is_pinned } : r)));
    } catch (e: any) {
      showError(e?.message ?? '☆を保存できませんでした');
    } finally {
      setBusy(null);
    }
  };

  /** 選んだ相手にだけ、テストとして送る */
  const sendTest = async () => {
    if (!recipient || messages.length === 0) return;
    setBusy('send');
    try {
      await sendLineMessages('user', markAsTestMessages(messages), { to: recipient.line_user_id });
      showToast(`${recipient.name}さんに送りました（テスト配信）`);
    } catch (e: any) {
      showError(e?.message ?? '送れませんでした');
    } finally {
      setBusy(null);
    }
  };
  /** LINE に送らずに、形だけ確かめる */
  const validate = async () => {
    if (messages.length === 0) return;
    setBusy('validate');
    try {
      await sendLineMessages('validate', messages);
      showToast('LINE の形式チェックに通りました');
    } catch (e: any) {
      showError(e?.message ?? 'LINE の形式チェックに通りませんでした');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="bg-white p-6 rounded-2xl shadow border border-slate-200">
      <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
        <Newspaper size={20} className="text-emerald-600" />
        回覧板のお知らせ
      </h2>
      <p className="text-sm text-slate-500 mt-1">
        毎月の回覧板の公開を LINE で知らせる文と、一部の記事のカルーセルの見本です。載せる記事は、☆を付けた記事が先頭、続けて重要度の高い順に{CAROUSEL_BY_PRIORITY}件です（合計{CAROUSEL_MAX}件まで）。
      </p>

      <div className="grid gap-6 lg:grid-cols-2 mt-5">
        {/* 左: 号・文・記事の一覧 */}
        <div className="space-y-4 min-w-0">
          <label className="block text-xs font-bold text-slate-600">
            号
            <select value={issueId} onChange={(e) => setIssueId(e.target.value)} className="mt-1 w-full text-sm border border-slate-300 rounded-lg px-2 py-2 bg-white font-normal">
              {issues.length === 0 && <option value="">号がありません</option>}
              {issues.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                  {n.status !== 'published' ? '（公開前）' : ''}
                </option>
              ))}
            </select>
            {/* この号の回覧板のページを別のタブで開く。公開前の号は、公開後の見え方（/?preview=<号ID>。ログイン中の管理者だけ見られる） */}
            {issue && (
              <a
                href={issue.status === 'published' ? `/?issue=${issue.id}` : `/?preview=${issue.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-block font-bold text-blue-600 hover:underline"
              >
                この号の回覧板のページを開く{issue.status !== 'published' ? '（公開後の見え方）' : ''} ↗
              </a>
            )}
            {issue && issue.status !== 'published' && (
              <span className="mt-1 block font-bold text-amber-700">
                この号はまだ公開していません。見本は確かめられますが、テストで送っても、カードのリンク先（記事のページ）は開けません。
              </span>
            )}
          </label>

          <label className="block text-xs font-bold text-slate-600">
            最初に送る文
            <textarea value={intro} onChange={(e) => setIntro(e.target.value)} rows={3} className="mt-1 w-full text-sm border border-slate-300 rounded-lg px-2 py-2 font-normal" />
            <span className="font-normal text-slate-500">この文のあとに、この号のページの URL が付きます。</span>
          </label>

          <label className="block text-xs font-bold text-slate-600">
            URL のあとの一言（カードの前）
            <input value={lead} onChange={(e) => setLead(e.target.value)} className="mt-1 w-full text-sm border border-slate-300 rounded-lg px-2 py-2 font-normal" />
            <span className="font-normal text-slate-500">この一言のあとに「{SWIPE_NOTE}」が付きます。</span>
          </label>

          <div>
            <p className="text-xs font-bold text-slate-600">
              記事（{articles.length}件のうち {picked.length}件を載せます）
              <span className="ml-2 font-normal text-slate-500">☆を押すと、いちばん前に出せます</span>
            </p>
            {loading ? (
              <p className="mt-2 flex items-center gap-2 text-sm text-slate-500">
                <Loader2 size={16} className="animate-spin" /> 記事を読み込んでいます…
              </p>
            ) : (
              <ul className="mt-1 divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {listed.map((a) => {
                  const on = pickedIds.has(a.id);
                  const order = on ? picked.findIndex((p) => p.id === a.id) + 1 : null;
                  return (
                    <li key={a.id} className={`flex items-center gap-2 px-2 py-2 text-sm ${on ? '' : 'bg-slate-50 text-slate-400'}`}>
                      <button
                        onClick={() => toggleStar(a)}
                        disabled={!!busy}
                        title={a.is_pinned ? '☆を外す' : '☆を付けて、いちばん前に出す'}
                        aria-label={a.is_pinned ? '☆を外す' : '☆を付ける'}
                        className="shrink-0 p-1 rounded hover:bg-amber-50 disabled:opacity-50"
                      >
                        {busy === `star-${a.id}` ? <Loader2 size={18} className="animate-spin" /> : <Star size={18} className={a.is_pinned ? 'text-amber-500 fill-amber-400' : 'text-slate-300'} />}
                      </button>
                      <span className="shrink-0 w-6 text-center text-xs font-bold text-emerald-700">{order ?? ''}</span>
                      <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">重要度 {PRIORITY_LABEL[a.priority] ?? '-'}</span>
                      <span className="min-w-0 flex-1 truncate">{a.title}</span>
                      <span className="shrink-0 text-[10px] text-slate-400">{articleImageUrl(a) ? '画像あり' : '文字'}</span>
                    </li>
                  );
                })}
                {listed.length === 0 && <li className="px-3 py-3 text-sm text-slate-500">この号には、公開できる記事がありません。</li>}
              </ul>
            )}
          </div>

          {/* PDF を足す: 記事になっていないチラシなどを、カードとして入れる */}
          {pdfs.length > 0 && (
            <div>
              <p className="text-xs font-bold text-slate-600">
                PDF を足す（{extras.length}件）
                <span className="ml-2 font-normal text-slate-500">記事になっていないチラシなどを、カードとして入れられます</span>
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">足すと3枚目に入ります。順番は、下の「カードの順番と一言」で付け替えられます</p>
              <ul className="mt-1 divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-64 overflow-y-auto">
                {pdfs.map((p) => {
                  const on = extraUrls.includes(p.url);
                  return (
                    <li key={p.url} className="px-2 py-2 text-sm">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={on} onChange={() => toggleExtra(p.url)} />
                        <span className="min-w-0 flex-1 truncate">{p.label}</span>
                        <span className="shrink-0 text-[10px] text-slate-400 truncate max-w-[9rem]">{p.publisher}</span>
                        <span className="shrink-0 text-[10px] text-slate-400">{p.thumbnail ? '画像あり' : '文字'}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* カードの順番と一言: 番号を選ぶと、その位置へ動く。一言は、サムネイルの下に出る文 */}
          {items.length > 0 && (
            <div>
              <p className="text-xs font-bold text-slate-600">
                カードの順番と一言（{items.length}枚）
                <span className="ml-2 font-normal text-slate-500">番号を選ぶと順番が変わります。一言は、絵の下に出る文です（改行できます）</span>
                {(order.length > 0 || Object.keys(notes).length > 0) && (
                  <button onClick={() => persist({ order: [], notes: {} })} className="ml-2 font-normal text-blue-600 hover:underline">
                    自動の順番と一言に戻す
                  </button>
                )}
              </p>
              <ul className="mt-1 divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {items.map((it, i) => {
                  const key = itemKey(it);
                  const title = it.kind === 'article' ? it.article.title : it.pdf.label;
                  return (
                    <li key={key} className="px-2 py-2 text-sm space-y-1">
                      <div className="flex items-center gap-2">
                        <select value={i} onChange={(e) => moveItem(key, Number(e.target.value))} className="shrink-0 border border-slate-300 rounded px-1 py-1 bg-white font-bold text-emerald-700" aria-label="順番">
                          {items.map((_, n) => (
                            <option key={n} value={n}>
                              {n + 1}
                            </option>
                          ))}
                        </select>
                        <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{it.kind === 'article' ? '記事' : 'PDF'}</span>
                        <span className="min-w-0 flex-1 truncate font-bold">{title}</span>
                        {/* 短い記事で、押さなくても読めるようにしたいとき: 本文を一言に入れる（入れたあと、長ければ削る） */}
                        {it.kind === 'article' && plainContent(it.article) && (
                          <button onClick={() => persist({ notes: { ...notes, [key]: plainContent(it.article).slice(0, 300) } })} className="shrink-0 text-[11px] text-blue-600 hover:underline" title="記事の本文を、下の一言の欄に入れます">
                            本文を入れる
                          </button>
                        )}
                        {notes[key] !== undefined && (
                          <button
                            onClick={() => {
                              const next = { ...notes };
                              delete next[key];
                              persist({ notes: next });
                            }}
                            className="shrink-0 text-[11px] text-slate-500 hover:underline"
                            title="この一言を、自動の文に戻します"
                          >
                            戻す
                          </button>
                        )}
                      </div>
                      {/* 改行できる（Enter で改行。LINE のカードでもそのまま改行される） */}
                      <textarea
                        value={notes[key] ?? defaultNoteOf(it)}
                        onChange={(e) => persist({ notes: { ...notes, [key]: e.target.value } })}
                        placeholder="絵の下に出る一言（空にすると出しません）"
                        maxLength={300}
                        rows={Math.min(8, Math.max(2, (notes[key] ?? defaultNoteOf(it)).split('\n').length + 1))}
                        className="w-full text-xs border border-slate-300 rounded px-2 py-1.5 leading-relaxed"
                      />
                    </li>
                  );
                })}
              </ul>
              <p className="mt-0.5 text-[11px] text-slate-500">順番と一言は、号ごとにこのブラウザに覚えます。</p>
            </div>
          )}
        </div>

        {/* （左の続き）PDF を足す */}
        {/* 右: LINE での見え方の見本と、テスト送信 */}
        <div className="space-y-3 min-w-0">
          <p className="text-xs font-bold text-slate-600">LINE での見え方（見本）</p>
          <div className="rounded-xl bg-[#8cabd8] p-3 space-y-3">
            {/* 文 */}
            <div className="max-w-[85%] rounded-2xl bg-white px-3 py-2 text-sm whitespace-pre-wrap break-words">
              {intro.trim()}
              {'\n'}
              <span className="text-blue-600 underline break-all">{issue ? issueUrl(issue.id) : siteUrl()}</span>
              {items.length > 0 && `\n${[lead.trim(), SWIPE_NOTE].filter(Boolean).join('\n')}`}
            </div>
            {/* カルーセル（横にめくる） */}
            {items.length > 0 && issue && (
              <div className="flex gap-2 overflow-x-auto pb-2 snap-x">
                {items.map((it) => {
                  if (it.kind === 'pdf') {
                    const p = it.pdf;
                    return (
                      <div key={p.url} className="shrink-0 w-56 snap-start rounded-2xl bg-white overflow-hidden flex flex-col">
                        {p.thumbnail ? (
                          <img src={p.thumbnail} alt="" className="w-full aspect-[3/4] object-cover" />
                        ) : (
                          <div className="h-[170px] flex flex-col items-center justify-center gap-1 px-3 text-center text-white font-bold bg-[#b8860b]">
                            <span className="text-4xl leading-none" aria-hidden="true">📄</span>
                            <span className={`${boxTextSize(p.label).cls} leading-snug line-clamp-3`}>{p.label}</span>
                          </div>
                        )}
                        <div className="px-3 py-2 flex-1">
                          <p className="font-bold text-sm line-clamp-2">{p.label}</p>
                          {(notes[itemKey(it)] ?? p.publisher).trim() && <p className="mt-1 text-xs text-slate-600 whitespace-pre-wrap">{(notes[itemKey(it)] ?? p.publisher).trim()}</p>}
                        </div>
                        <div className="px-3 pb-3">
                          <div className="rounded-lg bg-[#1f8f8f] text-white text-center text-sm font-bold py-2">チラシを見る</div>
                        </div>
                      </div>
                    );
                  }
                  const a = it.article;
                  const img = articleImageUrl(a);
                  const text = boxTextFor(a);
                  const note = (notes[itemKey(it)] ?? cardNoteFor(a)).trim();
                  return (
                    <div key={a.id} className="shrink-0 w-56 snap-start rounded-2xl bg-white overflow-hidden flex flex-col">
                      {img ? (
                        <img src={img} alt="" className="w-full aspect-[20/13] object-cover" />
                      ) : (
                        <div className="h-[170px] flex flex-col items-center justify-center gap-1 px-3 text-center text-white font-bold" style={{ backgroundColor: boxColorFor(a) }}>
                          <span className="text-4xl leading-none" aria-hidden="true">{boxIconFor(a)}</span>
                          <span className={`${boxTextSize(text).cls} leading-snug line-clamp-3`}>{text}</span>
                        </div>
                      )}
                      {/* 画像が無いカードは、上の箱にタイトルが出ているので、下には一言だけ */}
                      <div className="px-3 py-2 flex-1">
                        {img && <p className="font-bold text-sm line-clamp-2">{a.title || text}</p>}
                        {img ? note && <p className="mt-1 text-xs text-slate-600 whitespace-pre-wrap">{note}</p> : <p className="text-xs text-slate-600 whitespace-pre-wrap">{note || text}</p>}
                      </div>
                      <div className="px-3 pb-3">
                        <div className="rounded-lg bg-[#1f8f8f] text-white text-center text-sm font-bold py-2">記事を読む</div>
                      </div>
                    </div>
                  );
                })}
                <div className="shrink-0 w-56 snap-start rounded-2xl bg-white overflow-hidden flex flex-col">
                  <div className="px-3 py-6 flex-1 flex flex-col items-center justify-center text-center gap-2">
                    <p className="font-bold">{issue.title}</p>
                    <p className="text-xs text-slate-600">ほかの記事や、PDF版、前の号も見られます</p>
                  </div>
                  <div className="px-3 pb-3 space-y-2">
                    <div className="rounded-lg bg-[#1f8f8f] text-white text-center text-sm font-bold py-2">回覧板を全部見る</div>
                  </div>
                </div>
              </div>
            )}
          </div>
          <p className="text-[11px] text-slate-500">見本は実物に近づけた絵です。文字の大きさや折り返しは、実機で少し変わります。下の「この人に送る」で確かめてください。</p>

          <div className="rounded-lg border border-slate-200 px-3 py-3 space-y-2">
            <p className="text-xs font-bold text-slate-700">テストで送る</p>
            <div className="flex flex-wrap items-center gap-2">
              <select value={recipient ? recipientId : ''} onChange={(e) => changeRecipient(e.target.value)} className="text-xs border border-slate-300 rounded-lg px-2 py-2 bg-white" title="相手の登録・削除は、右の「相手を登録」か、マスタのタブで行います">
                <option value="">{recipients.length === 0 ? '送る相手（未登録）' : '送る相手を選ぶ'}</option>
                {recipients.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <TestRecipientsButton onChanged={() => listLineTestRecipients().then(setRecipients).catch(() => undefined)} />
              <button onClick={sendTest} disabled={!!busy || !recipient || messages.length === 0} className="flex items-center gap-1 px-3 py-2 text-xs font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50">
                {busy === 'send' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} この人に送る
              </button>
              <button onClick={validate} disabled={!!busy || messages.length === 0} className="px-3 py-2 text-xs text-slate-600 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-50">
                {busy === 'validate' ? '確かめています…' : 'LINE の形式チェック（送らない）'}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">送るときは「＜テスト配信＞」が付きます。全員への配信は、この画面にはまだありません。</p>
          </div>
        </div>
      </div>
    </div>
  );
};
