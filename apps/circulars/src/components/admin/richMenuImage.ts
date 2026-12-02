/**
 * リッチメニューの定義（エディタ）→ 画像（canvas 2500×1686）と LINE のタップ領域（areas）を作る
 *
 * テンプレート:
 *   grid3x2 … 3列×2行の6タイル（いまの公式LINEのメニューと同じ）
 *   promo   … 大きな1枠（左2列ぶん）＋小さな2枠（登録促進メニュー用）
 *   promo_tall … 大きな1枠（左2列ぶん）＋右に縦長の1枠（登録促進メニュー用。2026-12-01）
 * タブ … 上部15%に2つか3つのタブ。押すと別のメニュー（エイリアス）に切り替わる（richmenuswitch）
 *   組は4つ（TAB_PAIRS）: ホーム／マイメニュー（登録済みの全員）、
 *   利用登録／ホーム／問い合わせ（未登録の人向け。3タブ。2026-12-01）、地区長・班長向け／防災訓練（後回し）、
 *   ホーム／マイメニュー／利用登録（管理者＝DX委員向け。住民に説明するとき、登録済み・未登録の両方のメニューを見せられる。2026-12-01。2枚目は同日に 問い合わせ → マイメニュー）
 *
 * 仕様: docs/リッチメニュー.md
 */

import { ICON_PREFIX, LINE_ICONS } from './richMenuIcons';

export const RM_W = 2500;
export const RM_H = 1686;

export type TileAction = { type: 'uri'; uri: string } | { type: 'message'; text: string } | { type: 'none' };

export interface Tile {
  icon: string; // 線画アイコン（'icon:radio' のように richMenuIcons.ts の key）か、絵文字1つ
  label: string; // 2行までは改行で
  sub?: string; // promo の大枠だけ: 説明文
  button?: string; // promo の大枠だけ: ボタン風の文言
  action: TileAction;
}

export interface TabsDef {
  /** このメニューが何番目のタブか（0 始まり） */
  position: number;
  /** タブの文言（2つか3つ。aliases と同じ数） */
  labels: string[];
  /** 各タブが切り替える先のエイリアスID（自分のタブは自分のエイリアス） */
  aliases: string[];
}

/** メニューの役割（管理画面のタブ。役割ごとに保存メニューは1つ） */
export type MenuRole = 'normal' | 'normal_2' | 'promo' | 'normal_pre' | 'inquiry_pre' | 'bosai' | 'admin_normal' | 'admin_inquiry' | 'admin_promo' | `custom_${string}`;
/**
 * 管理画面の「＋」で足したメニューの役割（custom_ で始まる。2026-12-01）。
 * 決まった役割（MENU_ROLES）と違い、保存行（definition.role）があるものだけが画面に出る。
 * タブは付けない1枚のメニューで、「予約」の段に入る（LINE に反映して、「出す相手を決める」で出したい人に紐づける）
 */
export const isCustomRole = (r: string): boolean => r.startsWith('custom_');
export const MENU_ROLES: MenuRole[] = ['normal', 'normal_2', 'promo', 'normal_pre', 'inquiry_pre', 'bosai', 'admin_normal', 'admin_inquiry', 'admin_promo'];
/** 管理画面での段分け: 誰に出るメニューか（2026-11-01。役割名だけでは対象者が読めなかったため） */
export type RoleGroup = 'registered' | 'unregistered' | 'admin' | 'reserved';
export const ROLE_GROUPS: Array<{ key: RoleGroup; label: string; note: string }> = [
  { key: 'registered', label: '利用登録済みの人に出る', note: 'ホーム｜マイメニュー の2タブ。「ホーム（1枚目）」を全員の既定にする' },
  { key: 'unregistered', label: '未登録の人に出る', note: '利用登録｜ホーム｜問い合わせ の3タブ。名簿GASが毎晩、未登録の人にだけ紐づける。全員の既定にはしない' },
  // 管理者（DX委員）は住民に説明する役なので、登録済みの人のメニューと、利用登録の両方を1つの組で見られるようにする（2026-12-01）
  { key: 'admin', label: '管理者に出る', note: 'ホーム｜マイメニュー｜利用登録 の3タブ。住民に説明するときに使う。1枚目を「管理者だけに反映」で紐づける。名簿GASはこの組に触らない' },
  // 予約: 中身と見せ方だけ先に作っておき、まだだれにも出さないメニュー（防災訓練。2026-12-01）。
  // 出す時期が来たら、LINE に反映して③で対象の人（班長・地区長）に紐づける。終わったら紐づけを外せば元のメニューに戻る
  { key: 'reserved', label: '予約（まだだれにも出していない）', note: '先に作っておくメニュー。「＋」で足したメニューもここに入る。出す時期が来たら、LINE に反映して「出す相手を決める」で対象の人に紐づける。それまではだれにも出ない' },
];
export const ROLES: Array<{ key: MenuRole; group: RoleGroup; label: string; hint: string }> = [
  { key: 'normal', group: 'registered', label: 'ホーム（1枚目）', hint: '全員の既定。上のタブで2枚目「マイメニュー」に切り替えられる' },
  { key: 'normal_2', group: 'registered', label: 'マイメニュー（2枚目）', hint: '全員向けの2枚目（登録内容・お問い合わせ）。「ホーム」とタブで切り替え' },
  { key: 'bosai', group: 'reserved', label: '防災訓練タブ（班長・地区長）', hint: '予約中。訓練の時期に、地区長・班長にだけ出す2枚目（エイリアス menu-leader / menu-bosai を登録するまで名簿GASは何もしない）' },
  { key: 'promo', group: 'unregistered', label: '利用登録（1枚目）', hint: '未登録の人にだけ紐づけて出す（名簿GASが毎晩同期）。上のタブで2枚目「ホーム（登録前）」・3枚目「問い合わせ（登録前）」に切り替えられる' },
  { key: 'normal_pre', group: 'unregistered', label: 'ホーム（登録前・2枚目）', hint: '利用登録の2枚目。未登録の人がタブで切り替えて見る。中身は登録済み向けの「ホーム」と同じ' },
  { key: 'inquiry_pre', group: 'unregistered', label: '問い合わせ（登録前・3枚目）', hint: '利用登録の3枚目。未登録の人がタブで切り替えて問い合わせる。タブが3つなので、登録済み向けの「問い合わせ」とは別に作る' },
  { key: 'admin_normal', group: 'admin', label: 'ホーム（管理者・1枚目）', hint: '管理者（DX委員）にだけ出す1枚目。「見え方を確かめる」の「管理者だけに反映」で紐づける。中身は「ホーム」と同じ' },
  // 役割の名前 admin_inquiry は、2枚目が「問い合わせ」だったころのまま（保存済みの行がこの名前なので変えない）。いまの中身はマイメニュー（2026-12-01）
  { key: 'admin_inquiry', group: 'admin', label: 'マイメニュー（管理者・2枚目）', hint: '管理者向けの2枚目。中身は登録済みの人の「マイメニュー（2枚目）」と連結' },
  { key: 'admin_promo', group: 'admin', label: '利用登録（管理者・3枚目）', hint: '管理者向けの3枚目。中身は未登録の人の「利用登録」と連結' },
];

