/**
 * LINE リッチメニューの管理画面（管理画面「リッチメニュー」タブ）
 *
 * - メニューを作る（テンプレート／タイルの文言・行き先／色／タブ）→ 画像は自動生成（手持ちの画像に差し替えも可）
 * - LINE に登録（作成＋画像アップロード＋エイリアス）→ 自分だけに反映 → 全員の既定にする
 * - ユーザーIDを貼り付けて、特定の人にだけメニューを紐づける（登録済みの人／防災訓練の対象者）
 * - LINE 側に登録済みのメニュー一覧（既定の印つき）と削除
 *
 * 仕組み: docs/リッチメニュー.md。送信は Edge Function line-richmenu 経由（lineRichMenuService）
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  richMenuApi,
  getSavedRichMenus,
  saveRichMenu,
  deleteSavedRichMenu,
  uploadRichMenuImage,
  listLineTestRecipients,
  type LineTestRecipient,
  type SavedRichMenu,
  type LineRichMenu,
} from '@cc-saas/shared';
import { LayoutGrid, Loader2, Save, Upload, Trash2, Star, UserCheck, Users, RefreshCw, Image as ImageIcon, ChevronDown, List, Maximize2 } from 'lucide-react';
import { showError, showToast, appConfirm } from '@/components/ui/feedback';
import {
  type RichMenuDef,
  type Tile,
  type MenuRole,
  MENU_ROLES,
  isCustomRole,
  upgradeTabs,
  LINKED_SOURCE,
  CONTENT_PAGES,
  linkedDefFrom,
  ROLES,
  ROLE_GROUPS,
  ROLE_ALIASES,
  defaultTabsFor,
  menuSignature,
  DEFAULT_COLORS,
  BOSAI_COLORS,
  PROMO_COLORS,
  SAMPLE_DEFS,
  TEMPLATES,
  renderRichMenu,
  tileRects,
  ensureRichMenuFonts,
  buildRichMenuObject,
  richMenuProblems,
  canvasToUploadBlob,
  blobToBase64,
  RM_W,
  RM_H,
} from './richMenuImage';
import { ICON_PREFIX, LINE_ICONS, emojiForIcon } from './richMenuIcons';
import { TestRecipientsButton } from './TestRecipients';

/**
 * 文字の大きさ（2026-12-01）: LINE公式アカウントの管理画面と並べると全体に小さかったので、この画面の文字を一段ずつ大きくした。
 * いちばん小さい文字は 14px（text-sm）。これより小さい text-xs・text-[11px] は、この画面では使わない。
 * 大きさの比は LINE公式アカウントの管理画面に合わせた（スクリーンショットから見積もり。補足 0.8：本文・入力 1：項目の見出し 1.25：画面の見出し 1.5）。
 * ここでは 補足 14px：本文・入力 16px：項目の見出し（テンプレート・画像・アクションなど）20px：画面の見出し 24px
 */
/** 押せる範囲の記号（1つ目＝A）。LINE公式アカウントの管理画面と同じ呼び方 */
const tileLetter = (i: number) => String.fromCharCode(65 + i);
/** 「テキスト」で送る文の長さの上限（LINE の決まり） */
const MESSAGE_TEXT_MAX = 300;

const COLOR_PRESETS: Array<{ key: string; label: string; colors: RichMenuDef['colors'] }> = [
  { key: 'teal', label: '青緑（いまのメニュー）', colors: DEFAULT_COLORS },
  { key: 'promo', label: '深い青緑（登録促進）', colors: PROMO_COLORS },
  { key: 'bosai', label: '橙（防災訓練）', colors: BOSAI_COLORS },
];

/**
 * ❷ の段の名札（だれに出すか）と、その下の一言。色は段ごとに変える（白黒でも名前で分かる）
 */
const GROUP_TAGS: Record<string, { name: string; cls: string; note: string }> = {
  registered: { name: '登録済みの人', cls: 'bg-emerald-100 text-emerald-900', note: '個別に紐づけていない人、全員に出す（全員の既定）' },
  unregistered: { name: '未登録の人', cls: 'bg-amber-100 text-amber-900', note: '名簿GASが、未登録の人に1人ずつ紐づける。1人ずつの紐づけは、全員の既定より優先して出る' },
  admin: { name: '管理者', cls: 'bg-indigo-100 text-indigo-900', note: '「管理者だけに反映」で、管理者に1人ずつ紐づける。全員の既定より優先して出る（住民に説明するときに使う）' },
  reserved: { name: '予約', cls: 'bg-slate-200 text-slate-800', note: 'まだだれにも出していない。出す時期が来たら、LINE に反映して「出す相手を決める」で対象の人に紐づける' },
};

const blankTile = (): Tile => ({ icon: 'icon:pin', label: '', action: { type: 'uri', uri: '' } });

function defForTemplate(template: RichMenuDef['template'], base?: RichMenuDef): RichMenuDef {
  const n = TEMPLATES.find((t) => t.key === template)!.tiles;
  // 大1＋小2 から 大1＋縦長1 に変えるときは、大枠と最後の枠（質問・問い合わせ）を残す（真ん中の「回覧板を見てみる」をやめる形）
  const src = template === 'promo_tall' && base?.template === 'promo' && base.tiles.length >= 3 ? [base.tiles[0], base.tiles[2]] : (base?.tiles ?? []);
  const tiles = Array.from({ length: n }, (_, i) => src[i] ?? blankTile());
  return { role: base?.role, name: base?.name ?? '新しいメニュー', chatBarText: base?.chatBarText ?? 'メニューを開く', template, colors: base?.colors ?? DEFAULT_COLORS, tabs: base?.tabs ?? null, tiles };
}

/** 保存行の役割（definition.role。無い旧データは名前から推定） */
function roleOf(m: SavedRichMenu): MenuRole | null {
  const r = (m.definition as RichMenuDef | null)?.role;
  if (r && (MENU_ROLES.includes(r) || isCustomRole(r))) return r;
  if (/登録促進/.test(m.name)) return 'promo';
  if (/登録前/.test(m.name)) return 'normal_pre';
  if (/2枚目/.test(m.name)) return 'normal_2';
  if (/防災/.test(m.name)) return 'bosai';
  if (/通常/.test(m.name)) return 'normal';
  return null;
}

