/**
 * 「マスタ」タブ: 会場と団体のマスタをまとめて管理する
 *
 * 以前はヘッダーの小さなボタン（主催団体／発行元）からモーダルで開いていたが、
 * 会場が加わったので専用タブに並べて置いた（2026-09-26）。
 * さらに主催団体と発行元は同じ「団体」なので1つにまとめた（2026-10-01）。
 * LINE のテストの相手（送る前・反映する前に試す相手）もここに置いた（2026-12-01。TestRecipients.tsx）。
 *
 * 3つを縦に並べると、下のものまでたどるのが大変なので、左の目次で切り替えて1つずつ出す（2026-12-01）。
 * 画面が狭いときは、目次が上に横並びになる。最後に見ていた項目は、このブラウザに覚える
 */

import React, { useState } from 'react';
import { Building2, MapPin, UserPlus } from 'lucide-react';
import { VenueManager } from './VenueManager';
import { OrganizerManager } from './OrganizerManager';
import { TestRecipientsPanel } from './TestRecipients';

type Section = 'venues' | 'organizers' | 'recipients';

/** 目次の項目（並び順のまま出す）。note は目次の名前の下に小さく出す一言 */
const SECTIONS: Array<{ key: Section; label: string; note: string; icon: React.ReactNode }> = [
  { key: 'venues', label: '会場', note: '予定の場所の名前', icon: <MapPin size={16} /> },
  { key: 'organizers', label: '団体', note: '主催団体・発行元', icon: <Building2 size={16} /> },
  { key: 'recipients', label: 'LINE のテストの相手', note: '送る前・反映する前に試す相手', icon: <UserPlus size={16} /> },
];
const STORAGE_KEY = 'masters-section';

export const MastersPanel: React.FC = () => {
  const [section, setSection] = useState<Section>(() => {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      return SECTIONS.some((s) => s.key === v) ? (v as Section) : 'venues';
    } catch {
      return 'venues';
    }
  });
  const change = (s: Section) => {
    setSection(s);
    try {
      localStorage.setItem(STORAGE_KEY, s);
    } catch {
      /* 保存できなくても画面は動く */
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white p-6 rounded-2xl shadow border border-slate-200">
        <h2 className="text-xl font-bold text-slate-800">マスタ</h2>
        <p className="text-sm text-slate-500 mt-1">
          一度登録して、ほかの画面で使い回すものの一覧です。左の目次で切り替えます。
          会場・団体は、ここに登録した名前に表記が揃います（予定の抽出のときAIに渡され、別名に入れた表記や誤字は、自動で正式名に置き換わります）。
        </p>
      </div>

      <div className="flex flex-col lg:flex-row gap-4 items-start">
        {/* 目次: 広い画面では左に縦並び（スクロールしても上に残る）、狭い画面では上に横並び */}
        <nav className="w-full lg:w-56 shrink-0 lg:sticky lg:top-4 bg-white p-2 rounded-2xl shadow border border-slate-200 flex lg:flex-col gap-1 overflow-x-auto" aria-label="マスタの目次">
          {SECTIONS.map((s) => {
            const active = section === s.key;
            return (
              <button
                key={s.key}
                onClick={() => change(s.key)}
                aria-current={active ? 'page' : undefined}
                className={`shrink-0 lg:w-full text-left px-3 py-2 rounded-lg border-l-4 transition ${active ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'border-transparent text-slate-600 hover:bg-slate-50'}`}
              >
                <span className="flex items-center gap-2 text-sm font-bold whitespace-nowrap">
                  {s.icon}
                  {s.label}
                </span>
                <span className="hidden lg:block text-[11px] text-slate-500 mt-0.5 pl-6">{s.note}</span>
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 flex-1 w-full">
          {section === 'venues' && <VenueManager />}
          {section === 'organizers' && <OrganizerManager />}
          {/* テストの相手（週次配信・回覧板のお知らせ・リッチメニューで、送る前・反映する前に試す相手。2026-12-01 に週次配信の中から移した） */}
          {section === 'recipients' && (
            <div className="bg-white p-6 rounded-2xl shadow border border-slate-200">
              <h3 className="text-lg font-bold text-slate-800 mb-2">LINE のテストの相手</h3>
              <TestRecipientsPanel />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
