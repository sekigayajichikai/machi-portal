/**
 * 画面の共通部品（UI ルール集 2〜6 に沿った見た目。2026-12-06）
 *
 * ルール集: D:\ドキュメント\Dev\Claude\UI_Audit\ルール作り\ルール集.md
 * - ボタンは 4 種類（主・副・文字だけ・危険）。角 6px、16px 太字、高さ 44px 以上（4-1）
 * - 札は状態だけ。まん丸・14px 太字・5 色（4-5）
 * - パネルは 1px の枠線・角 8px・影なし・内側は携帯 16px／PC 24px（3-5）
 * - 入力欄はラベルを上に、高さ 44px・16px・濃いめの灰色の枠・角 6px（4-7）
 * - 結果の知らせは押したボタンの横に出し、勝手に消さない（5-5）
 * - 読み込み中の印は 1 秒たっても終わらないときだけ（6-5）
 *
 * <a> や <label> にボタンの見た目を付けるときは btnClass を使う。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';

// ---- ボタン ----
export type ButtonVariant = 'primary' | 'secondary' | 'text' | 'danger';
const BTN_BASE = 'inline-flex items-center justify-center gap-2 min-h-11 rounded-md text-base font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';
const BTN: Record<ButtonVariant, string> = {
  /** 主: 青の塗り。1 画面に 1 つ */
  primary: 'px-4 bg-primary-600 text-white hover:bg-primary-700',
  /** 副: 白地・灰色の枠線・濃い文字 */
  secondary: 'px-4 bg-white text-slate-800 border border-slate-400 hover:bg-slate-50',
  /** 文字だけ: 枠も塗りもない・青い文字 */
  text: 'px-2 text-primary-700 hover:underline',
  /** 危険: 赤の塗り。削除の確認の中だけ */
  danger: 'px-4 bg-red-600 text-white hover:bg-red-700',
};
export const btnClass = (variant: ButtonVariant = 'secondary', extra = '') => `${BTN_BASE} ${BTN[variant]} ${extra}`.trim();

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /** 処理中。ボタンの中で回る印を出し、二度押しを受け付けない（5-6）。薄くはしない */
  busy?: boolean;
  /** 処理中に出す言葉（例「保存中…」）。無ければ元の言葉のまま */
  busyLabel?: string;
  /** 文字の前に添えるアイコン（16px） */
  icon?: React.ReactNode;
}

