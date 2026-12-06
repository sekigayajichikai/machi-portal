/**
 * カード画像に使う PDF のページを選ぶ（2026-12-06）。
 * 会報の裏面など、1ページ目以外に載っている記事をカードに出すため。ページが1枚だけのときは何も出さない
 */
import React from 'react';
import { btnClass } from '@/components/ui/kit';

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
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <span className="text-sm text-slate-600">ページ</span>
      {Array.from({ length: count }, (_, i) => i + 1).map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => p !== value && onChange(p)}
          disabled={disabled}
          aria-pressed={p === value}
          className={btnClass('secondary', `w-11 !px-0 disabled:opacity-40 ${p === value ? '!bg-primary-50 !border-primary-600 !text-primary-800' : ''}`)}
        >
          {p}
        </button>
      ))}
    </div>
  );
};