/**
 * 連結（2026-12-01）: メニューの中身（タイル・レイアウト・色・下のバーの文言）は1か所で作り、
 * 同じ中身を使うメニューは、中身の元（ここの値の役割）といつも同じ内容にする。違うのは上のタブ（見せ方）だけ。
 *   ホーム（2026-12-01 に「通常」から呼び替え。住民に見える名前なので、スマホで見慣れた言葉にした） …… 登録済みの「ホーム（1枚目）」が元。未登録の人の2枚目・管理者の1枚目が同じ中身
 *   マイメニュー …… 登録済みの「マイメニュー（2枚目）」が元。管理者の2枚目が同じ中身（2026-12-01。それまでは「問い合わせ」と連結）
 *   問い合わせ …… 未登録の人の3枚目が元。同じ中身を使うメニューは、いまは無い
 *   利用登録 …… 未登録の人の1枚目が元。管理者の3枚目が同じ中身
 * 元を保存・LINE に反映すると、管理画面（RichMenuManager の syncLinked）が同じ中身のメニューも保存・反映する。
 * 元でないメニューの画面では中身を直せない（直せるのはタブだけ）。手持ちの画像は連結しない（タブの帯が違うので自動生成にする）
 */
export const LINKED_SOURCE: Partial<Record<MenuRole, MenuRole>> = {
  normal_pre: 'normal',
  admin_normal: 'normal',
  admin_inquiry: 'normal_2',
  admin_promo: 'promo',
};
/** 中身の一覧（管理画面の「① 中身を作る」に並べる。role は中身の元の役割） */
export const CONTENT_PAGES: Array<{ role: MenuRole; label: string }> = [
  { role: 'normal', label: 'ホーム' },
  { role: 'normal_2', label: 'マイメニュー' },
  { role: 'inquiry_pre', label: '問い合わせ' },
  { role: 'promo', label: '利用登録' },
  { role: 'bosai', label: '防災訓練' },
];

/**
 * タブの組（2つか3つのメニューがお互いに切り替わる）。
 * ラベルとエイリアスは組の全部で同じにし、「何枚目か（position）」だけ変える。
 * エイリアス名は名簿スプレッドシートの GAS（Jichikai_Line の gas/RichMenuSync.js の RICHMENU_ALIASES）と合わせること。
 */
export const TAB_PAIRS: Record<'normal' | 'bosai' | 'touroku' | 'admin', { labels: string[]; aliases: string[] }> = {
  /** ホーム ⇄ マイメニュー（登録済みの全員。1枚目を「全員の既定にする」） */
  normal: { labels: ['ホーム', 'マイメニュー'], aliases: ['menu-normal', 'menu-normal-2'] },
  /** 地区長・班長向け ⇄ 防災訓練（地区長・班長に紐づける。後回し） */
  bosai: { labels: ['いつもの', '防災訓練'], aliases: ['menu-leader', 'menu-bosai'] },
  /** 利用登録 ⇄ ホーム（登録前） ⇄ 問い合わせ（登録前）（未登録の人に紐づける。2026-12-01 に3タブへ）。名前は「利用登録」で統一（「登録のお願い」と2通りあった。2026-12-01 はなさんの決定） */
  touroku: { labels: ['利用登録', 'ホーム', '問い合わせ'], aliases: ['menu-touroku', 'menu-normal-pre', 'menu-toiawase-pre'] },
  /** ホーム ⇄ マイメニュー ⇄ 利用登録（管理者＝DX委員に紐づける。名簿GAS の RICHMENU_ALIASES には入れない＝GAS は触らない） */
  admin: { labels: ['ホーム', 'マイメニュー', '利用登録'], aliases: ['menu-admin', 'menu-admin-2', 'menu-admin-3'] },
};

