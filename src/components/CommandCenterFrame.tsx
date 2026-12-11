import { useState } from 'react';
import { Maximize2, Workflow } from 'lucide-react';
import { COMMAND_CENTER_IMAGE } from '../data/content';

interface CommandCenterFrameProps {
  onExpand: () => void;
}

export function CommandCenterFrame({ onExpand }: CommandCenterFrameProps) {
  const [imageError, setImageError] = useState(false);

  return (
    <figure className="w-full rounded-[20px] bg-[#eaf1fc]/65 border border-[#dce7f8] p-3.5 sm:p-4.5 xl:p-5">
      <div className="flex items-center justify-between gap-3 px-1 pb-2.5">
        <figcaption className="text-[12.5px] font-medium text-slate-500">
          Inside your recruiting command center
        </figcaption>
        <button
          type="button"
          onClick={onExpand}
          className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-500 hover:text-[#2859c5] transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40 rounded px-1 py-0.5"
        >
          <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Expand</span>
        </button>
      </div>

      <button
        type="button"
        onClick={onExpand}
        aria-label="Open full-size AI Recruiting Command Center view"
        className="group block w-full rounded-[13px] overflow-hidden bg-white shadow-[0_20px_50px_-20px_rgba(19,27,46,0.18),0_4px_14px_-4px_rgba(19,27,46,0.06)] aspect-[1344/586] cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/50"
      >
        {imageError ? (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#f6f9ff] to-[#e9f1fd] p-8 text-center">
            <Workflow className="w-10 h-10 text-[#2859c5] mb-3" aria-hidden="true" />
            <p className="text-[16px] font-semibold text-[#131b2e]">
              AI Recruiting Command Center
            </p>
            <p className="mt-1 text-[13px] text-slate-500 max-w-sm">
              Preview image could not be loaded from{' '}
              <span className="font-mono text-slate-700">public/assets/aistudio/</span>.
            </p>
          </div>
        ) : (
          <img
            src={COMMAND_CENTER_IMAGE}
            alt="AI Recruiting Command Center showing Job Brief, Database and Application Search, 98.4% AI Match and Scoring, and Candidate Outreach via WhatsApp and Outlook"
            referrerPolicy="no-referrer"
            onError={() => setImageError(true)}
            className="w-full h-full object-cover object-top bg-white block select-none transition-transform duration-300 ease-out group-hover:scale-[1.008]"
          />
        )}
      </button>
    </figure>
  );
}
