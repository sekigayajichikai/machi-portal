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
  type SavedRichMenu,
  type LineRichMenu,
} from '@cc-saas/shared';
import { LayoutGrid, Loader2, Save, Upload, Trash2, Star, UserCheck, Users, RefreshCw, Image as ImageIcon } from 'lucide-react';
import { showError, showToast, appConfirm } from '@/components/ui/feedback';
import {
  type RichMenuDef,
  type Tile,
  type MenuRole,
  MENU_ROLES,
  upgradeTabs,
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
  ensureRichMenuFonts,
  buildRichMenuObject,
  canvasToUploadBlob,
  blobToBase64,
  RM_W,
  RM_H,
} from './richMenuImage';
import { ICON_PREFIX, LINE_ICONS } from './richMenuIcons';

const COLOR_PRESETS: Array<{ key: string; label: string; colors: RichMenuDef['colors'] }> = [
  { key: 'teal', label: '青緑（いまのメニュー）', colors: DEFAULT_COLORS },
  { key: 'promo', label: '深い青緑（登録促進）', colors: PROMO_COLORS },
  { key: 'bosai', label: '橙（防災訓練）', colors: BOSAI_COLORS },
];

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
  if (r && MENU_ROLES.includes(r)) return r;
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
  const canvasRef = useRef<HTMLCanvasElement>(null);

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
  useEffect(() => {
    const c = canvasRef.current;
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
  }, [preview, customImage, savedImageUrl, savedLoaded]);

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

  /** タブ（役割）を開く: 保存行があればそれ、無ければサンプル */
  const openRole = (r: MenuRole, rows: SavedRichMenu[] = saved) => {
    const row = rows.find((m) => roleOf(m) === r) ?? null;
    // 組のタブの数が変わっていたら（未登録の人向けが2 → 3タブ）、保存済みのタブをいまの形にそろえる。
    // そろえた分は「未保存の変更」として出るので、保存して LINE に反映し直すと3タブになる
    const savedDef = row ? (row.definition as RichMenuDef) : null;
    const d: RichMenuDef = savedDef ? { ...savedDef, role: r, tabs: upgradeTabs(r, savedDef.tabs ?? null) } : SAMPLE_DEFS[r];
    const tabsUpgraded = !!savedDef && d.tabs !== (savedDef.tabs ?? null);
    setRole(r);
    setCurrent(row);
    setDef(d);
    setBaseline(JSON.stringify(savedDef ? { ...savedDef, role: r } : d));
    setCustomImage(null);
    // 手でアップロードした画像だけ Storage のものを表示・使用する（自動生成は作り直す）。
    // タブをそろえ直したときは帯が変わるので、保存した画像は使わない
    setUseSavedImage(isUploadedImage(row) && !tabsUpgraded);
  };
  const dirty = JSON.stringify(def) !== baseline || !!customImage;
  const switchRole = async (r: MenuRole) => {
    if (r === role) return;
    if (dirty && !(await appConfirm({ title: '保存していない変更があります', message: `「${ROLES.find((x) => x.key === role)?.label}」の変更を捨てて移動しますか？`, confirmLabel: '移動する' }))) return;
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
    if (defaultId && row.line_rich_menu_id === defaultId) return { label: '★ 既定', cls: 'bg-amber-100 text-amber-800' };
    return { label: 'LINE登録済み', cls: 'bg-emerald-50 text-emerald-700' };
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

  /** DB に保存（画像も Storage に置く） */
  const save = async (): Promise<SavedRichMenu> => {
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
      await loadSaved();
      showToast('保存しました');
      return row;
    } finally {
      setBusy(null);
    }
  };

  /** LINE に登録（作成 → 画像 → エイリアス）。既に登録済みなら古いものを消して作り直す */
  const registerToLine = async (): Promise<SavedRichMenu> => {
    setBusy('register');
    try {
      const row = await save();
      const created = await richMenuApi<{ richMenuId: string }>('create', { menu: buildRichMenuObject(def) });
      const richMenuId = created.line.richMenuId;
      const blob = await imageBlob();
      await richMenuApi('upload_image', { richMenuId, contentType: blob.type, base64: await blobToBase64(blob) });
      // タブ付きなら自分のエイリアス、そうでなければ役割の決まったエイリアス（登録促進＝menu-touroku）をこの richMenuId に向ける
      const alias = def.tabs ? def.tabs.aliases[def.tabs.position] : (ROLE_ALIASES[role] ?? null);
      if (alias) await richMenuApi('alias_set', { aliasId: alias, richMenuId });
      // 前に登録したものが既定だったら既定も付け替え、古いメニューは削除
      const old = row.line_rich_menu_id;
      if (old && old !== richMenuId) {
        if (defaultId === old) await richMenuApi('set_default', { richMenuId });
        await richMenuApi('delete', { richMenuId: old }).catch(() => undefined);
      }
      // 登録した内容の署名を残し、以後「LINE は古いまま」かどうかを画面で見分ける
      const registeredDef: RichMenuDef = { ...def, role, registeredSig: menuSignature(def) };
      const updated = await saveRichMenu({ id: row.id, name: def.name, definition: registeredDef, image_url: row.image_url, line_rich_menu_id: richMenuId, alias_id: alias });
      setCurrent(updated);
      setDef(registeredDef);
      setBaseline(JSON.stringify(registeredDef));
      await Promise.all([loadSaved(), loadLine()]);
      showToast('LINE に登録しました。「自分だけに反映」で実機を確認してください');
      return updated;
    } catch (e: any) {
      showError(e?.message ?? 'LINE への登録に失敗しました');
      throw e;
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

  return (
    <div className="space-y-4">
      <div className="bg-white p-6 rounded-2xl shadow border border-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
              <LayoutGrid size={20} className="text-teal-600" />
              リッチメニュー
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              公式LINEの下に出るメニューを「誰に出るか」の段ごとに作ります。上の段は利用登録済みの人、下の段はまだ登録していない人に出ます。右の①「保存して LINE に反映」→ ②「自分だけに反映」で確かめる → ③ 出す相手を決める、の順に進めます。
            </p>
          </div>
        </div>

        {/* 役割タブを「誰に出るか」で2段に分ける（上: 利用登録済み / 下: 未登録）。役割ごとに保存メニューは1つ。バッジで状態が分かる */}
        <div className="mt-4 space-y-2">
          {ROLE_GROUPS.map((g) => {
            const activeGroup = ROLES.find((r) => r.key === role)?.group === g.key;
            return (
              <div key={g.key} className={`rounded-lg border px-3 py-2 ${activeGroup ? 'border-teal-300 bg-teal-50/40' : 'border-slate-200'}`}>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span className={`text-sm font-bold ${activeGroup ? 'text-teal-800' : 'text-slate-700'}`}>
                    <Users size={14} className="inline -mt-0.5 mr-1" />
                    {g.label}
                  </span>
                  <span className="text-[11px] text-slate-500">{g.note}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {ROLES.filter((r) => r.group === g.key).map((r) => {
                    const badge = roleBadge(r.key);
                    const active = role === r.key;
                    return (
                      <button
                        key={r.key}
                        onClick={() => switchRole(r.key)}
                        title={r.hint}
                        className={`flex items-center gap-2 px-3 py-2 text-sm font-bold rounded-lg border transition ${active ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'}`}
                      >
                        {r.label}
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${active ? 'bg-white/90 text-teal-800' : badge.cls}`}>{badge.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-xs text-slate-500 mt-2">
          {ROLES.find((r) => r.key === role)?.hint}。{current ? '保存済みの内容を編集しています。' : 'まだ保存していません（サンプルが入っています）。'}
          {dirty && <span className="text-amber-700 font-bold ml-1">未保存の変更があります</span>}
        </p>

        <div className="grid gap-6 lg:grid-cols-2 mt-5">
          {/* エディタ */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-slate-500">
                メニュー名（管理用）
                <input value={def.name} onChange={(e) => update({ name: e.target.value })} className="mt-0.5 w-full text-sm border border-slate-300 rounded-lg px-2 py-1.5" />
              </label>
              <label className="text-xs text-slate-500">
                下のバーの文言（14文字まで）
                <input value={def.chatBarText} maxLength={14} onChange={(e) => update({ chatBarText: e.target.value })} className="mt-0.5 w-full text-sm border border-slate-300 rounded-lg px-2 py-1.5" />
              </label>
              <label className="text-xs text-slate-500">
                レイアウト
                <select value={def.template} onChange={(e) => setDef(defForTemplate(e.target.value as RichMenuDef['template'], def))} className="mt-0.5 w-full text-sm border border-slate-300 rounded-lg px-2 py-1.5">
                  {TEMPLATES.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-slate-500">
                配色
                <select
                  value={COLOR_PRESETS.find((p) => p.colors === def.colors)?.key ?? 'custom'}
                  onChange={(e) => {
                    const p = COLOR_PRESETS.find((x) => x.key === e.target.value);
                    if (p) {
                      update({ colors: p.colors });
                      setUseSavedImage(false);
                    }
                  }}
                  className="mt-0.5 w-full text-sm border border-slate-300 rounded-lg px-2 py-1.5"
                >
                  {COLOR_PRESETS.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label}
                    </option>
                  ))}
                  <option value="custom">（保存した配色）</option>
                </select>
              </label>
            </div>

            {/* タブ */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs space-y-2">
              <label className="flex items-center gap-2 font-bold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!def.tabs}
                  onChange={(e) => updateTabs(e.target.checked ? defaultTabsFor(role) : null)}
                />
                上にタブを付ける（2つか3つのメニューを切り替える）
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
                    タブ切替は、同じ組のメニュー（2つか3つ）をそれぞれ LINE に反映し、どれにも同じ文言・同じ識別名を入れると動きます。押した人にだけ切り替わります。
                  </p>
                </div>
              )}
            </div>

            {/* タイル */}
            <div className="space-y-2">
              {def.tiles.map((t, i) => (
                <div key={i} className="rounded-lg border border-slate-200 px-3 py-2 text-xs grid grid-cols-[8rem_1fr] gap-2 items-start">
                  {/* アイコン: 線画（richMenuIcons.ts）から選ぶ。「絵文字」を選ぶと文字で入れられる */}
                  <div className="space-y-1">
                    <select
                      value={t.icon.startsWith(ICON_PREFIX) ? t.icon : ''}
                      onChange={(e) => updateTile(i, { icon: e.target.value || '📌' })}
                      className="w-full border border-slate-300 rounded px-1 py-1"
                      title="アイコン"
                    >
                      <option value="">絵文字を入れる</option>
                      {LINE_ICONS.map((ic) => (
                        <option key={ic.key} value={ICON_PREFIX + ic.key}>
                          {ic.label}
                        </option>
                      ))}
                    </select>
                    {!t.icon.startsWith(ICON_PREFIX) && (
                      <input value={t.icon} onChange={(e) => updateTile(i, { icon: e.target.value })} className="w-full text-center text-lg border border-slate-300 rounded px-1 py-1" title="絵文字" />
                    )}
                  </div>
                  <div className="space-y-1">
                    <input value={t.label} onChange={(e) => updateTile(i, { label: e.target.value })} placeholder={`タイル${i + 1}の文言（改行で2行）`} className="w-full border border-slate-300 rounded px-2 py-1" />
                    {(def.template === 'promo' || def.template === 'promo_tall') && i === 0 && (
                      <>
                        <input value={t.sub ?? ''} onChange={(e) => updateTile(i, { sub: e.target.value })} placeholder="説明（改行可）" className="w-full border border-slate-300 rounded px-2 py-1" />
                        <input value={t.button ?? ''} onChange={(e) => updateTile(i, { button: e.target.value })} placeholder="ボタン風の文言" className="w-full border border-slate-300 rounded px-2 py-1" />
                      </>
                    )}
                    <div className="flex gap-1.5">
                      <select
                        value={t.action.type}
                        onChange={(e) => {
                          const ty = e.target.value as Tile['action']['type'];
                          updateTile(i, { action: ty === 'uri' ? { type: 'uri', uri: '' } : ty === 'message' ? { type: 'message', text: '' } : { type: 'none' } });
                        }}
                        className="border border-slate-300 rounded px-1.5 py-1 shrink-0"
                      >
                        <option value="uri">URLを開く</option>
                        <option value="message">メッセージを送る</option>
                        <option value="none">押せない</option>
                      </select>
                      {t.action.type === 'uri' && (
                        <input value={t.action.uri} onChange={(e) => updateTile(i, { action: { type: 'uri', uri: e.target.value } })} placeholder="https://…" className="flex-1 border border-slate-300 rounded px-2 py-1 font-mono" />
                      )}
                      {t.action.type === 'message' && (
                        <input value={t.action.text} onChange={(e) => updateTile(i, { action: { type: 'message', text: e.target.value } })} placeholder="押したときにトークに送られる文" className="flex-1 border border-slate-300 rounded px-2 py-1" />
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* プレビューと操作 */}
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-500">
                  画像（2500×1686）
                  <span className="ml-1 font-normal text-slate-400">
                    {customImage ? '手持ちの画像' : savedImageUrl ? '保存した画像（Storage）' : '定義から自動生成'}
                  </span>
                </label>
                <label className="flex items-center gap-1 text-xs text-slate-600 cursor-pointer">
                  <ImageIcon size={14} />
                  手持ちの画像を使う
                  <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => setCustomImage(e.target.files?.[0] ?? null)} />
                </label>
              </div>
              <div className="relative">
                <canvas ref={canvasRef} className="w-full rounded-lg border border-slate-200" />
                {!savedLoaded && (
                  <div className="absolute inset-0 flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-400">
                    <Loader2 size={16} className="animate-spin" /> 保存したメニューを読み込んでいます…
                  </div>
                )}
              </div>
              {customImage ? (
                <p className="text-[11px] text-slate-500 mt-1">
                  {customImage.name}（{Math.round(customImage.size / 1024)}KB）を使います。「保存」で Storage に置かれ、以後はその画像が表示されます。{' '}
                  <button onClick={() => setCustomImage(null)} className="text-blue-600 hover:underline">
                    取り消す
                  </button>
                </p>
              ) : savedImageUrl ? (
                <p className="text-[11px] text-slate-500 mt-1">
                  保存した画像を表示しています。タイルや色を直した内容を画像に反映するには{' '}
                  <button onClick={() => setUseSavedImage(false)} className="text-blue-600 hover:underline">
                    自動生成に切り替える
                  </button>
                  （次の「保存」で画像も置き換わります）。
                </p>
              ) : isUploadedImage(current) ? (
                <p className="text-[11px] text-slate-500 mt-1">
                  定義から自動生成した画像を表示しています。{' '}
                  <button onClick={() => setUseSavedImage(true)} className="text-blue-600 hover:underline">
                    保存した画像に戻す
                  </button>
                </p>
              ) : null}
              <div className="mt-2 bg-[#c9a7e6] text-center text-xs py-1.5 rounded text-slate-700">{def.chatBarText || 'メニュー'} ▾</div>
            </div>

            {/* ① 保存して LINE に反映。LINE のメニューは書き換えられないので、反映のたびに作り直す */}
            <div className={`rounded-lg border px-3 py-3 space-y-2 ${!lineId || lineOutdated ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50/50'}`}>
              <p className="text-xs font-bold text-slate-700">① 保存して LINE に反映する</p>
              <p className={`text-xs font-bold ${!lineId || lineOutdated ? 'text-amber-800' : 'text-emerald-700'}`}>
                {!lineId
                  ? '⚠ まだ LINE に登録していません'
                  : lineOutdated
                    ? '⚠ LINE のメニューは古い内容のままです。下のボタンで反映してください'
                    : '✓ LINE のメニューはこの内容と同じです'}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button onClick={() => registerToLine().catch(() => undefined)} disabled={!!busy} className="flex items-center gap-1.5 px-4 py-2.5 text-sm font-bold text-white bg-teal-600 rounded-lg hover:bg-teal-700 disabled:opacity-50">
                  {busy === 'register' ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} 保存して LINE に反映
                </button>
                <button onClick={() => save().catch((e) => showError(e.message))} disabled={!!busy} className="flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 underline disabled:opacity-50" title="この画面にだけ保存します。LINE のメニューは変わりません">
                  {busy === 'save' ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} 下書きとして保存（LINE は変わらない）
                </button>
              </div>
              {lineId && <p className="text-[11px] text-slate-500">反映すると LINE 上のメニューは作り直され、個別に紐づけていた人の紐づけは外れます（③でもう一度紐づけてください）。</p>}
              {roleAlias && (
                <p className={`text-[11px] ${roleAliasOk ? 'text-emerald-700' : 'text-amber-700'}`}>
                  エイリアス <code className="font-mono">{roleAlias}</code>：
                  {roleAliasOk ? 'このメニューを指しています（GAS はこの名前で紐づけます）' : '未設定です。「保存して LINE に反映」すると付きます'}
                </p>
              )}
              {lineId && <p className="text-[11px] text-slate-400 font-mono">richMenuId: {lineId}{current?.alias_id ? ` ／ alias: ${current.alias_id}` : ''}</p>}
            </div>

            {/* ② 見え方を確かめる */}
            <div className="rounded-lg border border-slate-200 px-3 py-3 space-y-2">
              <p className="text-xs font-bold text-slate-700">② 見え方を確かめる</p>
              {lineOutdated && <p className="text-[11px] text-amber-700">いま反映すると、LINE にある古い内容が出ます。先に①で反映してください。</p>}
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => withLine('test', async () => { await richMenuApi('link_test', { richMenuId: lineId }); showToast('自分のLINEに反映しました。トーク画面を開き直して確認してください'); })}
                disabled={!!busy || !lineId}
                className="flex items-center gap-1 px-3 py-2 text-xs font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                title="自分にだけ紐づけます"
              >
                {busy === 'test' ? <Loader2 size={14} className="animate-spin" /> : <UserCheck size={14} />} 自分だけに反映
              </button>
              <button
                onClick={() => withLine('untest', async () => { await richMenuApi('unlink_test'); showToast('自分の紐づけを解除しました（既定に戻ります）'); })}
                disabled={!!busy}
                className="px-3 py-2 text-xs text-slate-600 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-50"
              >
                自分の反映を解除
              </button>
              <button
                onClick={() => withLine('admins', async () => { const r = await richMenuApi('link_admins', { richMenuId: lineId }); showToast(`管理者 ${r.line?.linked ?? ''} 人に反映しました`); })}
                disabled={!!busy || !lineId}
                className="flex items-center gap-1 px-3 py-2 text-xs font-bold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50"
                title="管理者（DX委員など）にだけ紐づけます"
              >
                {busy === 'admins' ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />} 管理者だけに反映
              </button>
              <button
                onClick={() => withLine('unadmins', async () => { const r = await richMenuApi('unlink_admins'); showToast(`管理者 ${r.line?.linked ?? ''} 人の紐づけを解除しました（既定に戻ります）`); })}
                disabled={!!busy}
                className="px-3 py-2 text-xs text-slate-600 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-50"
              >
                管理者の反映を解除
              </button>
            </div>
            </div>

            {/* ③ 出す相手を決める */}
            <div className="rounded-lg border border-slate-200 px-3 py-3 space-y-2">
              <p className="text-xs font-bold text-slate-700">③ 出す相手を決める</p>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs space-y-2">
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
                  className="px-3 py-1.5 text-xs font-bold text-white bg-teal-600 rounded-lg hover:bg-teal-700 disabled:opacity-50"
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
                  className="px-3 py-1.5 text-xs text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50"
                >
                  紐づけを解除（既定に戻す）
                </button>
              </div>
            </div>
              {/* 「全員の既定にする」は登録済み向けの1枚目「通常」だけ。他の役割では押せないようにし、代わりに届き方を書く（2026-11-01） */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {role === 'normal' ? (
                  <button
                    onClick={async () => {
                      if (!lineId) return;
                      if (!(await appConfirm({ title: '友だち全員の既定メニューにしますか？', message: `「${def.name}」が、個別に紐づけていない全員に表示されます。`, confirmLabel: '全員の既定にする' }))) return;
                      await withLine('default', async () => { await richMenuApi('set_default', { richMenuId: lineId }); showToast('全員の既定メニューにしました'); });
                    }}
                    disabled={!!busy || !lineId}
                    className="flex items-center gap-1 px-3 py-2 text-xs font-bold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
                  >
                    {busy === 'default' ? <Loader2 size={14} className="animate-spin" /> : <Star size={14} />} 全員の既定にする
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-600">
                    {role === 'normal_2'
                      ? '2枚目は「全員の既定」にしません。1枚目「通常」を既定にすると、タブで切り替えて見られます。'
                      : role === 'bosai'
                        ? '班長・地区長にだけ出すメニューです。「全員の既定」にはせず、上の欄にIDを貼って個別に紐づけます。'
                        : 'まだ登録していない人にだけ出すメニューです。名簿GASが毎晩紐づけるので、「全員の既定」にはしません（登録済みの人にも出てしまいます）。'}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* LINE 側の一覧 */}
      <div className="bg-white p-5 rounded-2xl shadow border border-slate-200 text-xs">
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
              // 削除後はこのタブをサンプル表示（未作成）に戻す
              const rows = await getSavedRichMenus();
              setSaved(rows);
              openRole(role, rows);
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