/** 組から TabsDef を作る（配列は毎回コピーして、定義どうしで共有しない） */
function tabsOf(pair: { labels: string[]; aliases: string[] }, position: number): TabsDef {
  return { position, labels: [...pair.labels], aliases: [...pair.aliases] };
}

/**
 * 保存済みのタブ定義を、いまの組の形にそろえる。
 * 組のタブの数が増えたとき（未登録の人向けが2タブ → 3タブ）、古い2タブの定義のままだと3枚目へ行けないので、
 * 数が違うときだけ既定の文言・エイリアスに置き換える（何枚目かは役割で決まる）。数が同じなら手で直した文言を残す。
 * ただし、文言が「以前の既定」（RETIRED_TAB_LABELS）とまったく同じなら、手で直したものではないので、いまの既定に置き換える
 */
export function upgradeTabs(role: MenuRole, tabs: TabsDef | null): TabsDef | null {
  if (!tabs) return null;
  const want = defaultTabsFor(role);
  const retired = RETIRED_TAB_LABELS.some((old) => old.length === tabs.labels.length && old.every((l, i) => l === tabs.labels[i]));
  return !retired && tabs.labels.length === want.labels.length && tabs.aliases.length === want.aliases.length ? tabs : want;
}

/** 以前の既定のタブの文言。保存済みのメニューがこの並びのままなら、開いたときにいまの既定へ置き換える */
const RETIRED_TAB_LABELS: string[][] = [
  ['ホーム', '問い合わせ', '登録のお願い'], // 管理者の組。2026-12-01 に2枚目を「マイメニュー」へ
  ['ホーム', 'マイメニュー', '登録のお願い'], // 管理者の組。同日に3枚目を「利用登録」へ（名前を統一）
  ['登録のお願い', 'ホーム', '問い合わせ'], // 未登録の人の組。同上
];

/** 役割ごとの、「上にタブを付ける」をオンにしたときの既定（どの組の何枚目か） */
export function defaultTabsFor(role: MenuRole): TabsDef {
  switch (role) {
    case 'promo':
      return tabsOf(TAB_PAIRS.touroku, 0);
    case 'normal_pre':
      return tabsOf(TAB_PAIRS.touroku, 1);
    case 'inquiry_pre':
      return tabsOf(TAB_PAIRS.touroku, 2);
    case 'bosai':
      return tabsOf(TAB_PAIRS.bosai, 1);
    case 'normal_2':
      return tabsOf(TAB_PAIRS.normal, 1);
    case 'admin_normal':
      return tabsOf(TAB_PAIRS.admin, 0);
    case 'admin_inquiry':
      return tabsOf(TAB_PAIRS.admin, 1);
    case 'admin_promo':
      return tabsOf(TAB_PAIRS.admin, 2);
    default:
      return tabsOf(TAB_PAIRS.normal, 0);
  }
}

/**
 * 役割ごとの決まったエイリアス（タブ付きでないメニュー用）。
 * 登録し直すと richMenuId が変わるので、外部（名簿スプレッドシートのGAS）はこの名前で今のメニューを引く。
 * GAS: GET /v2/bot/richmenu/alias/menu-touroku → richMenuId
 */
export const ROLE_ALIASES: Partial<Record<MenuRole, string>> = {
  promo: 'menu-touroku',
};

export interface RichMenuDef {
  /** 役割（definition JSON の中に持つ。無い旧データは名前から推定） */
  role?: MenuRole;
  name: string;
  chatBarText: string;
  template: 'grid3x2' | 'promo' | 'promo_tall';
  colors: { bg: string; tile: string; tileBorder: string; text: string; tabOn: string; tabOff: string; tabOnText: string; tabOffText: string; accent: string };
  tabs: TabsDef | null;
  tiles: Tile[];
  /** 最後に LINE に登録したときの内容（menuSignature）。今の内容と違えば LINE は古いまま */
  registeredSig?: string;
  /**
   * Storage に保存した画像の元。'upload' は手でアップロードした画像（開いたときもその画像を使う）。
   * 'generated' か未設定（2026-10-29 より前の保存）は自動生成なので、開くたびに定義から作り直す（古い画像が残らないように）
   */
  imageSource?: 'upload' | 'generated';
}

/**
 * 同じ中身を使うメニューの定義を、中身の元の定義から作る。
 * prev はそのメニューの保存済みの定義（名前・タブの文言・LINE に登録した内容の署名 registeredSig を引き継ぐ）。
 * キーの順は、保存済みがあればその順のまま値だけ入れ替える（LINE に登録した内容と同じかを文字列で比べているため、
 * 順が変わると中身が同じでも「LINE は古い」と出てしまう）。無ければ save() が作る定義と同じ順
 */
export function linkedDefFrom(src: RichMenuDef, role: MenuRole, prev: RichMenuDef | null): RichMenuDef {
  const tiles = src.tiles.map((t) => ({ ...t, action: { ...t.action } }));
  if (prev) {
    return { ...prev, chatBarText: src.chatBarText, template: src.template, colors: src.colors, tiles, role, tabs: prev.tabs ? upgradeTabs(role, prev.tabs) : defaultTabsFor(role), imageSource: 'generated' };
  }
  return {
    name: SAMPLE_DEFS[role].name,
    chatBarText: src.chatBarText,
    template: src.template,
    colors: src.colors,
    tiles,
    role,
    tabs: defaultTabsFor(role),
    imageSource: 'generated',
  };
}