export const Button: React.FC<ButtonProps> = ({ variant = 'secondary', busy, busyLabel, icon, className = '', children, onClick, type = 'button', ...rest }) => (
  <button
    type={type}
    {...rest}
    aria-busy={busy || undefined}
    onClick={busy ? undefined : onClick}
    className={`${btnClass(variant, className)} ${rest.disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
  >
    {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : icon}
    {busy && busyLabel ? busyLabel : children}
  </button>
);

// ---- 札 ----
export type BadgeTone = 'grey' | 'blue' | 'green' | 'yellow' | 'red';
const BADGE: Record<BadgeTone, string> = {
  grey: 'bg-slate-200 text-slate-700',
  blue: 'bg-primary-100 text-primary-800',
  green: 'bg-green-100 text-green-800',
  yellow: 'bg-amber-100 text-amber-900',
  red: 'bg-red-100 text-red-800',
};
/** 札: 灰=ふつう、青=新しい・お知らせ、緑=済み、黄=注意、赤=期限切れ・失敗。必ず文字で状態を書く */
export const Badge: React.FC<{ tone?: BadgeTone; children: React.ReactNode; className?: string }> = ({ tone = 'grey', children, className = '' }) => (
  <span className={`inline-flex items-center gap-1 rounded-full px-2 text-sm font-bold leading-6 whitespace-nowrap ${BADGE[tone]} ${className}`}>{children}</span>
);

// ---- パネル ----
export const panelClass = 'bg-white rounded-lg border border-slate-200 p-4 md:p-6';
/** まとまりの題（20px 太字）。右に操作を置ける */
export const Panel: React.FC<{ title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }> = ({ title, actions, children, className = '', id }) => (
  <section id={id} className={`${panelClass} ${className}`}>
    {(title || actions) && (
      <div className="mb-4 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        {title && <h2 className="text-xl font-bold leading-snug text-slate-800">{title}</h2>}
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    )}
    {children}
  </section>
);
/** パネルの中のひとかたまり（枠線なしの背景色の区画。3-3） */
export const areaClass = 'rounded-md bg-slate-100 p-4';

/** 画面の題（24px 太字。パネルに入れない。3-5） */
export const PageTitle: React.FC<{ children: React.ReactNode; actions?: React.ReactNode; sub?: React.ReactNode }> = ({ children, actions, sub }) => (
  <div className="mb-6 flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
    <div>
      <h1 className="text-2xl font-bold leading-snug text-slate-900">{children}</h1>
      {sub && <p className="mt-1 text-sm text-slate-600">{sub}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

// ---- 入力欄 ----
export const inputClass =
  'w-full min-w-0 min-h-11 rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';
export const selectClass = inputClass;
export const textareaClass =
  'w-full min-w-0 rounded-md border border-slate-500 bg-white px-3 py-2 text-base leading-relaxed text-slate-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';
export const labelClass = 'block text-sm font-bold text-slate-700';

/** ラベルは欄の上（14px 太字）、補足はラベルと欄の間、誤りは欄の下（4-7・5-7） */
export const Field: React.FC<{ label: React.ReactNode; hint?: React.ReactNode; error?: string | null; optional?: boolean; htmlFor?: string; children: React.ReactNode; className?: string }> = ({
  label,
  hint,
  error,
  optional,
  htmlFor,
  children,
  className = '',
}) => (
  <div className={className}>
    <label htmlFor={htmlFor} className={`${labelClass} flex items-center gap-2`}>
      {label}
      {optional && <Badge tone="grey">任意</Badge>}
    </label>
    {hint && <p className="mt-1 text-sm text-slate-600">{hint}</p>}
    <div className="mt-1">{children}</div>
    {error && (
      <p role="alert" className="mt-1 text-sm font-bold text-red-700">
        ✕ {error}
      </p>
    )}
  </div>
);

// ---- 知らせ ----
/** 押したボタンの横に出す知らせ（5-5）。「✓」で始まれば緑、それ以外は赤。勝手に消さない */
export const Said: React.FC<{ text?: string | null }> = ({ text }) =>
  text ? (
    <span role="status" className={`text-sm ${text.startsWith('✓') ? 'text-green-700' : 'font-bold text-red-700'}`}>
      {text}
    </span>
  ) : null;

/** ボタンごとの知らせを持つ。said('save', '✓ 保存しました') → <Said text={saidOf('save')} /> */
export function useSaid() {
  const [map, setMap] = useState<Record<string, string>>({});
  const said = (key: string, text: string | null) =>
    setMap((m) => {
      const n = { ...m };
      if (text) n[key] = text;
      else delete n[key];
      return n;
    });
  return { said, saidOf: (key: string) => map[key] ?? null };
}

/** 画面の上の知らせ（注意・エラー）。画面が切り替わったあとの結果や、状態の注意に使う */
export const Notice: React.FC<{ tone?: 'info' | 'warn' | 'error' | 'ok'; children: React.ReactNode; className?: string }> = ({ tone = 'info', children, className = '' }) => {
  const cls = {
    info: 'bg-primary-50 text-primary-900',
    warn: 'bg-amber-50 text-amber-900',
    error: 'bg-red-50 text-red-800',
    ok: 'bg-green-50 text-green-800',
  }[tone];
  return <div className={`rounded-md px-4 py-2 text-sm ${cls} ${className}`}>{children}</div>;
};

/** 1 秒たっても終わらないときだけ、その場所に回る印を出す（6-5） */
export const DelayedSpinner: React.FC<{ label?: string }> = ({ label = '読み込み中…' }) => {
  const [show, setShow] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    t.current = setTimeout(() => setShow(true), 1000);
    return () => clearTimeout(t.current);
  }, []);
  if (!show) return null;
  return (
    <p className="flex items-center gap-2 text-sm text-slate-600" role="status">
      <Loader2 size={16} className="animate-spin" aria-hidden /> {label}
    </p>
  );
};
