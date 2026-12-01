/**
 * 号の短いアドレス（2026-12-01）
 *
 * LINE の「回覧板のお知らせ」の文に載せる号のリンクを短くする。
 *   前: https://sekigayajichikai.vercel.app/?issue=<36文字のID>
 *   後: https://sekigayajichikai.vercel.app/k/2026-12
 * 年月は号の題名（「2026年12月号」）から取る。issue_date は発行した日（12月号なら 11/26 など）で、月がずれるので使わない。
 * 題名が「○年○月号」の形でない号や、同じ年月の号が2つあるときは、短くせず前の形（/?issue=<ID>）のままにする。
 * 前の形のリンクも、そのまま開ける（CircularsView が両方を受ける）。
 */

/** 題名から年月の鍵を取る（「2026年12月号」→「2026-12」）。取れなければ null */
export const issueKeyOf = (title: string | null | undefined): string | null => {
  const m = (title ?? '').normalize('NFKC').match(/^\s*(\d{4})年\s*(\d{1,2})月号\s*$/);
  if (!m) return null;
  const month = Number(m[2]);
  return month >= 1 && month <= 12 ? `${m[1]}-${String(month).padStart(2, '0')}` : null;
};

/** 開いているアドレスが /k/2026-12 の形なら、その鍵を返す */
export const issueKeyFromPath = (pathname: string): string | null => pathname.match(/^\/k\/(\d{4}-\d{2})\/?$/)?.[1] ?? null;

/**
 * 号のページの道（サイトのアドレスの後ろに付ける部分）。
 * others は、同じ年月の号がほかに無いかを確かめるための号の一覧（自分を含んでいてよい）
 */
export const issuePath = (issue: { id: string; title: string }, others: { id: string; title: string }[] = []): string => {
  const key = issueKeyOf(issue.title);
  const clash = key != null && others.some((n) => n.id !== issue.id && issueKeyOf(n.title) === key);
  return key && !clash ? `/k/${key}` : `/?issue=${issue.id}`;
};