/** LINE に出る内容の署名（役割・registeredSig・imageSource は含めない）。登録済みの内容と比べるのに使う */
export function menuSignature(d: RichMenuDef): string {
  const { role: _role, registeredSig: _sig, imageSource: _src, ...rest } = d;
  return JSON.stringify(rest) + `#draw${DRAW_VERSION}`;
}
/**
 * 画像の描き方の版。描き方（renderRichMenu）を変えて、LINE に登録済みの画像が古くなるときに 1 つ増やす。
 * 増やすと、前に登録したメニューが管理画面で「LINE は古い」と出るので、反映し直す目印になる。
 *   2 … タブを「切り替えられる側＝枠のあるボタン＋▶、いま見ている側＝下線」に（2026-12-01）
 */
const DRAW_VERSION = 2;

export interface Area {
  bounds: { x: number; y: number; width: number; height: number };
  action: Record<string, unknown>;
}

/** 既定の配色（いまの公式LINEメニューの青緑） */
export const DEFAULT_COLORS: RichMenuDef['colors'] = {
  bg: '#1f8f8f',
  tile: '#d3e7e6',
  tileBorder: '#f3fafa',
  text: '#1c2b2b',
  tabOn: '#d3e7e6',
  tabOff: '#176a6a',
  tabOnText: '#1c2b2b',
  tabOffText: '#e6f2f2',
  accent: '#1f8f8f',
};
/** 防災訓練向けの配色（橙） */
export const BOSAI_COLORS: RichMenuDef['colors'] = {
  bg: '#d9541e',
  tile: '#fff1e6',
  tileBorder: '#ffd3b3',
  text: '#4a2400',
  tabOn: '#ffe1c2',
  tabOff: '#b3431a',
  tabOnText: '#7a3d00',
  tabOffText: '#ffe8d8',
  accent: '#d9541e',
};
/** 登録促進向けの配色（深い青緑＋黄） */
export const PROMO_COLORS: RichMenuDef['colors'] = {
  ...DEFAULT_COLORS,
  bg: '#2a6f6f',
  accent: '#2a6f6f',
};

export const TEMPLATES: Array<{ key: RichMenuDef['template']; label: string; tiles: number }> = [
  { key: 'grid3x2', label: '6タイル（3列×2行）', tiles: 6 },
  { key: 'promo', label: '登録促進（大1＋小2）', tiles: 3 },
  { key: 'promo_tall', label: '登録促進（大1＋縦長1）', tiles: 2 },
];

/** 通常メニューの6タイル（「通常メニュー」と「通常メニュー（登録前）」で同じ中身にする） */
function normalTiles(): Tile[] {
  return [
    { icon: 'icon:radio', label: '街角ラジオ', action: { type: 'uri', uri: 'https://sekigayajichikai.vercel.app/' } },
    { icon: 'icon:clipboard-list', label: '回覧板', action: { type: 'uri', uri: 'https://sekigayajichikai.vercel.app/' } },
    { icon: 'icon:calendar-days', label: '自治会\nカレンダー', action: { type: 'uri', uri: 'https://sekigaya-calendar.vercel.app/' } },
    { icon: 'icon:bus', label: 'バス時刻表', action: { type: 'uri', uri: 'https://sekigayajichikai.vercel.app/' } },
    { icon: 'icon:trash-2', label: 'ゴミ出し', action: { type: 'uri', uri: 'https://sekigayajichikai.vercel.app/' } },
    { icon: 'icon:megaphone', label: 'お知らせ', action: { type: 'uri', uri: 'https://sekigayajichikai.vercel.app/' } },
  ];
}

