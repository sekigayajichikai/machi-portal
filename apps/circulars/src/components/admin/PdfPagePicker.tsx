/**
 * カード画像に使う PDF のページを選ぶ（2026-12-06）。
 * 会報の裏面など、1ページ目以外に載っている記事をカードに出すため。ページが1枚だけのときは何も出さない
 */
import React from 'react';

interface PdfPagePickerProps {
  /** PDF のページ数（まだ分からなければ undefined） */
  count: number | undefined;
  /** 選んでいるページ（1 始まり） */
  value: number;
  onChange: (page: number) => void;
  disabled?: boolean;
}

export const PdfPagePicker: React.FC<PdfPagePickerProps> = ({ count, value, onChange, disabled }) => {
  if (!count || count < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
      <span className="text-xs text-slate-600">ページ</span>
      {Array.from({ length: count }, (_, i) => i + 1).map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => p !== value && onChange(p)}
          disabled={disabled}
          aria-pressed={p === value}
          className={`min-w-8 px-2 py-0.5 text-xs rounded-full border disabled:opacity-40 ${
            p === value ? 'bg-slate-700 text-white border-slate-700' : 'bg-white text-slate-600 border-slate-300 hover:border-slate-400'
          }`}
        >
          {p}
        </button>
      ))}
    </div>
  );
};
