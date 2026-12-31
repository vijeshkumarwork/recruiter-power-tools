import { Code2, FileCheck2, FolderOpen, Layers, Mail, MessageSquare, Smartphone, Wand2, Workflow } from 'lucide-react';
import type { ReactNode } from 'react';
import { FEATURE_ITEMS, type FeatureKey } from '../data/content';

interface FeatureStripProps {
  onSelectFeature: (key: FeatureKey) => void;
}

function XRayScopeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-[17px] h-[17px]"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <circle cx="11" cy="11" r="3" />
      <line x1="11" y1="2.5" x2="11" y2="5" />
      <line x1="11" y1="17" x2="11" y2="19.5" />
      <line x1="2.5" y1="11" x2="5" y2="11" />
      <line x1="17" y1="11" x2="19.5" y2="11" />
      <line x1="16.2" y1="16.2" x2="21" y2="21" />
    </svg>
  );
}

const FEATURE_ICON_META: Record<FeatureKey, { icon: ReactNode; tone: string }> = {
  'simplified-jd': {
    icon: <Wand2 className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-violet-50 text-violet-600',
  },
  'boolean-assist': {
    icon: <Code2 className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-sky-50 text-sky-600',
  },
  'xray-search': {
    icon: <XRayScopeIcon />,
    tone: 'bg-teal-50 text-teal-600',
  },
  'jd-to-cv-matcher': {
    icon: <FileCheck2 className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-emerald-50 text-emerald-600',
  },
  'whatsapp-outreach': {
    icon: <MessageSquare className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-green-50 text-green-700',
  },
  'mobile-contacts-sync': {
    icon: <Smartphone className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-indigo-50 text-indigo-600',
  },
  'email-outreach': {
    icon: <Mail className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-sky-50 text-[#2859c5]',
  },
  storage: {
    icon: <FolderOpen className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-amber-50 text-amber-600',
  },
  'talentflow-ats': {
    icon: <Workflow className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-cyan-50 text-cyan-700',
  },
  'vault-match': {
    icon: <Layers className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-indigo-50 text-indigo-700',
  },
};

export function FeatureStrip({ onSelectFeature }: FeatureStripProps) {
  return (
    <section
      aria-label="Powertools and add-ons"
      className="w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-10 xl:px-12 pb-6 lg:pb-8"
    >
      <div className="flex items-center gap-3 mb-2.5 px-0.5">
        <h2 className="text-[12.5px] font-semibold text-slate-500 whitespace-nowrap shrink-0">
          Powertools &amp; add-ons
        </h2>
        <div className="h-px flex-1 bg-slate-200/80" aria-hidden="true" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        {FEATURE_ITEMS.map((item) => {
          const { icon, tone } = FEATURE_ICON_META[item.key];
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectFeature(item.key)}
              className="group text-left rounded-[12px] bg-white/95 hover:bg-white border border-slate-200/85 hover:border-[#2859c5]/35 shadow-[0_6px_20px_-14px_rgba(19,27,46,0.1)] hover:shadow-[0_10px_26px_-14px_rgba(40,89,197,0.2)] px-3.5 py-3 flex items-start gap-2.5 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40"
            >
              <span
                className={`w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0 mt-0.5 ${tone}`}
              >
                {icon}
              </span>
              <span className="min-w-0">
                <span className="block text-[12.5px] font-semibold text-[#131b2e] group-hover:text-[#2859c5] transition-colors leading-snug">
                  {item.title}
                </span>
                <span className="block text-[11.5px] text-slate-500 leading-snug mt-0.5">
                  {item.subtitle}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