/** サンプル定義 */
export const SAMPLE_DEFS: Record<string, RichMenuDef> = {
  normal: {
    role: 'normal',
    name: '通常メニュー',
    chatBarText: 'メニューを開く',
    template: 'grid3x2',
    colors: DEFAULT_COLORS,
    tabs: tabsOf(TAB_PAIRS.normal, 0),
    tiles: normalTiles(),
  },
  normal_2: {
    role: 'normal_2',
    name: '通常メニュー 2枚目',
    chatBarText: 'メニューを開く',
    template: 'grid3x2',
    colors: DEFAULT_COLORS,
    tabs: tabsOf(TAB_PAIRS.normal, 1),
    tiles: [
      { icon: 'icon:user', label: 'マイページ', action: { type: 'uri', uri: 'https://liff.line.me/2009265243-QfQURcn1' } },
      // 送る文「お問い合わせ」で、名簿GAS（Inquiry.js）が種類のボタンを返す
      { icon: 'icon:circle-question-mark', label: 'お問い合わせ', action: { type: 'message', text: 'お問い合わせ' } },
    ],
  },
  normal_pre: {
    role: 'normal_pre',
    name: '通常メニュー（登録前）',
    chatBarText: 'メニューを開く',
    template: 'grid3x2',
    colors: DEFAULT_COLORS,
    tabs: tabsOf(TAB_PAIRS.touroku, 1),
    tiles: normalTiles(),
  },
  inquiry_pre: {
    role: 'inquiry_pre',
    name: '問い合わせ（登録前）',
    chatBarText: 'メニューを開く',
    template: 'grid3x2',
    colors: DEFAULT_COLORS,
    tabs: tabsOf(TAB_PAIRS.touroku, 2),
    tiles: [
      // 送る文「お問い合わせ」で、名簿GAS（Inquiry.js）が種類のボタンを返す
      // 3枚目は総合の窓口だけにする（登録についての質問は1枚目の「登録について質問する」から。2026-12-01）
      { icon: 'icon:circle-question-mark', label: 'お問い合わせ', action: { type: 'message', text: 'お問い合わせ' } },
    ],
  },
  promo: {
    role: 'promo',
    name: '登録促進メニュー',
    chatBarText: '利用登録はこちら',
    // 右の列は上下2つ（2026-12-01。縦長1つの promo_tall から変更）: 上＝登録のしかた、下＝登録について質問する
    template: 'promo',
    colors: PROMO_COLORS,
    tabs: tabsOf(TAB_PAIRS.touroku, 0),
    tiles: [
      {
        icon: 'icon:file-pen-line',
        label: 'まだ登録がお済みでない方へ',
        sub: '登録すると（1分）\n・いつものバス停の時刻表がすぐ出ます\n・災害のとき、支援の連絡を受けられます\n・役員・事務局に LINE で連絡できます',
        button: '利用登録フォームへ ›',
        action: { type: 'uri', uri: 'https://liff.line.me/2009265243-QfQURcn1' },
      },
      // 送る文「【利用登録の仕方】」で、名簿GAS（Main.js の HOWTO_CAROUSEL_TEXT）が登録のしかたのカルーセル（画像9枚）を返す。
      // 文を変えるときは GAS 側の定数も合わせる
      { icon: 'icon:clipboard-list', label: '登録のしかた', action: { type: 'message', text: '【利用登録の仕方】' } },
      // 「〇〇に関するお問い合わせ」は、種類を選んだことにして本文待ちになる（名簿GAS の Inquiry.js。登録のメリットと情報の守り方を先に返す）
      { icon: 'icon:message-circle-question-mark', label: '登録について\n質問する', action: { type: 'message', text: '利用登録に関するお問い合わせ' } },
    ],
  },
  // ---- 管理者（DX委員）向けの3タブ: ホーム｜マイメニュー｜利用登録。中身は住民に出ているものと同じにして、説明に使う ----
  admin_normal: {
    role: 'admin_normal',
    name: '通常（管理者）',
    chatBarText: 'メニューを開く',
    template: 'grid3x2',
    colors: DEFAULT_COLORS,
    tabs: tabsOf(TAB_PAIRS.admin, 0),
    tiles: normalTiles(),
  },
  admin_inquiry: {
    role: 'admin_inquiry',
    name: 'マイメニュー（管理者）',
    chatBarText: 'メニューを開く',
    template: 'grid3x2',
    colors: DEFAULT_COLORS,
    tabs: tabsOf(TAB_PAIRS.admin, 1),
    // 登録済みの人の「マイメニュー（2枚目）」と同じ中身（保存済みの元があれば、開くたびにそちらで作り直す）
    tiles: [
      { icon: 'icon:user', label: 'マイページ', action: { type: 'uri', uri: 'https://liff.line.me/2009265243-QfQURcn1' } },
      { icon: 'icon:circle-question-mark', label: 'お問い合わせ', action: { type: 'message', text: 'お問い合わせ' } },
    ],
  },
  admin_promo: {
    role: 'admin_promo',
    name: '利用登録（管理者）',
    chatBarText: 'メニューを開く',
    template: 'promo',
    colors: PROMO_COLORS,
    tabs: tabsOf(TAB_PAIRS.admin, 2),
    tiles: [
      {
        icon: 'icon:file-pen-line',
        label: 'まだ登録がお済みでない方へ',
        sub: '会員登録（3分）をしていただくことで、スムーズにご利用いただけます。',
        button: '会員登録フォームへ ›',
        action: { type: 'uri', uri: 'https://liff.line.me/2009265243-QfQURcn1' },
      },
      { icon: 'icon:book-open', label: '登録のしかた', action: { type: 'message', text: '【利用登録の仕方】' } },
      { icon: 'icon:circle-question-mark', label: '問い合わせ', action: { type: 'message', text: '利用登録に関するお問い合わせ' } },
    ],
  },
  bosai: {
    role: 'bosai',
    name: '防災訓練タブ',
    chatBarText: 'メニューを開く',
    template: 'grid3x2',
    colors: BOSAI_COLORS,
    tabs: tabsOf(TAB_PAIRS.bosai, 1),
    tiles: [
      { icon: 'icon:calendar-days', label: '訓練の案内\n日時・集合場所', action: { type: 'uri', uri: 'https://sekigayajichikai.vercel.app/' } },
      { icon: 'icon:map', label: '避難場所\nマップ', action: { type: 'uri', uri: 'https://sekigayajichikai.vercel.app/' } },
      { icon: 'icon:square-check', label: '参加を\n申し込む', action: { type: 'uri', uri: 'https://sekigayajichikai.vercel.app/' } },
      { icon: 'icon:backpack', label: '持ち物\nリスト', action: { type: 'uri', uri: 'https://sekigayajichikai.vercel.app/' } },
      { icon: 'icon:siren', label: '安否確認\n（訓練）', action: { type: 'message', text: '安否確認（訓練）: 無事です' } },
      { icon: 'icon:phone', label: '問い合わせ', action: { type: 'message', text: '防災訓練について問い合わせ' } },
    ],
  },
};