export const RichMenuManager: React.FC = () => {
  const [saved, setSaved] = useState<SavedRichMenu[]>([]);
  const [lineMenus, setLineMenus] = useState<LineRichMenu[]>([]);
  const [defaultId, setDefaultId] = useState<string | null>(null);
  /** 既定が LINE公式アカウント管理画面（GUI）のメニューで、API からは読めない状態 */
  const [defaultManagedElsewhere, setDefaultManagedElsewhere] = useState(false);
  const [aliases, setAliases] = useState<Array<{ richMenuAliasId: string; richMenuId: string }>>([]);
  /** いま開いている役割タブ。役割ごとに保存メニューは1つ */
  const [role, setRole] = useState<MenuRole>('normal');
  const [current, setCurrent] = useState<SavedRichMenu | null>(null);
  const [def, setDef] = useState<RichMenuDef>(SAMPLE_DEFS.normal);
  /** 保存済み（またはサンプル）と比べるための基準。タブ移動時の未保存チェック用 */
  const [baseline, setBaseline] = useState<string>(JSON.stringify(SAMPLE_DEFS.normal));
  const [customImage, setCustomImage] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lineLoading, setLineLoading] = useState(false);
  const [userIds, setUserIds] = useState('');
  /**
   * 「この人だけに反映」の相手（2026-12-01）。週次配信の「この人に送る」と同じ一覧（line_test_recipients）から選ぶ。
   * 登録・削除は「相手を登録」（TestRecipients.tsx。マスタのタブにも同じ欄）。最後に選んだ人は週次配信と同じ場所に覚える（どちらの画面でも同じ人が選ばれている）。
   * メニューを紐づけられるのは個人だけなので、グループ（C…）・複数人トーク（R…）は一覧に出さない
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
  const loadRecipients = () =>
    listLineTestRecipients()
      .then((rows) => setRecipients(rows.filter((r) => /^U[0-9a-f]{32}$/.test(r.line_user_id))))
      .catch(() => undefined);
  useEffect(() => {
    loadRecipients();
  }, []);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  /**
   * 「＋」で足したメニュー（役割が custom_ で始まる保存行）。決まった役割の一覧に足して使う。
   * 名前は保存したメニュー名。段は「予約」（タブなしの1枚。出す相手は「出す相手を決める」で決める）
   */
  const customRoles = useMemo(
    () =>
      saved
        .filter((m) => isCustomRole((m.definition as RichMenuDef | null)?.role ?? ''))
        .map((m) => ({ key: (m.definition as RichMenuDef).role as MenuRole, group: 'reserved' as const, label: m.name, hint: '「＋」で足したメニュー。タブなしの1枚。LINE に反映して、「出す相手を決める」で出したい人に紐づける' }))
        .sort((a, b) => a.key.localeCompare(b.key)),
    [saved],
  );
  const allRoles = useMemo(() => [...ROLES, ...customRoles], [customRoles]);
  const contentPages = useMemo(() => [...CONTENT_PAGES, ...customRoles.map((r) => ({ role: r.key, label: r.label }))], [customRoles]);
  /** 「＋」を押して名前を入れているあいだの文字（null は入力欄を出していない） */
  const [newName, setNewName] = useState<string | null>(null);
  /** 「中身を作る」のアクション欄: 開いている記号（A＝0）。一覧にたたんでいるときは null */
  const [openTile, setOpenTile] = useState<number | null>(0);
  /** アクションをすべて開いて見せるか（右上の切り替え） */
  const [expandAll, setExpandAll] = useState(false);
  /** プレビューに、押せる範囲と記号（A・B…）を重ねるか */
  const [showAreas, setShowAreas] = useState(true);
  const isTileOpen = (i: number) => expandAll || openTile === i;
  /** プレビューの記号を押したとき: そのアクションを開いて、見える所まで動かす */
  const focusTile = (i: number) => {
    setOpenTile(i);
    setTimeout(() => document.getElementById(`rm-tile-${i}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 0);
  };

  /**
   * 保存済みを読み終えたか。
   * 読む前は「自動生成の既定デザイン」しか手元に無いので、それを描くとタブを開くたびに
   * 前のデザインが一瞬映ってから保存済みの画像に入れ替わる。読み終えるまでプレビューを描かない（2026-09-30 修正）
   */
  const [savedLoaded, setSavedLoaded] = useState(false);
  const loadSaved = () =>
    getSavedRichMenus()
      .then(setSaved)
      .catch((e) => console.warn('保存済みリッチメニューを読めませんでした:', e))
      .finally(() => setSavedLoaded(true));
  const loadLine = async () => {
    setLineLoading(true);
    try {
      const [list, d, al] = await Promise.all([richMenuApi('list'), richMenuApi('get_default'), richMenuApi('alias_list')]);
      setLineMenus(list.line?.richmenus ?? []);
      setDefaultId(d.line?.richMenuId ?? null);
      setDefaultManagedElsewhere(!!d.line?.managedElsewhere);
      setAliases(al.line?.aliases ?? []);
    } catch (e: any) {
      console.warn(e);
      showError(e?.message ?? 'LINE 側の一覧を取得できませんでした');
    } finally {
      setLineLoading(false);
    }
  };
  useEffect(() => {
    loadSaved();
    loadLine();
  }, []);

  /**
   * 表示・登録に使う画像の元:
   *   手持ちの画像（選んだ直後） ＞ Storage に保存した画像（useSavedImage） ＞ 定義から自動生成
   * 保存済みメニューを開いたとき、Storage の画像を使うのは手でアップロードした画像（imageSource が 'upload'）だけ。
   * 自動生成で保存したものは開くたびに定義から作り直す（アイコンや文字の描き方を新しくしても古い画像が残らないように）。
   */
  const [useSavedImage, setUseSavedImage] = useState(false);
  /** 保存行の画像が手でアップロードしたものか（未設定は自動生成とみなす） */
  const isUploadedImage = (row: SavedRichMenu | null) => !!row?.image_url && (row.definition as RichMenuDef).imageSource === 'upload';
  const savedImageUrl = useSavedImage && current?.image_url ? current.image_url : null;
  /** Web フォントが読めたら描き直す（読み込み前に描いた代替フォントのままにしない） */
  const [fontTick, setFontTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    ensureRichMenuFonts(def).then(() => { if (!cancelled) setFontTick((t) => t + 1); });
    return () => { cancelled = true; };
  }, [def]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const preview = useMemo(() => renderRichMenu(def), [def, fontTick]);
  /**
   * ❶「中身を作る」に出す見た目: タブなし（中身は部品。タブは ❷ で対象ごとに付く。2026-12-01）。
   * 手持ちの画像を使うメニューは、画像そのものにタブが入っているので、そのまま見せる
   */
  const contentDef = useMemo<RichMenuDef>(() => (customImage || savedImageUrl || !def.tabs ? def : { ...def, tabs: null }), [def, customImage, savedImageUrl]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const contentPreview = useMemo(() => (contentDef === def ? preview : renderRichMenu(contentDef)), [contentDef, preview, fontTick]);
  /** ❷ の「LINE に出る見た目」（タブ付き）を描くキャンバス */
  const lineCanvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => paintMenu(canvasRef.current, contentPreview), [contentPreview, customImage, savedImageUrl, savedLoaded]);
  useEffect(() => paintMenu(lineCanvasRef.current, preview), [preview, customImage, savedImageUrl, savedLoaded]);
  /** キャンバスに、手持ちの画像（あれば）か、定義から作った画像を描く */
  const paintMenu = (c: HTMLCanvasElement | null, preview: HTMLCanvasElement) => {
    // 保存済みを読み終えるまでは描かない（既定デザインがちらつくのを防ぐ）
    if (!c || !savedLoaded) return;
    c.width = RM_W / 4;
    c.height = RM_H / 4;
    const ctx = c.getContext('2d')!;
    // 画像が届くまでの間に黒く見えないよう、先に下地を塗る
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, c.width, c.height);
    let cancelled = false;
    const src = customImage ? URL.createObjectURL(customImage) : savedImageUrl;
    if (src) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (!cancelled) ctx.drawImage(img, 0, 0, c.width, c.height);
      };
      img.onerror = () => {
        if (!cancelled) ctx.drawImage(preview, 0, 0, c.width, c.height);
      };
      img.src = src;
    } else {
      ctx.drawImage(preview, 0, 0, c.width, c.height);
    }
    return () => {
      cancelled = true;
    };
  };

  const update = (patch: Partial<RichMenuDef>) => setDef((d) => ({ ...d, ...patch }));
  /** タブを変えると上の帯が変わるので、保存した画像（Storage）ではなく定義からの自動生成に切り替える（古い画像のまま LINE に送らないため） */
  const updateTabs = (tabs: RichMenuDef['tabs']) => {
    update({ tabs });
    setUseSavedImage(false);
  };
  /** タイルを直したら見た目が変わるので、保存した画像ではなく自動生成に切り替える（「保存した画像に戻す」で戻せる） */
  const updateTile = (i: number, patch: Partial<Tile>) => {
    setDef((d) => ({ ...d, tiles: d.tiles.map((t, j) => (j === i ? { ...t, ...patch } : t)) }));
    setUseSavedImage(false);
  };

  /** 役割ごとの保存行（同じ役割が複数あれば updated_at が新しいもの。saved は新しい順） */
  const savedFor = (r: MenuRole) => saved.find((m) => roleOf(m) === r) ?? null;

  /** その役割の、いまの形の定義（保存行をいまのタブの形にそろえ、中身の元が別にあれば元の中身を入れたもの）。開くときも、古いかどうかの判定も同じものを使う */
  const defOf = (r: MenuRole, rows: SavedRichMenu[] = saved): RichMenuDef => {
    const savedDef = (rows.find((m) => roleOf(m) === r)?.definition as RichMenuDef | undefined) ?? null;
    const srcRole = LINKED_SOURCE[r];
    const srcDef = srcRole ? ((rows.find((m) => roleOf(m) === srcRole)?.definition as RichMenuDef | undefined) ?? null) : null;
    return srcDef
      ? linkedDefFrom(srcDef, r, savedDef)
      : savedDef ? { ...savedDef, role: r, tabs: upgradeTabs(r, savedDef.tabs ?? null) } : SAMPLE_DEFS[r];
  };

  /** タブ（役割）を開く: 保存行があればそれ、無ければサンプル */
  const openRole = (r: MenuRole, rows: SavedRichMenu[] = saved) => {
    const row = rows.find((m) => roleOf(m) === r) ?? null;
    // 組のタブの数が変わっていたら（未登録の人向けが2 → 3タブ）、保存済みのタブをいまの形にそろえる。
    // そろえた分は「未保存の変更」として出るので、保存して LINE に反映し直すと3タブになる
    const savedDef = row ? (row.definition as RichMenuDef) : null;
    // 中身の元が別にあるメニュー（LINKED_SOURCE）は、開くたびに元の中身で作る（タブだけこのメニューのもの）。
    // 元がまだ保存されていなければ、ふつうのメニューと同じ（保存行 → サンプル）
    const srcRole = LINKED_SOURCE[r];
    const srcDef = srcRole ? ((rows.find((m) => roleOf(m) === srcRole)?.definition as RichMenuDef | undefined) ?? null) : null;
    // 「＋」で足したメニューは見本が無い。保存行が消えていたら「通常」を開く
    if (!savedDef && !SAMPLE_DEFS[r]) return openRole('normal', rows);
    const d = defOf(r, rows);
    const tabsUpgraded = !!savedDef && d.tabs !== (savedDef.tabs ?? null);
    setRole(r);
    setCurrent(row);
    setDef(d);
    // 中身の元が別にあるメニューは、開いた時点の内容を基準にする（元を直しただけで「未保存」と出さない。
    // LINE と違うかどうかは「LINE のメニューは古い内容のまま」の表示で分かる）
    setBaseline(JSON.stringify(srcDef ? d : savedDef ? { ...savedDef, role: r } : d));
    setCustomImage(null);
    // 手でアップロードした画像だけ Storage のものを表示・使用する（自動生成は作り直す）。
    // タブをそろえ直したときは帯が変わるので、保存した画像は使わない
    setUseSavedImage(isUploadedImage(row) && !tabsUpgraded);
  };
  const dirty = JSON.stringify(def) !== baseline || !!customImage;
  const switchRole = async (r: MenuRole) => {
    if (r === role) return;
    if (dirty && !(await appConfirm({ title: '保存していない変更があります', message: `「${allRoles.find((x) => x.key === role)?.label}」の変更を捨てて移動しますか？`, confirmLabel: '移動する' }))) return;
    openRole(r);
  };
  // 保存済み一覧を読み込んだら、開いているタブに保存行があれば差し替える（初回表示用）
  useEffect(() => {
    if (!savedLoaded || saved.length === 0) return;
    const row = savedFor(role);
    if (row && (!current || current.id !== row.id) && !dirty) openRole(role, saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, savedLoaded]);

  /** タブに出す状態バッジ */
  const roleBadge = (r: MenuRole): { label: string; cls: string } => {
    const row = savedFor(r);
    if (!row) return { label: '未作成', cls: 'bg-slate-100 text-slate-400' };
    if (!row.line_rich_menu_id) return { label: '保存済み', cls: 'bg-slate-100 text-slate-600' };
    if (roleOutdated(r)) return { label: '⚠ LINE は古い', cls: 'bg-red-100 text-red-800' };
    if (defaultId && row.line_rich_menu_id === defaultId) return { label: '★ 既定', cls: 'bg-amber-100 text-amber-800' };
    return { label: '✓', cls: 'bg-emerald-100 text-emerald-700' };
  };

  /** 画像 Blob（手持ちの画像 ＞ Storage に保存した画像 ＞ 自動生成） */
  const imageBlob = async (): Promise<Blob> => {
    if (customImage) {
      if (customImage.size > 1024 * 1024) throw new Error('画像は1MB以内にしてください');
      return customImage;
    }
    if (savedImageUrl) {
      const res = await fetch(savedImageUrl);
      if (!res.ok) throw new Error('保存した画像を読み込めませんでした');
      const blob = await res.blob();
      if (blob.size > 1024 * 1024) throw new Error('保存した画像が1MBを超えています');
      return blob;
    }
    // LINE に送る画像は、フォントを読み込んでから描き直したものを使う（プレビューが代替フォントのままのことがある）
    await ensureRichMenuFonts(def);
    return canvasToUploadBlob(renderRichMenu(def));
  };

  /** 中身の元 → 同じ中身を使うメニューの役割（複数） */
  const linkedRolesOf = (src: MenuRole): MenuRole[] =>
    (Object.entries(LINKED_SOURCE) as Array<[MenuRole, MenuRole]>).filter(([, s]) => s === src).map(([r]) => r);
  /** いま開いているメニューの中身の元が別にあれば、その役割。中身はここでは直せない（タブだけ直せる） */
  const linkedSource: MenuRole | null = LINKED_SOURCE[role] ?? null;
  /** いま開いているメニューの中身の元（自分が元なら自分） */
  const contentRole: MenuRole = linkedSource ?? role;

  /**
   * 連結: 未登録の人向けを保存・LINE に反映したら、管理者向けも同じ中身で保存・反映する。
   * register が true のときは LINE のメニューも作り直す（作成 → 画像 → エイリアス → 古いメニューを削除）。
   * 作り直すと管理者の紐づけが外れるので、前に LINE に登録してあった場合は、管理者を1枚目に紐づけ直す
   */
  const syncLinked = async (srcRole: MenuRole, srcDef: RichMenuDef, register: boolean): Promise<void> => {
    for (const r of linkedRolesOf(srcRole)) await syncLinkedOne(r, srcDef, register);
  };
  const syncLinkedOne = async (adminRole: MenuRole, srcDef: RichMenuDef, register: boolean): Promise<void> => {
    const rows = await getSavedRichMenus();
    const row = rows.find((m) => roleOf(m) === adminRole) ?? null;
    let d = linkedDefFrom(srcDef, adminRole, row ? (row.definition as RichMenuDef) : null);
    await ensureRichMenuFonts(d);
    const blob = await canvasToUploadBlob(renderRichMenu(d));
    const image_url = await uploadRichMenuImage(blob, (row?.id ?? `new-${Date.now()}`).toString());
    const savedRow = await saveRichMenu({ ...(row ? { id: row.id, line_rich_menu_id: row.line_rich_menu_id, alias_id: row.alias_id } : {}), name: d.name, definition: d, image_url });
    if (!register) return;
    const created = await richMenuApi<{ richMenuId: string }>('create', { menu: buildRichMenuObject(d) });
    const richMenuId = created.line.richMenuId;
    await richMenuApi('upload_image', { richMenuId, contentType: blob.type, base64: await blobToBase64(blob) });
    const alias = d.tabs ? d.tabs.aliases[d.tabs.position] : null;
    if (alias) await richMenuApi('alias_set', { aliasId: alias, richMenuId });
    const old = savedRow.line_rich_menu_id;
    if (old && old !== richMenuId) await richMenuApi('delete', { richMenuId: old }).catch(() => undefined);
    d = { ...d, registeredSig: menuSignature(d) };
    await saveRichMenu({ id: savedRow.id, name: d.name, definition: d, image_url, line_rich_menu_id: richMenuId, alias_id: alias });
    // 管理者の組: 前のメニューを消したので、管理者の紐づけが外れている。1枚目（通常・管理者）に紐づけ直す。
    // 未登録の人の組は、名簿GASの毎日の同期が紐づけ直す
    if (old && allRoles.find((x) => x.key === adminRole)?.group === 'admin') {
      const entry = adminRole === 'admin_normal' ? richMenuId : ((await getSavedRichMenus()).find((m) => roleOf(m) === 'admin_normal')?.line_rich_menu_id ?? null);
      if (entry) await richMenuApi('link_admins', { richMenuId: entry });
    }
  };
  /** 連結の失敗で、元のメニューの保存・反映まで失敗にしない（知らせるだけ） */
  const syncLinkedAdminSafe = async (srcRole: MenuRole, srcDef: RichMenuDef, register: boolean) => {
    try {
      await syncLinked(srcRole, srcDef, register);
    } catch (e: any) {
      showError(`同じ中身を使うメニューへの連結に失敗しました（${e?.message ?? '原因不明'}）。「2 対象ごとのリッチメニュー構成」で、そのメニューを開いて反映し直してください`);
    }
  };

  /**
   * 「＋」: 新しいメニュー（空のタイル6つ・タブなし）を作って保存し、そのまま編集できるように開く。
   * まだ LINE には出ない（「予約」の段に入る）
   */
  const createCustomMenu = async (name: string) => {
    const n = name.trim();
    if (!n) return;
    if (dirty && !(await appConfirm({ title: '保存していない変更があります', message: 'いま編集中の変更を捨てて、新しいメニューを作りますか？', confirmLabel: '作る' }))) return;
    setBusy('create');
    try {
      const r = `custom_${Date.now().toString(36)}` as MenuRole;
      const d: RichMenuDef = { role: r, name: n, chatBarText: 'メニューを開く', template: 'grid3x2', colors: DEFAULT_COLORS, tabs: null, tiles: Array.from({ length: 6 }, blankTile), imageSource: 'generated' };
      await ensureRichMenuFonts(d);
      const image_url = await uploadRichMenuImage(await canvasToUploadBlob(renderRichMenu(d)), `new-${Date.now()}`);
      await saveRichMenu({ name: n, definition: d, image_url });
      const rows = await getSavedRichMenus();
      setSaved(rows);
      setNewName(null);
      openRole(r, rows);
      showToast(`「${n}」を作りました。中身を入れて保存してください（まだ LINE には出ません）`);
    } catch (e: any) {
      showError(e?.message ?? '新しいメニューを作れませんでした');
    } finally {
      setBusy(null);
    }
  };

  /** DB に保存（画像も Storage に置く）。withLinked が false のときは連結先を保存しない（このあと LINE 反映まで行うとき） */
  const save = async (withLinked = true): Promise<SavedRichMenu> => {
    setBusy('save');
    try {
      const blob = await imageBlob();
      const key = (current?.id ?? `new-${Date.now()}`).toString();
      const image_url = await uploadRichMenuImage(blob, key);
      // 画像の元を記録する: 手持ちの画像 or 保存画像（手持ちだったもの）を使ったなら 'upload'、自動生成なら 'generated'
      const imageSource: RichMenuDef['imageSource'] = customImage || savedImageUrl ? 'upload' : 'generated';
      const definition: RichMenuDef = { ...def, role, imageSource };
      const row = await saveRichMenu({ ...(current ? { id: current.id, line_rich_menu_id: current.line_rich_menu_id, alias_id: current.alias_id } : {}), name: def.name, definition, image_url });
      setCurrent(row);
      setDef(definition);
      setBaseline(JSON.stringify(definition));
      setCustomImage(null);
      // 手でアップロードした画像なら、以後は Storage に保存した画像を表示・使用する
      setUseSavedImage(isUploadedImage(row));
      if (withLinked) await syncLinkedAdminSafe(role, definition, false);
      await loadSaved();
      showToast(withLinked && linkedRolesOf(role).length ? '保存しました（同じ中身を使うメニューにも入れました）' : '保存しました');
      return row;
    } finally {
      setBusy(null);
    }
  };

  /** 1枚を LINE に作り直す（作成 → 画像 → エイリアス → 既定の付け替え → 古いメニューを削除 → 署名を保存）。戻り値は前の richMenuId */
  const registerOne = async (r: MenuRole, d0: RichMenuDef, blob: Blob | null, rows: SavedRichMenu[]): Promise<{ old: string | null; richMenuId: string }> => {
    const row = rows.find((m) => roleOf(m) === r) ?? null;
    const menu = buildRichMenuObject(d0);
    let image = blob;
    if (!image && isUploadedImage(row)) {
      // 手持ちの画像を使うメニューは、保存してある画像をそのまま送る
      const res = await fetch(row!.image_url!);
      if (!res.ok) throw new Error(`「${d0.name}」の保存した画像を読み込めませんでした`);
      image = await res.blob();
    }
    if (!image) {
      await ensureRichMenuFonts(d0);
      image = await canvasToUploadBlob(renderRichMenu(d0));
    }
    const image_url = isUploadedImage(row) && !blob ? row!.image_url! : await uploadRichMenuImage(image, (row?.id ?? `new-${Date.now()}`).toString());
    const savedRow = await saveRichMenu({ ...(row ? { id: row.id, line_rich_menu_id: row.line_rich_menu_id, alias_id: row.alias_id } : {}), name: d0.name, definition: { ...d0, role: r }, image_url });
    const created = await richMenuApi<{ richMenuId: string }>('create', { menu });
    const richMenuId = created.line.richMenuId;
    await richMenuApi('upload_image', { richMenuId, contentType: image.type, base64: await blobToBase64(image) });
    const alias = d0.tabs ? d0.tabs.aliases[d0.tabs.position] : (ROLE_ALIASES[r] ?? null);
    if (alias) await richMenuApi('alias_set', { aliasId: alias, richMenuId });
    const old = savedRow.line_rich_menu_id ?? null;
    if (old && old !== richMenuId) {
      if (defaultId === old) await richMenuApi('set_default', { richMenuId });
      await richMenuApi('delete', { richMenuId: old }).catch(() => undefined);
    }
    await saveRichMenu({ id: savedRow.id, name: d0.name, definition: { ...d0, role: r, registeredSig: menuSignature(d0) }, image_url, line_rich_menu_id: richMenuId, alias_id: alias });
    return { old, richMenuId };
  };

  /** 一覧に出す名前（中身の名前。「ホーム」「マイメニュー」など） */
  const pageLabel = (r: MenuRole) => contentPages.find((c) => c.role === (LINKED_SOURCE[r] ?? r))?.label ?? allRoles.find((x) => x.key === r)?.label ?? r;

  /**
   * LINE と違うメニュー（古い内容のまま・まだ登録していない）を、保存行から集める。
   * まだ作っていない（保存行も、中身の元も無い）メニューは数えない。予約の段は、出す前なので数えない（開いているものを除く）
   */
  const pendingFrom = (rows: SavedRichMenu[], include: MenuRole | null) =>
    allRoles
      .filter((r) => r.group !== 'reserved' || r.key === include)
      .map((r) => {
        const row = rows.find((m) => roleOf(m) === r.key) ?? null;
        const src = LINKED_SOURCE[r.key];
        if (!row && !(src && rows.some((m) => roleOf(m) === src))) return null;
        const d = defOf(r.key, rows);
        const why = !row?.line_rich_menu_id ? 'まだ LINE に登録していない' : d.registeredSig !== menuSignature(d) ? 'LINE は古い内容のまま' : '';
        return why ? { key: r.key, group: r.group as string, label: pageLabel(r.key), why, def: d } : null;
      })
      .filter((x): x is { key: MenuRole; group: string; label: string; why: string; def: RichMenuDef } => !!x);

  /**
   * 「LINE に反映」（2026-12-04。保存・タブの組・LINE への登録が別々のボタンで迷ったので、1つにまとめた）
   *   1. 開いているメニューに未保存の変更があれば保存する（同じ中身を使うメニューにも入る）
   *   2. タブ付きなら、タブの文言・識別名を同じ組のほかのメニューにもそろえて保存する（1枚だけ違うと、切り替えた先でタブが変わって見える）
   *   3. LINE と違うメニューを全部集めて、確認を出してから、まとめて作り直す。1枚でも空のボタンがあれば何も送らない
   */
  const reflectAll = async () => {
    const probs = richMenuProblems(def);
    if (probs.length) {
      showError(`このままでは LINE に反映できません（${probs.join('、')}）`);
      return;
    }
    // まだ保存していないメニュー（見本のまま）も、保存してから反映する
    const wasDirty = dirty || !current;
    try {
      if (wasDirty) await save();
      setBusy('register');
      let rows = await getSavedRichMenus();
      // 2. タブの文言・識別名を組にそろえる（位置は各メニューのもの）
      const myTabs = (rows.find((m) => roleOf(m) === role)?.definition as RichMenuDef | undefined)?.tabs ?? null;
      if (myTabs && currentGroup && currentGroup !== 'reserved') {
        let changed = false;
        for (const m of allRoles.filter((r) => r.group === currentGroup && r.key !== role)) {
          const row = rows.find((x) => roleOf(x) === m.key);
          const d = row?.definition as RichMenuDef | undefined;
          if (!row || !d?.tabs) continue;
          const next = { ...myTabs, position: defaultTabsFor(m.key).position };
          if (JSON.stringify(d.tabs) === JSON.stringify(next)) continue;
          await saveRichMenu({ id: row.id, name: row.name, definition: { ...d, tabs: next }, image_url: row.image_url, line_rich_menu_id: row.line_rich_menu_id, alias_id: row.alias_id });
          changed = true;
        }
        if (changed) rows = await getSavedRichMenus();
      }
      // 3. LINE と違うメニューを集める
      const targets = pendingFrom(rows, role);
      if (!targets.length) {
        setSaved(rows);
        showToast('LINE のメニューは、すべてこの画面と同じです');
        return;
      }
      for (const t of targets) {
        try {
          buildRichMenuObject(t.def);
        } catch (e: any) {
          throw new Error(`「${t.label}」: ${e?.message ?? '空のボタンがあります'}`);
        }
      }
      const individually = targets.some((t) => t.group !== 'registered');
      const ok = await appConfirm({
        title: `${targets.length} 枚のメニューを LINE に反映します`,
        message:
          `${targets.map((t) => `・${GROUP_TAGS[t.group]?.name ?? ''} › ${t.label}（${t.why}）`).join('\n')}\n\n` +
          '反映すると、これらのメニューが出ている人の LINE がすぐ新しい内容に変わります。' +
          (individually ? '\n1人ずつ紐づけている人（未登録の人・管理者など）は、作り直したメニューに付け直します（未登録の人は名簿GASの毎晩の同期で付け直ります）。' : ''),
        confirmLabel: 'まとめて反映する',
      });
      if (!ok) {
        setSaved(rows);
        if (wasDirty) showToast('保存だけしました（LINE は前のままです）');
        return;
      }
      let adminHadOld = false;
      for (const t of targets) {
        const r = await registerOne(t.key, t.def, null, await getSavedRichMenus());
        if (t.group === 'admin' && r.old) adminHadOld = true;
      }
      // 管理者の組: 作り直すと紐づけが外れるので、前に登録してあったなら1枚目に紐づけ直す
      if (adminHadOld) {
        const entry = (await getSavedRichMenus()).find((m) => roleOf(m) === 'admin_normal')?.line_rich_menu_id ?? null;
        if (entry) await richMenuApi('link_admins', { richMenuId: entry });
      }
      rows = await getSavedRichMenus();
      setSaved(rows);
      openRole(role, rows);
      await loadLine();
      showToast(`${targets.length} 枚を LINE に反映しました。「この人だけに反映」で実機を確認してください`);
    } catch (e: any) {
      showError(e?.message ?? 'LINE への反映に失敗しました');
      await Promise.all([loadSaved(), loadLine()]);
    } finally {
      setBusy(null);
    }
  };

  const withLine = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
      await loadLine();
    } catch (e: any) {
      showError(e?.message ?? '失敗しました');
    } finally {
      setBusy(null);
    }
  };

  const idList = userIds
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => /^U[0-9a-f]{32}$/.test(s));

  const lineId = current?.line_rich_menu_id ?? null;
  /** 役割の決まったエイリアス（登録促進のみ）と、それがいまのメニューを指しているか */
  const roleAlias = def.tabs ? null : (ROLE_ALIASES[role] ?? null);
  const roleAliasOk = !!roleAlias && !!lineId && aliases.some((a) => a.richMenuAliasId === roleAlias && a.richMenuId === lineId);
  /** LINE に登録済みだが、画面の内容（未保存を含む）と違う＝LINE は古いまま。手持ち画像を選んだときも古い扱い */
  const lineOutdated = !!lineId && (def.registeredSig !== menuSignature(def) || !!customImage);
  const tabPreview = def.tabs;
  /** その役割のメニューが、LINE に登録済みだが古い内容のままか（開いているメニューは未保存の変更も見る） */
  const roleOutdated = (r: MenuRole): boolean => {
    if (r === role) return lineOutdated;
    const row = savedFor(r);
    if (!row?.line_rich_menu_id) return false;
    const d = defOf(r);
    return d.registeredSig !== menuSignature(d);
  };
  /** まだ作っていないメニュー（保存行も、中身の元の保存行も無い）。反映の対象にしない */
  const notCreated = (r: MenuRole) => r !== role && !savedFor(r) && !(LINKED_SOURCE[r] && savedFor(LINKED_SOURCE[r]!));
  /** 段（出す相手）ごとの、LINE に反映できていないメニュー（古いまま・まだ登録していない）。予約の段は、出す前なので数えない */
  const pendingIn = (group: string): Array<{ key: MenuRole; label: string; why: string }> =>
    group === 'reserved'
      ? []
      : allRoles
          .filter((r) => r.group === group && !notCreated(r.key))
          .map((r) => ({ key: r.key, label: r.label, why: !(r.key === role ? lineId : savedFor(r.key)?.line_rich_menu_id) ? 'まだ LINE に登録していない' : roleOutdated(r.key) ? 'LINE は古い内容のまま' : '' }))
          .filter((x) => x.why);
  const pendingAll = savedLoaded ? ROLE_GROUPS.flatMap((g) => pendingIn(g.key).map((x) => ({ ...x, group: GROUP_TAGS[g.key].name }))) : [];
  const currentGroup = allRoles.find((r) => r.key === role)?.group ?? '';
  /** 登録済みの人の1枚目「ホーム」の、LINE 上の ID と、それがいま全員の既定か */
  const homeLineId = (role === 'normal' ? lineId : savedFor('normal')?.line_rich_menu_id) ?? null;
  const homeIsDefault = !!homeLineId && defaultId === homeLineId;
  /** 「ホーム」を全員の既定にする。組に反映できていないメニューがあれば止める（タブで切り替えた先が古いままになる） */
  const makeHomeDefault = async () => {
    if (!homeLineId) return;
    const p = pendingIn('registered');
    if (p.length) {
      showError(`「登録済みの人」の組に、LINE に反映できていないメニューがあります（${p.map((x) => x.label).join('、')}）。先に反映してください`);
      return;
    }
    if (!(await appConfirm({ title: '友だち全員の既定メニューにしますか？', message: '「ホーム → マイメニュー」が、1人ずつ紐づけていない友だち全員に、すぐ出ます。\n未登録の人・管理者など、1人ずつ紐づけてある人は変わりません。\n戻すときは、下の一覧の「既定を解除」を押します。', confirmLabel: '全員の既定にする' }))) return;
    await withLine('default', async () => { await richMenuApi('set_default', { richMenuId: homeLineId }); showToast('全員の既定メニューにしました'); });
  };
  /** 人に紐づける前の点検: 同じ組に反映できていないメニューがあれば、エラーで知らせて止める（タブで切り替えた先が古いままになるため） */
  const assertGroupReflected = () => {
    const p = pendingIn(currentGroup);
    if (p.length) throw new Error(`同じ組に、LINE に反映できていないメニューがあります（${p.map((x) => `${x.label}: ${x.why}`).join('、')}）。先に「LINE に反映」を押してください。このままだと、タブで切り替えた先に古いメニューが出ます`);
  };

  return (
    <div className="space-y-4">
      <div className="bg-white p-6 rounded-2xl shadow border border-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
              <LayoutGrid size={20} className="text-teal-600" />
              リッチメニュー
            </h2>
            <p className="text-base text-slate-500 mt-1">
              公式LINEの下に出るメニューを作ります。「1 中身を作る」でボタンの名前や行き先を、「2 対象ごとのリッチメニュー構成」でだれにどのタブで出すかを直します。直したら「LINE に反映」を押すだけで、関係するメニューがまとめて新しくなります。
            </p>
          </div>
        </div>
      </div>

      {/* ❶ 中身を作る: メニュー1枚の中身（タイル・レイアウト・色）は1か所で直す。同じ中身を使うメニューに自動で入る。ここは保存だけ（LINE は変わらない） */}
      <section id="rm-content-top" className="bg-white rounded-2xl shadow border border-teal-200 scroll-mt-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-teal-600 text-white px-6 py-3 rounded-t-2xl">
          <span className="flex items-center justify-center w-8 h-8 rounded-full bg-white text-teal-700 text-xl font-black">1</span>
          <h3 className="text-xl font-bold">中身を作る</h3>
          <span className="text-sm text-teal-50">メニュー1枚ごとに、ボタンの名前・行き先・色を直します。直した内容は、そのメニューを使っているところ全部に入ります</span>
        </div>
        <div className="p-6">
        <div className="rounded-lg border border-slate-200 px-3 py-2">
          <div className="flex flex-wrap gap-1">
            {contentPages.map((c) => {
              const active = role === c.role || linkedSource === c.role;
              const used = [c.role, ...linkedRolesOf(c.role)].map((r) => ROLE_GROUPS.find((g) => g.key === allRoles.find((x) => x.key === r)?.group)?.label.replace('に出る', '')).filter(Boolean);
              return (
                <button
                  key={c.role}
                  onClick={() => switchRole(c.role)}
                  title={`使っているところ: ${[...new Set(used)].join('・')}`}
                  className={`px-3 py-2 text-base font-bold rounded-lg border transition ${active ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'}`}
                >
                  {c.label}
                </button>
              );
            })}
            {/* ＋: 新しいメニューを足す（名前を入れて「作る」）。作ったメニューは下の「予約」の段に入る */}
            {newName === null ? (
              <button
                onClick={() => setNewName('')}
                disabled={!!busy}
                title="新しいメニューを作ります（まだ LINE には出ません）"
                className="flex items-center justify-center w-10 py-2 text-xl font-black leading-none text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                aria-label="新しいメニューを作る"
              >
                ＋
              </button>
            ) : (
              <span className="flex items-center gap-1">
                <input
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') createCustomMenu(newName); if (e.key === 'Escape') setNewName(null); }}
                  placeholder="新しいメニューの名前（例: 夏祭り）"
                  maxLength={20}
                  className="w-56 text-base border border-emerald-400 rounded-lg px-2 py-2"
                />
                <button onClick={() => createCustomMenu(newName)} disabled={!!busy || !newName.trim()} className="px-3 py-2 text-base font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50">
                  {busy === 'create' ? <Loader2 size={14} className="animate-spin" /> : '作る'}
                </button>
                <button onClick={() => setNewName(null)} disabled={!!busy} className="px-2 py-2 text-sm text-slate-500 hover:text-slate-800">
                  やめる
                </button>
              </span>
            )}
          </div>
        </div>

        <p className="text-sm text-slate-500 mt-2">
          {current ? '保存済みの内容を編集しています。' : 'まだ保存していません（サンプルが入っています）。'}
          {dirty && <span className="text-amber-700 font-bold ml-1">未保存の変更があります</span>}
        </p>

        {/* 並びは LINE公式アカウントの管理画面（コンテンツ設定）にそろえた（2026-12-01。はなさんの依頼: 見慣れた形のほうが迷わない）:
            左＝プレビュー（トーク画面の下にメニュー。押せる範囲に A・B… の記号）、右＝テンプレート・画像・アクション（記号ごとに開く）。
            向こうと違うのは、画像を自動で作るので、アクションの中にボタンの見た目（アイコン・文言）も入っていること */}
        <div className="grid gap-8 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] mt-5">
          {/* 左: プレビューと保存。広い画面では固定して、右の設定を下へ進めても見えたままにする。狭い画面では上に出す */}
          <div className="space-y-3 lg:sticky lg:top-4 lg:self-start">
            <p className="text-base font-bold text-slate-600">プレビュー</p>
            <div className="w-2/3 mx-auto lg:w-full rounded-xl border border-slate-300 overflow-hidden bg-white">
              {/* トーク画面のつもりの余白（メニューが画面の下に付くことが分かるように） */}
              <div className="h-28 lg:h-44 bg-sky-200/70 px-4 py-4">
                <span className="inline-block rounded-full bg-white px-3 py-1.5 text-sm text-slate-600">トーク画面</span>
              </div>
              <div className="relative">
                <canvas ref={canvasRef} className="block w-full" />
                {/* 押せる範囲（LINE に登録する領域と同じ）。記号を押すと、右のそのアクションが開く */}
                {showAreas && savedLoaded && tileRects(contentDef).map((r, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => focusTile(i)}
                    title={`${tileLetter(i)} の設定を開く`}
                    aria-label={`${tileLetter(i)} の設定を開く`}
                    className={`absolute flex items-center justify-center border-2 transition ${isTileOpen(i) ? 'border-emerald-500 bg-emerald-400/15' : 'border-emerald-500/50 hover:bg-emerald-400/10'}`}
                    style={{ left: `${(r.x / RM_W) * 100}%`, top: `${(r.y / RM_H) * 100}%`, width: `${(r.w / RM_W) * 100}%`, height: `${(r.h / RM_H) * 100}%` }}
                  >
                    <span className="text-2xl font-black text-white" style={{ textShadow: '0 0 3px #000, 0 0 6px #000' }}>{tileLetter(i)}</span>
                  </button>
                ))}
                {!savedLoaded && (
                  <div className="absolute inset-0 flex items-center justify-center gap-2 bg-slate-50 text-base text-slate-400">
                    <Loader2 size={16} className="animate-spin" /> 保存したメニューを読み込んでいます…
                  </div>
                )}
              </div>
              <div className="border-t border-slate-200 py-2 text-center text-sm text-slate-700">{def.chatBarText || 'メニュー'} ▾</div>
            </div>
            <label className="flex items-center gap-1.5 text-sm text-slate-600 cursor-pointer">
              <input type="checkbox" checked={showAreas} onChange={(e) => setShowAreas(e.target.checked)} />
              押せる範囲と記号（A・B…）を重ねて見せる
            </label>
            {contentDef !== def && <p className="text-sm text-slate-500">ここは中身だけです。上のタブは、下の「2 対象ごとのリッチメニュー構成」で付きます。</p>}

            {/* ❶ で保存も LINE への反映もできる。反映は、この中身を使っているメニュー全部をまとめて作り直す（1枚ずつだと一部だけ古いまま残った。2026-12-01） */}
            <div className="rounded-lg border border-teal-200 bg-teal-50/50 px-3 py-3 space-y-2">
              {/* 案1（2026-12-04）: 押すボタンは「LINE に反映」1つ。保存も、同じ中身・同じタブの組のメニューへの反映もまとめてする。
                  下書きのまま置いておきたいときだけ、小さい「下書き保存」を使う */}
              <button onClick={() => reflectAll()} disabled={!!busy || !!linkedSource} className="flex items-center gap-1.5 px-4 py-2.5 text-base font-bold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50" title="保存して、LINE と違うメニューを全部作り直します（押すと一覧の確認が出ます）">
                {busy === 'register' ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} LINE に反映
              </button>
              <button onClick={() => save().catch((e) => showError(e.message))} disabled={!!busy || !!linkedSource} className="flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900 underline disabled:opacity-50" title="この画面にだけ保存します。LINE のメニューは変わりません">
                {busy === 'save' ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} 下書き保存（LINE は変わらない）
              </button>
              <p className="text-sm text-slate-600">「LINE に反映」を押すと、保存して、この中身を使っているメニューが全部、新しい内容に変わります。押す前に、変わるメニューの一覧が出ます。</p>
              <p className="text-sm text-slate-600">
                この中身を使っているところ:{' '}
                {[contentRole, ...linkedRolesOf(contentRole)].map((r) => allRoles.find((x) => x.key === r)?.label).filter(Boolean).join('、')}
              </p>
            </div>
          </div>

          {/* 右: 設定。中身の元が別にあるメニューは、ここでは中身を直せない（直せるのはタブ＝見せ方だけ） */}
          <div className="space-y-6 min-w-0">
            {linkedSource && (
              <p className="text-sm font-bold text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2">
                いま選んでいるメニュー（{allRoles.find((r) => r.key === role)?.label}）の中身は「{contentPages.find((c) => c.role === linkedSource)?.label}」です。直すときは、上の「{contentPages.find((c) => c.role === linkedSource)?.label}」を押してください。
              </p>
            )}

            <fieldset disabled={!!linkedSource} className="min-w-0 border-0 p-0 m-0 space-y-4 disabled:opacity-60">
              <div className="grid gap-2 sm:grid-cols-[8rem_1fr] sm:items-center">
                <span className="text-xl text-slate-700">メニュー名</span>
                <input value={def.name} onChange={(e) => update({ name: e.target.value })} aria-label="メニュー名（管理用）" className="w-full text-base border border-slate-300 rounded-lg px-3 py-2" />
              </div>
              <div className="grid gap-2 sm:grid-cols-[8rem_1fr] sm:items-center">
                <span className="text-xl text-slate-700">テンプレート</span>
                <select value={def.template} onChange={(e) => setDef(defForTemplate(e.target.value as RichMenuDef['template'], def))} aria-label="テンプレート" className="w-full text-base border border-slate-300 rounded-lg px-3 py-2">
                  {TEMPLATES.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-2 sm:grid-cols-[8rem_1fr] sm:items-center">
                <span className="text-xl text-slate-700">配色</span>
                <select
                  value={COLOR_PRESETS.find((p) => p.colors === def.colors)?.key ?? 'custom'}
                  onChange={(e) => {
                    const p = COLOR_PRESETS.find((x) => x.key === e.target.value);
                    if (p) {
                      update({ colors: p.colors });
                      setUseSavedImage(false);
                    }
                  }}
                  aria-label="配色"
                  className="w-full text-base border border-slate-300 rounded-lg px-3 py-2"
                >
                  {COLOR_PRESETS.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label}
                    </option>
                  ))}
                  <option value="custom">（保存した配色）</option>
                </select>
              </div>
              <div className="grid gap-2 sm:grid-cols-[8rem_1fr] sm:items-center">
                <span className="text-xl text-slate-700">下のバーの文言</span>
                <div>
                  <input value={def.chatBarText} maxLength={14} onChange={(e) => update({ chatBarText: e.target.value })} aria-label="下のバーの文言" className="w-full text-base border border-slate-300 rounded-lg px-3 py-2" />
                  <p className="text-right text-sm text-slate-500 mt-0.5 tabular-nums">{def.chatBarText.length}/14</p>
                </div>
              </div>
            </fieldset>

            {/* 画像: ふだんは上の内容から自動で作る。手持ちの画像に差し替えることもできる */}
            <div className="grid gap-2 sm:grid-cols-[8rem_1fr] sm:items-start">
              <span className="text-xl text-slate-700">画像</span>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-4 py-2 text-base font-bold text-slate-700 border border-slate-400 rounded-lg cursor-pointer hover:bg-slate-50">
                    <ImageIcon size={14} />
                    変更
                    <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => setCustomImage(e.target.files?.[0] ?? null)} />
                  </label>
                  <span className="text-sm text-slate-500">
                    いまは: {customImage ? '手持ちの画像' : savedImageUrl ? '保存した画像' : '設定から自動で作った画像'}（2500×1686）
                  </span>
                </div>
                {customImage ? (
                  <p className="text-sm text-slate-500">
                    {customImage.name}（{Math.round(customImage.size / 1024)}KB）を使います。「保存」で Storage に置かれ、以後はその画像が表示されます。{' '}
                    <button onClick={() => setCustomImage(null)} className="text-blue-600 hover:underline">
                      取り消す
                    </button>
                  </p>
                ) : savedImageUrl ? (
                  <p className="text-sm text-slate-500">
                    保存した画像を表示しています。ボタンや色を直した内容を画像に反映するには{' '}
                    <button onClick={() => setUseSavedImage(false)} className="text-blue-600 hover:underline">
                      自動で作る画像に切り替える
                    </button>
                    （次の「保存」で画像も置き換わります）。
                  </p>
                ) : isUploadedImage(current) ? (
                  <p className="text-sm text-slate-500">
                    設定から自動で作った画像を表示しています。{' '}
                    <button onClick={() => setUseSavedImage(true)} className="text-blue-600 hover:underline">
                      保存した画像に戻す
                    </button>
                  </p>
                ) : (
                  <p className="text-sm text-slate-500">手持ちの画像（PNG・JPEG、1MB まで）に差し替えるときに押します。押せる範囲は、テンプレートのままです。</p>
                )}
              </div>
            </div>

            {/* アクション: 押せる範囲ごと（A・B…）に、ボタンの見た目と、押したときの動き */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xl text-slate-700">アクション</span>
                <div className="flex" role="group" aria-label="アクションの並べ方">
                  <button
                    type="button"
                    onClick={() => { setExpandAll(false); setOpenTile(null); }}
                    aria-pressed={!expandAll}
                    title="たたんで一覧にする"
                    className={`px-3 py-2 border border-slate-300 rounded-l-lg ${!expandAll ? 'bg-slate-200 text-slate-900' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                  >
                    <List size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpandAll(true)}
                    aria-pressed={expandAll}
                    title="すべて開く"
                    className={`px-3 py-2 border border-l-0 border-slate-300 rounded-r-lg ${expandAll ? 'bg-slate-200 text-slate-900' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                  >
                    <Maximize2 size={16} />
                  </button>
                </div>
              </div>

              {def.tiles.map((t, i) => {
                const open = isTileOpen(i);
                const summary = t.action.type === 'uri' ? `リンク: ${t.action.uri || '（未入力）'}` : t.action.type === 'message' ? `テキスト: ${t.action.text || '（未入力）'}` : '設定しない';
                return (
                  <div key={i} id={`rm-tile-${i}`} className={`rounded-lg border scroll-mt-4 ${open ? 'border-emerald-500' : 'border-slate-200'}`}>
                    <button
                      type="button"
                      onClick={() => { if (expandAll) return; setOpenTile(open ? null : i); }}
                      aria-expanded={open}
                      className="w-full flex items-center gap-2 px-4 py-3 text-left"
                    >
                      <ChevronDown size={16} className={`shrink-0 text-blue-600 transition-transform ${open ? '' : '-rotate-90'}`} />
                      <span className="shrink-0 w-5 font-bold text-blue-700">{tileLetter(i)}</span>
                      <span className="shrink-0 max-w-[40%] truncate text-base text-slate-800">{t.label.replace(/\n/g, ' ') || '（ボタン名なし）'}</span>
                      {!open && <span className="ml-auto min-w-0 truncate text-sm text-slate-400">{summary}</span>}
                    </button>
                    {open && (
                      <fieldset disabled={!!linkedSource} className="min-w-0 border-0 m-0 px-4 pb-4 pt-0 space-y-3 text-base disabled:opacity-60">
                        {/* ボタンの見た目（画像を自動で作るための設定。LINE の管理画面には無い欄。「ボタン名」はアイコンの下に出る文字（2026-12-01 に「文言」から呼び替え。すぐ上に「アイコン」の欄があるので「アイコン名」にはしなかった）） */}
                        <div className="grid gap-2 sm:grid-cols-[6rem_1fr] sm:items-start">
                          <span className="text-slate-600 sm:text-right sm:pt-2">アイコン</span>
                          <div className="flex flex-wrap gap-2">
                            {/* 線画（richMenuIcons.ts）から選ぶ。「絵文字を入れる」を選ぶと文字で入れられる */}
                            <select
                              value={t.icon.startsWith(ICON_PREFIX) ? t.icon : ''}
                              onChange={(e) => updateTile(i, { icon: e.target.value || emojiForIcon(t.icon) })}
                              aria-label={`${tileLetter(i)} のアイコン`}
                              className="min-w-0 flex-1 border border-slate-300 rounded-lg px-2 py-2"
                            >
                              <option value="">絵文字を入れる</option>
                              {LINE_ICONS.map((ic) => (
                                <option key={ic.key} value={ICON_PREFIX + ic.key}>
                                  {ic.label}
                                </option>
                              ))}
                            </select>
                            {!t.icon.startsWith(ICON_PREFIX) && (
                              <input value={t.icon} onChange={(e) => updateTile(i, { icon: e.target.value })} aria-label="絵文字" className="w-16 text-center text-xl border border-slate-300 rounded-lg px-1 py-1" />
                            )}
                          </div>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-[6rem_1fr] sm:items-start">
                          <span className="text-slate-600 sm:text-right sm:pt-2">ボタン名</span>
                          <div className="space-y-2">
                            <input value={t.label} onChange={(e) => updateTile(i, { label: e.target.value })} placeholder="アイコンの下に出る名前（改行で2行）" aria-label={`${tileLetter(i)} のボタン名`} className="w-full border border-slate-300 rounded-lg px-3 py-2" />
                            {(def.template === 'promo' || def.template === 'promo_tall') && i === 0 && (
                              <>
                                <input value={t.sub ?? ''} onChange={(e) => updateTile(i, { sub: e.target.value })} placeholder="説明（改行可）" aria-label="説明" className="w-full border border-slate-300 rounded-lg px-3 py-2" />
                                <input value={t.button ?? ''} onChange={(e) => updateTile(i, { button: e.target.value })} placeholder="ボタン風の文言" aria-label="ボタン風の文言" className="w-full border border-slate-300 rounded-lg px-3 py-2" />
                              </>
                            )}
                          </div>
                        </div>
                        {/* 押したときの動き */}
                        <div className="grid gap-2 sm:grid-cols-[6rem_1fr] sm:items-start">
                          <span className="text-slate-600 sm:text-right sm:pt-2">タイプ</span>
                          <div className="space-y-2">
                            <select
                              value={t.action.type}
                              onChange={(e) => {
                                const ty = e.target.value as Tile['action']['type'];
                                updateTile(i, { action: ty === 'uri' ? { type: 'uri', uri: '' } : ty === 'message' ? { type: 'message', text: '' } : { type: 'none' } });
                              }}
                              aria-label={`${tileLetter(i)} のタイプ`}
                              className="w-full border border-slate-300 rounded-lg px-3 py-2"
                            >
                              <option value="uri">リンク</option>
                              <option value="message">テキスト</option>
                              <option value="none">設定しない</option>
                            </select>
                            {t.action.type === 'uri' && (
                              <>
                                <p className="text-sm text-slate-500">押すと、このページを開きます。</p>
                                <input value={t.action.uri} onChange={(e) => updateTile(i, { action: { type: 'uri', uri: e.target.value } })} placeholder="https://…" aria-label={`${tileLetter(i)} のリンク`} className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono text-sm" />
                              </>
                            )}
                            {t.action.type === 'message' && (
                              <>
                                <p className="text-sm text-slate-500">押すと、この文がトークに送られます。「バス」「お問い合わせ」のような決まった言葉を入れると、その返事が返ります（{MESSAGE_TEXT_MAX}文字以内）。</p>
                                <textarea value={t.action.text} maxLength={MESSAGE_TEXT_MAX} rows={3} onChange={(e) => updateTile(i, { action: { type: 'message', text: e.target.value } })} aria-label={`${tileLetter(i)} のテキスト`} className="w-full border border-slate-300 rounded-lg px-3 py-2" />
                                <p className="text-right text-sm text-slate-500 tabular-nums">{t.action.text.length}/{MESSAGE_TEXT_MAX}</p>
                              </>
                            )}
                            {t.action.type === 'none' && <p className="text-sm text-slate-500">押しても何も起きません（見せるだけのボタン）。</p>}
                          </div>
                        </div>
                      </fieldset>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        </div>
      </section>

      {/* ❷ 対象ごとのリッチメニュー構成: 「誰に出るか」の段ごとに、どのメニューをどの順のタブで出すか。選んだメニューの タブの文言・LINE への反映・確かめる・出す相手 をここで行う */}
      <section className="bg-white rounded-2xl shadow border border-indigo-200">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-indigo-600 text-white px-6 py-3 rounded-t-2xl">
          <span className="flex items-center justify-center w-8 h-8 rounded-full bg-white text-indigo-700 text-xl font-black">2</span>
          <h3 className="text-xl font-bold">対象ごとのリッチメニュー構成</h3>
          <span className="text-sm text-indigo-50">出す相手ごとに、どのメニューを、どの順のタブで出すかを決めます。メニューを押すと、下でタブの文言・LINE への反映・紐づけができます</span>
        </div>
        <div className="p-6">
        {/* LINE に反映できていないメニューがあれば、いちばん上で赤く知らせる（「古いまま」は気づけない。2026-12-01 はなさんの依頼） */}
        {pendingAll.length > 0 && (
          <div role="alert" className="mb-4 rounded-lg border-2 border-red-300 bg-red-50 px-4 py-3">
            <p className="text-base font-bold text-red-800">⚠ LINE に反映できていないメニューが {pendingAll.length} 枚あります</p>
            <ul className="mt-1 space-y-1">
              {pendingAll.map((x) => (
                <li key={x.key} className="text-sm text-red-800">
                  <button type="button" onClick={() => switchRole(x.key)} className="font-bold underline hover:text-red-950">{x.group} › {x.label}</button>
                  ：{x.why}
                </li>
              ))}
            </ul>
            {/* 案3（2026-12-04）: どのボタンを押せば終わるかを探さなくてよいように、ここから全部まとめて反映できる */}
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <button onClick={() => reflectAll()} disabled={!!busy} className="flex items-center gap-1.5 px-4 py-2.5 text-base font-bold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50">
                {busy === 'register' ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} まとめて LINE に反映（{pendingAll.length} 枚）
              </button>
              <span className="text-sm text-red-700">押すと、反映するメニューの一覧が出ます。反映するまで、LINE には前の内容が出ます。</span>
            </div>
          </div>
        )}
        {/* 段ごとに、左に色付きの名札（だれに出すか）、右にメニューをタブの並び順で「→」でつないで出す（2026-12-01。
            人のマーク＋「〜に出る」の見出しは読みにくかった）。ボタンの名前は中身の名前だけ（何枚目かは並びで分かる） */}
        {/* 札の凡例。「LINE登録済み」は ✓ だけにして、意味は右上にまとめる（ボタンが長くなるため。2026-12-01） */}
        <p className="mb-2 flex flex-wrap justify-end gap-x-4 gap-y-1 text-sm text-slate-600">
          <span><span className="font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">✓</span> LINE に登録済み</span>
          <span><span className="font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-800">⚠ LINE は古い</span> 反映が要る</span>
        </p>
        <div className="space-y-2">
          {ROLE_GROUPS.map((g) => {
            const activeGroup = allRoles.find((r) => r.key === role)?.group === g.key;
            const tag = GROUP_TAGS[g.key];
            const members = allRoles.filter((r) => r.group === g.key).sort((a, b) => defaultTabsFor(a.key).position - defaultTabsFor(b.key).position);
            return (
              <div key={g.key} className={`flex flex-col sm:flex-row gap-x-4 gap-y-2 rounded-lg border px-3 py-3 ${activeGroup ? 'border-indigo-300 bg-indigo-50/40' : 'border-slate-200'}`}>
                {/* 名札を押すと、その組（1枚目）が選ばれる。反映も紐づけも組ごとに動かすので、相手から選べるようにした（2026-12-01） */}
                <button
                  type="button"
                  onClick={() => members[0] && !activeGroup && switchRole(members[0].key)}
                  aria-pressed={activeGroup}
                  title={`「${tag.name}」の組を選ぶ`}
                  className={`shrink-0 sm:w-36 flex items-center justify-center rounded-lg px-3 py-2 text-lg font-bold transition ${tag.cls} ${activeGroup ? 'ring-2 ring-indigo-500' : 'hover:ring-2 hover:ring-slate-400 cursor-pointer'}`}
                >
                  {tag.name}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1">
                    {members.map((r, i) => {
                      const badge = roleBadge(r.key);
                      const active = role === r.key;
                      return (
                        <React.Fragment key={r.key}>
                          {/* タブの並び順。予約の段はタブではないので矢印を出さない */}
                          {i > 0 && g.key !== 'reserved' && <span className="text-slate-400 font-bold" aria-hidden="true">→</span>}
                          <button
                            onClick={() => switchRole(r.key)}
                            title={`${r.label}。${r.hint}`}
                            className={`flex items-center gap-2 px-3 py-2 text-base font-bold rounded-lg border transition ${active ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'}`}
                          >
                            {contentPages.find((c) => c.role === (LINKED_SOURCE[r.key] ?? r.key))?.label ?? r.label}
                            <span className={`text-sm font-bold px-1.5 py-0.5 rounded ${active ? 'bg-white/90 text-indigo-800' : badge.cls}`} title={badge.label === '✓' ? 'LINE に登録済み' : undefined}>{badge.label}</span>
                          </button>
                        </React.Fragment>
                      );
                    })}
                  </div>
                  <p className="mt-1 text-sm text-slate-500">{tag.note}</p>
                  {/* 登録済みの人の段: 実際に全員の既定になっているかと、するボタン（LINE の実際の状態を出す。予定の説明だけだと食い違いに気づけない） */}
                  {g.key === 'registered' && !lineLoading && (homeIsDefault ? (
                    <p className="mt-1 text-sm font-bold text-emerald-700">★ いま、全員の既定になっています</p>
                  ) : (
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-amber-800">
                        ⚠ まだ全員には出ていません（いま出ているのは、{defaultManagedElsewhere ? 'LINE公式アカウントの管理画面で作ったメニュー' : defaultId ? '別のメニュー' : '既定なし＝メニューなし'}）
                      </p>
                      <button
                        onClick={makeHomeDefault}
                        disabled={!!busy || !homeLineId}
                        className="flex items-center gap-1 px-3 py-1.5 text-sm font-bold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
                        title={homeLineId ? '押すと確認が出ます' : '先に「ホーム」を LINE に反映してください'}
                      >
                        {busy === 'default' ? <Loader2 size={14} className="animate-spin" /> : <Star size={14} />} 全員の既定にする
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* 選んだメニュー */}
        <div className="mt-5 rounded-xl border border-indigo-200 bg-indigo-50/30 px-4 py-4">
          {/* LINE に出る見た目（タブ付き）。❶ のプレビューは中身だけなので、タブはここで確かめる */}
          <div className="max-w-xs">
            <p className="text-sm font-bold text-slate-600">LINE に出る見た目{def.tabs ? '（タブ付き）' : '（タブなし）'}</p>
            <div className="relative mt-1 rounded-lg border border-slate-300 overflow-hidden bg-white">
              <canvas ref={lineCanvasRef} className="block w-full" />
              {/* タブを押すと、LINE と同じように、同じ組のそのメニューに切り替わる（画面の中だけ。LINE は変わらない） */}
              {def.tabs && currentGroup !== 'reserved' && def.tabs.labels.map((label, i) => {
                const target = allRoles.find((r) => r.group === currentGroup && defaultTabsFor(r.key).position === i);
                if (!target) return null;
                const n = def.tabs!.labels.length;
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => switchRole(target.key)}
                    title={`タブ「${label}」に切り替える`}
                    aria-label={`タブ「${label}」に切り替える`}
                    className={`absolute top-0 ${def.tabs!.position === i ? 'cursor-default' : 'cursor-pointer hover:bg-white/25'}`}
                    style={{ left: `${(i / n) * 100}%`, width: `${100 / n}%`, height: '15%' }}
                  />
                );
              })}
            </div>
            {def.tabs && currentGroup !== 'reserved' && <p className="mt-1 text-sm text-slate-500">上のタブを押すと、LINE と同じように切り替わります（この画面の中だけ。LINE は変わりません）。</p>}
          </div>
          <div className="grid gap-4 lg:grid-cols-2 mt-3">
          <div className="space-y-3 min-w-0">
            {/* タブ */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm space-y-2">
              <label className="flex items-center gap-2 font-bold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!def.tabs}
                  disabled={isCustomRole(role)}
                  onChange={(e) => updateTabs(e.target.checked ? defaultTabsFor(role) : null)}
                />
                上にタブを付ける（2つか3つのメニューを切り替える）{isCustomRole(role) && <span className="font-normal text-slate-500">　※「＋」で足したメニューはタブなしの1枚です</span>}
              </label>
              {tabPreview && (
                <div className={`grid gap-2 ${tabPreview.labels.length >= 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  {tabPreview.labels.map((_, i) => (
                    <div key={i} className={`rounded border px-2 py-1.5 ${tabPreview.position === i ? 'border-teal-400 bg-white' : 'border-slate-200'}`}>
                      <label className="flex items-center gap-1 text-slate-600">
                        <input type="radio" name="tabpos" checked={tabPreview.position === i} onChange={() => updateTabs({ ...tabPreview, position: i })} />
                        このメニューはタブ{i + 1}
                      </label>
                      <input
                        value={tabPreview.labels[i]}
                        onChange={(e) => {
                          const labels = [...tabPreview.labels];
                          labels[i] = e.target.value;
                          updateTabs({ ...tabPreview, labels });
                        }}
                        placeholder="タブの文言"
                        className="mt-1 w-full border border-slate-300 rounded px-1.5 py-1"
                      />
                      <input
                        value={tabPreview.aliases[i]}
                        onChange={(e) => {
                          const aliases = [...tabPreview.aliases];
                          aliases[i] = e.target.value.replace(/[^a-z0-9_-]/g, '');
                          updateTabs({ ...tabPreview, aliases });
                        }}
                        placeholder="メニューの識別名（半角英数）"
                        className="mt-1 w-full border border-slate-300 rounded px-1.5 py-1 font-mono"
                        title="切替先のメニューの別名。同じ組のほかのメニューでも同じIDを使う"
                      />
                    </div>
                  ))}
                  <p className="col-span-full text-slate-500">
                    タブの文言と識別名は、「LINE に反映」を押すと同じ組のほかのメニューにもそろえて入ります。押した人にだけ切り替わります。
                  </p>
                </div>
              )}
            </div>

            {/* ① LINE に反映（2026-12-04 に1つのボタンにまとめた。保存・タブを組にそろえる・LINE への作り直しを一度にする） */}
            <div className={`rounded-lg border px-3 py-3 space-y-2 ${!lineId || lineOutdated ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50/50'}`}>
              <p className="text-sm font-bold text-slate-700">LINE への反映</p>
              <p className={`text-sm font-bold ${!lineId || lineOutdated ? 'text-amber-800' : 'text-emerald-700'}`}>
                {!lineId
                  ? '⚠ まだ LINE に登録していません'
                  : lineOutdated
                    ? '⚠ LINE のメニューは古い内容のままです。下のボタンで反映してください'
                    : '✓ LINE のメニューはこの内容と同じです'}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button onClick={() => reflectAll()} disabled={!!busy || richMenuProblems(def).length > 0} className="flex items-center gap-1.5 px-4 py-2.5 text-base font-bold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50" title="保存して、LINE と違うメニューを全部作り直します（押すと一覧の確認が出ます）">
                  {busy === 'register' ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} LINE に反映
                </button>
                <button onClick={() => save().catch((e) => showError(e.message))} disabled={!!busy} className="flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900 underline disabled:opacity-50" title="この画面にだけ保存します。LINE のメニューは変わりません">
                  {busy === 'save' ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} 下書き保存（LINE は変わらない）
                </button>
              </div>
              {/* 動きが空のボタンがあると LINE に断られるので、押す前にここで知らせる（2026-12-01） */}
              {richMenuProblems(def).length > 0 && (
                <div className="text-sm font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  <p>このままでは LINE に反映できません。上の「ボタン」の欄で、文やリンクを入れるか、動きを「設定しない」にしてください。</p>
                  <ul className="list-disc pl-5 font-normal">
                    {richMenuProblems(def).map((m) => (<li key={m}>{m}</li>))}
                  </ul>
                </div>
              )}
              {lineId && <p className="text-sm text-slate-500">反映すると LINE 上のメニューは作り直され、個別に紐づけていた人の紐づけは外れます（「出す相手を決める」でもう一度紐づけてください）。</p>}
              {roleAlias && (
                <p className={`text-sm ${roleAliasOk ? 'text-emerald-700' : 'text-amber-700'}`}>
                  エイリアス <code className="font-mono">{roleAlias}</code>：
                  {roleAliasOk ? 'このメニューを指しています（GAS はこの名前で紐づけます）' : '未設定です。「保存して LINE に反映」すると付きます'}
                </p>
              )}
              {lineId && <p className="text-sm text-slate-400 font-mono">richMenuId: {lineId}{current?.alias_id ? ` ／ alias: ${current.alias_id}` : ''}</p>}
            </div>
          </div>
          <div className="space-y-3 min-w-0">
            {/* ② 見え方を確かめる */}
            <div className="rounded-lg border border-slate-200 px-3 py-3 space-y-2">
              <p className="text-sm font-bold text-slate-700">見え方を確かめる</p>
              {lineOutdated && <p className="text-sm text-amber-700">いま反映すると、LINE にある古い内容が出ます。先に「LINE に反映」を押してください。</p>}
            <div className="flex flex-wrap items-center gap-2">
              {/* 相手を選んで、その人にだけ反映（週次配信の「この人に送る」と同じ一覧） */}
              <select
                value={recipient ? recipientId : ''}
                onChange={(e) => changeRecipient(e.target.value)}
                className="text-sm border border-slate-300 rounded-lg px-2 py-2 bg-white"
                title="相手の登録・削除は、右の「相手を登録」か、マスタのタブで行います"
              >
                <option value="">{recipients.length === 0 ? '反映する相手（未登録）' : '反映する相手を選ぶ'}</option>
                {recipients.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <button
                onClick={() => withLine('test', async () => { assertGroupReflected(); await richMenuApi('link_users', { richMenuId: lineId, userIds: [recipient!.line_user_id] }); showToast(`${recipient!.name}さんのLINEに反映しました。トーク画面を開き直して確認してください`); })}
                disabled={!!busy || !lineId || !recipient}
                className="flex items-center gap-1 px-3 py-2 text-sm font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                title="選んだ人にだけ紐づけます"
              >
                {busy === 'test' ? <Loader2 size={14} className="animate-spin" /> : <UserCheck size={14} />} この人だけに反映
              </button>
              <button
                onClick={() => withLine('untest', async () => { await richMenuApi('unlink_users', { userIds: [recipient!.line_user_id] }); showToast(`${recipient!.name}さんの紐づけを解除しました（既定に戻ります）`); })}
                disabled={!!busy || !recipient}
                className="px-3 py-2 text-sm text-slate-600 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-50"
              >
                この人の反映を解除
              </button>
              <TestRecipientsButton onChanged={loadRecipients} />
              <button
                onClick={() => withLine('admins', async () => { assertGroupReflected(); const r = await richMenuApi('link_admins', { richMenuId: lineId }); showToast(`管理者 ${r.line?.linked ?? ''} 人に反映しました`); })}
                disabled={!!busy || !lineId}
                className="flex items-center gap-1 px-3 py-2 text-sm font-bold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50"
                title="管理者（DX委員など）にだけ紐づけます"
              >
                {busy === 'admins' ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />} 管理者だけに反映
              </button>
              <button
                onClick={() => withLine('unadmins', async () => { const r = await richMenuApi('unlink_admins'); showToast(`管理者 ${r.line?.linked ?? ''} 人の紐づけを解除しました（既定に戻ります）`); })}
                disabled={!!busy}
                className="px-3 py-2 text-sm text-slate-600 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-50"
              >
                管理者の反映を解除
              </button>
            </div>
            </div>

            {/* ③ 出す相手を決める */}
            <div className="rounded-lg border border-slate-200 px-3 py-3 space-y-2">
              <p className="text-sm font-bold text-slate-700">出す相手を決める</p>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm space-y-2">
              <p className="font-bold text-slate-600 flex items-center gap-1">
                <Users size={14} /> 特定の人にだけこのメニューを出す
              </p>
              <p className="text-slate-500">
                LINE のユーザーID（Uで始まる33文字）を改行かカンマ区切りで貼り付けてください。名簿のスプレッドシートのID列をそのままコピーできます。班長・地区長に防災訓練タブを出す、特定の人に先に見てもらう、のように使います。
              </p>
              <textarea value={userIds} onChange={(e) => setUserIds(e.target.value)} rows={3} placeholder="Uxxxxxxxx…&#10;Uyyyyyyyy…" className="w-full border border-slate-300 rounded px-2 py-1 font-mono" />
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-500">{idList.length} 件の有効なID</span>
                <button
                  onClick={async () => {
                    if (!lineId || idList.length === 0) return;
                    if (!(await appConfirm({ title: `${idList.length} 人に「${def.name}」を紐づけますか？`, message: 'この人たちには既定ではなくこのメニューが表示されます。', confirmLabel: '紐づける' }))) return;
                    await withLine('link', async () => { const r = await richMenuApi('link_users', { richMenuId: lineId, userIds: idList }); showToast(`${r.line?.linked ?? idList.length} 人に紐づけました`); });
                  }}
                  disabled={!!busy || !lineId || idList.length === 0}
                  className="px-3 py-1.5 text-sm font-bold text-white bg-teal-600 rounded-lg hover:bg-teal-700 disabled:opacity-50"
                >
                  このメニューに紐づける
                </button>
                <button
                  onClick={async () => {
                    if (idList.length === 0) return;
                    if (!(await appConfirm({ title: `${idList.length} 人の個別メニューを解除しますか？`, message: '既定のメニューに戻ります。', confirmLabel: '解除する' }))) return;
                    await withLine('unlink', async () => { await richMenuApi('unlink_users', { userIds: idList }); showToast('解除しました（既定に戻ります）'); });
                  }}
                  disabled={!!busy || idList.length === 0}
                  className="px-3 py-1.5 text-sm text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50"
                >
                  紐づけを解除（既定に戻す）
                </button>
              </div>
            </div>
              {/* 「全員の既定にする」は、上の「登録済みの人」の段に移した（下に埋もれて見つからなかった。2026-12-01）。ここには、ほかのメニューの届き方だけを書く */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {role === 'normal' ? null : (
                  <span className="text-sm text-slate-600">
                    {role === 'normal_2'
                      ? '2枚目は「全員の既定」にしません。1枚目「ホーム」を既定にすると、タブで切り替えて見られます。'
                      : role === 'bosai'
                        ? '班長・地区長にだけ出すメニューです。「全員の既定」にはせず、上の欄にIDを貼って個別に紐づけます。'
                        : allRoles.find((r) => r.key === role)?.group === 'admin'
                          ? '管理者（DX委員）にだけ出すメニューです。「全員の既定」にはしません。3枚とも LINE に反映したあと、1枚目で「見え方を確かめる」の「管理者だけに反映」を押します。'
                        : 'まだ登録していない人にだけ出すメニューです。名簿GASが毎晩紐づけるので、「全員の既定」にはしません（登録済みの人にも出てしまいます）。'}
                  </span>
                )}
              </div>
            </div>
          </div>
          </div>
        </div>
        </div>
      </section>

      {/* LINE 側の一覧 */}
      <div className="bg-white p-5 rounded-2xl shadow border border-slate-200 text-sm">
        {defaultManagedElsewhere && (
          <p className="mb-2 text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            いまの全員の既定は、LINE公式アカウントの管理画面（GUI）で作ったメニューです。API からは読めません。ここで「全員の既定にする」を押すと、そちらより優先して表示されます。
          </p>
        )}
        <div className="flex items-center justify-between mb-2">
          <p className="font-bold text-slate-600">LINE に登録されているメニュー（API で作ったもの）</p>
          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                if (!(await appConfirm({ title: '全員の既定メニューを解除しますか？', message: 'API の既定が無くなり、LINE公式アカウントの管理画面で作ったメニューが表示されます。', confirmLabel: '解除する' }))) return;
                await withLine('cleardefault', async () => { await richMenuApi('clear_default'); showToast('既定を解除しました'); });
              }}
              disabled={!!busy || !defaultId}
              className="text-slate-500 hover:text-red-600 disabled:opacity-40"
            >
              既定を解除
            </button>
            <button onClick={loadLine} className="flex items-center gap-1 text-slate-500 hover:text-slate-800">
              <RefreshCw size={12} /> 読み直す
            </button>
          </div>
        </div>
        {lineLoading ? (
          <p className="text-slate-400 flex items-center gap-1"><Loader2 size={12} className="animate-spin" /> 取得中…</p>
        ) : lineMenus.length === 0 ? (
          <p className="text-slate-400">まだありません。LINE公式アカウントの管理画面で作ったメニューはここには出ません（API とは別管理）。</p>
        ) : (
          <ul className="space-y-1">
            {lineMenus.map((m) => {
              const al = aliases.filter((a) => a.richMenuId === m.richMenuId).map((a) => a.richMenuAliasId);
              const savedRow = saved.find((s) => s.line_rich_menu_id === m.richMenuId);
              return (
                <li key={m.richMenuId} className="flex items-center gap-2 py-1 border-b border-slate-100 last:border-0">
                  <span className={`px-1.5 py-0.5 rounded font-bold ${defaultId === m.richMenuId ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'}`}>{defaultId === m.richMenuId ? '★ 既定' : '登録済み'}</span>
                  <span className="font-bold text-slate-700">{m.name}</span>
                  <span className="text-slate-400">{m.areas.length} 領域{al.length > 0 ? ` ／ alias: ${al.join(', ')}` : ''}{savedRow ? '' : '（この画面の保存なし）'}</span>
                  <span className="flex-1" />
                  <button
                    onClick={async () => {
                      if (!(await appConfirm({ title: `「${m.name}」を LINE から削除しますか？`, message: defaultId === m.richMenuId ? '既定のメニューです。削除すると既定が無くなります。' : '紐づけていた人は既定に戻ります。', confirmLabel: '削除する' }))) return;
                      await withLine('delete', async () => {
                        for (const a of al) await richMenuApi('alias_delete', { aliasId: a }).catch(() => undefined);
                        await richMenuApi('delete', { richMenuId: m.richMenuId });
                        if (savedRow) await saveRichMenu({ id: savedRow.id, name: savedRow.name, definition: savedRow.definition, image_url: savedRow.image_url, line_rich_menu_id: null, alias_id: null });
                        await loadSaved();
                        showToast('削除しました');
                      });
                    }}
                    className="text-slate-400 hover:text-red-600"
                    title="LINE から削除"
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-slate-400 mt-2">
          優先順位: 個別に紐づけたメニュー ＞ ここで「全員の既定」にしたメニュー ＞ LINE公式アカウントの管理画面のメニュー。
        </p>
        {current && (
          <button
            onClick={async () => {
              if (!(await appConfirm({ title: `保存した「${current.name}」を削除しますか？`, message: 'この画面の保存だけを消します。LINE 側に登録済みなら先に上の一覧から削除してください。', confirmLabel: '削除する' }))) return;
              await deleteSavedRichMenu(current.id);
              // 削除後はこのタブをサンプル表示（未作成）に戻す。「＋」で足したメニューは一覧から消えるので「通常」を開く
              const rows = await getSavedRichMenus();
              setSaved(rows);
              openRole(isCustomRole(role) ? 'normal' : role, rows);
            }}
            className="mt-2 text-slate-400 hover:text-red-600"
          >
            保存した定義を削除
          </button>
        )}
      </div>
    </div>
  );
};