/** タブ帯の高さ（px） */
const TAB_H = Math.round(RM_H * 0.15);
const PAD = Math.round(RM_W * 0.022);

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** タイルの矩形（テンプレートとタブの有無から） */
export function tileRects(def: RichMenuDef): Rect[] {
  const top = def.tabs ? TAB_H : 0;
  const areaH = RM_H - top;
  const cols = 3;
  const rows = 2;
  const cw = (RM_W - PAD * (cols + 1)) / cols;
  const rh = (areaH - PAD * (rows + 1)) / rows;
  const cell = (c: number, r: number): Rect => ({ x: PAD + c * (cw + PAD), y: top + PAD + r * (rh + PAD), w: cw, h: rh });
  if (def.template === 'promo' || def.template === 'promo_tall') {
    const big = cell(0, 0);
    const bigRect = { x: big.x, y: big.y, w: cw * 2 + PAD, h: rh * 2 + PAD };
    // promo_tall は右の列を上下つなげた縦長の1枠にする
    if (def.template === 'promo_tall') return [bigRect, { ...cell(2, 0), h: rh * 2 + PAD }];
    return [bigRect, cell(2, 0), cell(2, 1)];
  }
  return [cell(0, 0), cell(1, 0), cell(2, 0), cell(0, 1), cell(1, 1), cell(2, 1)];
}

/** LINE に渡すタップ領域 */
export function buildAreas(def: RichMenuDef): Area[] {
  const areas: Area[] = [];
  if (def.tabs) {
    const n = def.tabs.aliases.length;
    def.tabs.aliases.forEach((alias, i) => {
      // 端数は最後のタブに寄せて、帯の幅（2500px）をすき間なく埋める
      const x = Math.round((RM_W * i) / n);
      const right = Math.round((RM_W * (i + 1)) / n);
      areas.push({
        bounds: { x, y: 0, width: right - x, height: TAB_H },
        action: { type: 'richmenuswitch', richMenuAliasId: alias, data: `tab=${alias}` },
      });
    });
  }
  tileRects(def).forEach((r, i) => {
    const t = def.tiles[i];
    if (!t || t.action.type === 'none') return;
    const action =
      t.action.type === 'uri'
        ? { type: 'uri', label: t.label.replace(/\n/g, '').slice(0, 20), uri: t.action.uri }
        : { type: 'message', label: t.label.replace(/\n/g, '').slice(0, 20), text: t.action.text };
    areas.push({ bounds: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) }, action });
  });
  return areas;
}

/**
 * LINE に渡す前の点検。押したときの動きが空のボタンがあると、LINE は
 * 「areas[6].action.text: must be non-empty text」のような英語で断る（2026-12-01）。
 * どのボタンのことか分かる文で返す。問題が無ければ空の配列
 */
export function richMenuProblems(def: RichMenuDef): string[] {
  const out: string[] = [];
  tileRects(def).forEach((_r, i) => {
    const t = def.tiles[i];
    if (!t || t.action.type === 'none') return;
    const name = `${i + 1}番目のボタン「${t.label.replace(/\n/g, '') || '（名前なし）'}」`;
    if (t.action.type === 'message' && !t.action.text.trim()) out.push(`${name}の「送る文」が空です`);
    if (t.action.type === 'uri' && !t.action.uri.trim()) out.push(`${name}の「開くリンク」が空です`);
  });
  return out;
}

/** LINE の「リッチメニューを作る」に渡す JSON。動きが空のボタンがあれば、送らずにエラーにする */
export function buildRichMenuObject(def: RichMenuDef) {
  const problems = richMenuProblems(def);
  if (problems.length > 0) {
    throw new Error(`「${def.name}」は LINE に反映できません。${problems.join('。')}。文やリンクを入れるか、動きを「なし」にしてください。`);
  }
  return {
    size: { width: RM_W, height: RM_H },
    selected: true,
    name: def.name.slice(0, 300),
    chatBarText: (def.chatBarText || 'メニュー').slice(0, 14),
    areas: buildAreas(def),
  };
}

const FONT = '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic", Meiryo, sans-serif';

/**
 * 画像に描く文字ぶんの Web フォント（Noto Sans JP）を読み込んでから描けるようにする（2026-11-01）。
 * Google Fonts は使う文字の分だけ後から読むので、読み込み前に canvas に描くと Yu Gothic 等の代替フォントになり、
 * メニューごとに書体が違って見えていた（「利用登録｜通常メニュー」と「会員登録｜通常メニュー」で別の書体）。
 * 読み込めない環境でも描けるよう、失敗しても例外にしない
 */
export async function ensureRichMenuFonts(def: RichMenuDef): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  const texts = [
    ...(def.tabs?.labels ?? []),
    def.chatBarText,
    ...def.tiles.flatMap((t) => [t.label, t.sub ?? '', t.button ?? '']),
  ].join('');
  if (!texts.trim()) return;
  try {
    await Promise.all([document.fonts.load(`bold 96px ${FONT}`, texts), document.fonts.load(`72px ${FONT}`, texts)]);
  } catch {
    /* 読めなくても代替フォントで描く */
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 行の先頭に来てほしくない記号（簡単な禁則） */
const NO_HEAD = '）」』、。・,.!?！？';

/**
 * 文字を幅に収まるように折り返す（\n はそのまま改行）。日本語なので1文字ずつ詰める。
 * ctx.font を設定してから呼ぶこと。
 */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  text.split('\n').forEach((para) => {
    let cur = '';
    for (const ch of para) {
      if (cur && !NO_HEAD.includes(ch) && ctx.measureText(cur + ch).width > maxW) {
        out.push(cur);
        cur = ch;
      } else {
        cur += ch;
      }
    }
    out.push(cur);
  });
  return out;
}

/** 1行で幅に収まる文字サイズにする（min まで 4px ずつ小さくする）。決めた font を ctx に設定して返す */
function fitFont(ctx: CanvasRenderingContext2D, text: string, maxW: number, size: number, min: number, weight = 'bold '): number {
  let s = size;
  ctx.font = `${weight}${s}px ${FONT}`;
  while (s > min && ctx.measureText(text).width > maxW) {
    s -= 4;
    ctx.font = `${weight}${s}px ${FONT}`;
  }
  return s;
}

/** 複数行を y（1行目の中心）から下へ描く */
function lines(ctx: CanvasRenderingContext2D, rows: string[], x: number, y: number, lineH: number, align: CanvasTextAlign = 'center') {
  ctx.textAlign = align;
  rows.forEach((l, i) => ctx.fillText(l, x, y + i * lineH));
}

/**
 * アイコンを (cx, cy) を中心に size px の大きさで描く。
 * 'icon:〜' なら richMenuIcons.ts の線画（24×24 の座標を拡大して線で描く）、それ以外は絵文字として文字で描く。
 */
function drawIcon(ctx: CanvasRenderingContext2D, icon: string, cx: number, cy: number, size: number, color: string) {
  const node = icon.startsWith(ICON_PREFIX) ? LINE_ICONS.find((i) => i.key === icon.slice(ICON_PREFIX.length))?.node : undefined;
  if (!node) {
    ctx.fillStyle = color;
    ctx.font = `${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(icon, cx, cy);
    return;
  }
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  node.forEach(([tag, a]) => {
    ctx.beginPath();
    switch (tag) {
      case 'path':
        ctx.stroke(new Path2D(String(a.d)));
        return;
      case 'circle':
        ctx.arc(Number(a.cx), Number(a.cy), Number(a.r), 0, Math.PI * 2);
        break;
      case 'rect': {
        const rx = Number(a.rx ?? 0);
        if (rx) roundRect(ctx, Number(a.x), Number(a.y), Number(a.width), Number(a.height), rx);
        else ctx.rect(Number(a.x), Number(a.y), Number(a.width), Number(a.height));
        break;
      }
      case 'line':
        ctx.moveTo(Number(a.x1), Number(a.y1));
        ctx.lineTo(Number(a.x2), Number(a.y2));
        break;
      case 'polyline':
      case 'polygon': {
        const p = String(a.points).trim().split(/[\s,]+/).map(Number);
        for (let i = 0; i + 1 < p.length; i += 2) {
          if (i === 0) ctx.moveTo(p[0], p[1]);
          else ctx.lineTo(p[i], p[i + 1]);
        }
        if (tag === 'polygon') ctx.closePath();
        break;
      }
      default:
        return;
    }
    ctx.stroke();
  });
  ctx.restore();
}

/** 定義から 2500×1686 の画像を描く */
export function renderRichMenu(def: RichMenuDef): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = RM_W;
  c.height = RM_H;
  const ctx = c.getContext('2d')!;
  const col = def.colors;
  ctx.fillStyle = col.bg;
  ctx.fillRect(0, 0, RM_W, RM_H);
  ctx.textBaseline = 'middle';

  // タブ帯（2026-12-01 に描き方を変えた。それまでは「いま見ているタブ＝明るい色、切り替えられるタブ＝濃い色」で、
  // 押せる側が地の色に溶けて、ボタンに見えなかった）
  //   切り替えられるタブ … 下のボタンと同じ「枠のある明るい形」に ▶ を付ける（押せる所だと形で伝える）
  //   いま見ているタブ   … 文字と、その下の太い線だけ（押す所ではない）
  // 帯の地は、下のメニューの地（col.bg）のまま塗らない。別の色で塗ると、帯とメニューの境目に細い線が見えた
  if (def.tabs) {
    // タブは2つか3つ。帯を等分する
    const tabW = RM_W / def.tabs.labels.length;
    const padX = 36; // ボタンの左右の余白
    const padY = 30; // ボタンの上下の余白
    const triW = 44; // ▶ の幅
    const gap = 26; // 文字と ▶ の間
    // どのタブも同じ文字サイズにする（長い方に合わせる）。別々に縮めると「利用登録」と「通常メニュー」で大きさが揃わない（2026-11-01）
    const textMaxW = tabW - padX * 2 - 80 - gap - triW;
    const tabFontPx = Math.min(...def.tabs.labels.map((label) => fitFont(ctx, label, textMaxW, 96, 52)));
    const midY = TAB_H / 2;
    def.tabs.labels.forEach((label, i) => {
      const on = i === def.tabs!.position;
      const cx = i * tabW + tabW / 2;
      ctx.font = `bold ${tabFontPx}px ${FONT}`;
      const tw = ctx.measureText(label).width;
      if (on) {
        ctx.fillStyle = col.tabOffText;
        ctx.textAlign = 'center';
        ctx.fillText(label, cx, midY - 10);
        const lineW = tw + 60;
        roundRect(ctx, cx - lineW / 2, midY - 10 + tabFontPx / 2 + 24, lineW, 14, 7);
        ctx.fill();
      } else {
        roundRect(ctx, i * tabW + padX, padY, tabW - padX * 2, TAB_H - padY * 2, 28);
        ctx.fillStyle = col.tile;
        ctx.fill();
        ctx.lineWidth = 8;
        ctx.strokeStyle = col.tileBorder;
        ctx.stroke();
        // 文字と ▶ をひとまとまりにして、ボタンのまん中に置く。▶ は字の形に頼らず図形で描く（書体によって出ないことがあるため）
        const x0 = cx - (tw + gap + triW) / 2;
        ctx.fillStyle = col.text;
        ctx.textAlign = 'left';
        ctx.fillText(label, x0, midY);
        const tx = x0 + tw + gap;
        const th = tabFontPx * 0.62;
        ctx.beginPath();
        ctx.moveTo(tx, midY - th / 2);
        ctx.lineTo(tx + triW, midY);
        ctx.lineTo(tx, midY + th / 2);
        ctx.closePath();
        ctx.fill();
      }
    });
    ctx.textAlign = 'center';
  }
  // タイル
  tileRects(def).forEach((r, i) => {
    const t = def.tiles[i];
    if (!t) return;
    if (!t.icon && !t.label.trim() && t.action.type === 'none') return; // 使わない枠は描かない
    const isBig = (def.template === 'promo' || def.template === 'promo_tall') && i === 0;
    ctx.fillStyle = isBig ? '#fff7dc' : col.tile;
    roundRect(ctx, r.x, r.y, r.w, r.h, 28);
    ctx.fill();
    ctx.lineWidth = 8;
    ctx.strokeStyle = isBig ? '#f7d774' : col.tileBorder;
    ctx.stroke();
    const cx = r.x + r.w / 2;
    const innerW = r.w - 120; // 左右の余白を除いた、文字を置ける幅
    if (isBig) {
      // 上から順に、アイコン → 見出し → 説明 → ボタン。見出し・説明は幅で折り返す
      drawIcon(ctx, t.icon, cx, r.y + r.h * 0.22, 270, col.text);
      ctx.fillStyle = col.text;
      ctx.font = `bold 108px ${FONT}`;
      const labelRows = wrapText(ctx, t.label, innerW);
      const labelY = r.y + r.h * 0.42;
      lines(ctx, labelRows, cx, labelY, 124);
      let y = labelY + labelRows.length * 124;
      if (t.sub) {
        ctx.fillStyle = '#6b5a1e';
        ctx.font = `72px ${FONT}`;
        const subRows = wrapText(ctx, t.sub, innerW);
        lines(ctx, subRows, cx, y + 10, 90);
        y += 10 + subRows.length * 90;
      }
      if (t.button) {
        const bw = Math.min(1100, innerW);
        const bh = 190;
        // 説明が長いときはボタンを下にずらす（タイルの下端から 60px は空ける）
        const by = Math.min(Math.max(r.y + r.h * 0.77, y + 20), r.y + r.h - bh - 60);
        ctx.fillStyle = '#e0a800';
        roundRect(ctx, cx - bw / 2, by, bw, bh, bh / 2);
        ctx.fill();
        // 黄色の上の白文字は薄くて読みにくかったので、濃い茶色にして少し大きくする（2026-12-01）
        ctx.fillStyle = '#3d2c00';
        fitFont(ctx, t.button, bw - 100, 96, 56);
        ctx.textAlign = 'center';
        ctx.fillText(t.button, cx, by + bh / 2);
      }
      return;
    }
    // 小タイル: 文言は幅で折り返し、3行以上なら少し小さくする
    ctx.font = `bold 100px ${FONT}`;
    let rows = wrapText(ctx, t.label, innerW);
    let fontPx = 100;
    let lineH = 116;
    if (rows.length > 2) {
      fontPx = 80;
      lineH = 94;
      ctx.font = `bold ${fontPx}px ${FONT}`;
      rows = wrapText(ctx, t.label, innerW);
    }
    const nLines = rows.length;
    // 縦長の枠は、アイコンと文言をひとかたまりにして枠の真ん中に置く（高さの割合で置くと間があきすぎる）
    if (r.h > r.w * 1.3) {
      const tallIcon = 300;
      const gap = 70;
      const startY = r.y + (r.h - (tallIcon + gap + nLines * lineH)) / 2;
      drawIcon(ctx, t.icon, cx, startY + tallIcon / 2, tallIcon, col.text);
      ctx.fillStyle = col.text;
      ctx.font = `bold ${fontPx}px ${FONT}`;
      lines(ctx, rows, cx, startY + tallIcon + gap + lineH / 2, lineH);
      return;
    }
    const iconSize = nLines > 2 ? 200 : 230;
    const iconY = r.y + r.h * (nLines > 2 ? 0.26 : nLines > 1 ? 0.33 : 0.38);
    drawIcon(ctx, t.icon, cx, iconY, iconSize, col.text);
    ctx.fillStyle = col.text;
    ctx.font = `bold ${fontPx}px ${FONT}`;
    // 文言は1行なら 0.72、2行なら 0.62 の高さから。3行は 0.5 から上から詰める
    const firstY = r.y + r.h * (nLines > 2 ? 0.5 : nLines > 1 ? 0.62 : 0.72);
    lines(ctx, rows, cx, firstY, lineH);
  });
  return c;
}

/** 1MB 以内の Blob にする（PNG → 収まらなければ JPEG） */
export async function canvasToUploadBlob(c: HTMLCanvasElement): Promise<Blob> {
  const png = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
  if (png && png.size <= 1024 * 1024) return png;
  for (const q of [0.92, 0.85, 0.75]) {
    const jpg = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', q));
    if (jpg && jpg.size <= 1024 * 1024) return jpg;
  }
  throw new Error('画像を1MB以内にできませんでした');
}

export const blobToBase64 = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] ?? '');
    fr.onerror = reject;
    fr.readAsDataURL(b);
  });
