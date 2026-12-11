import type { ReactNode } from 'react';
import { FEATURE_ITEMS, type FeatureKey } from '../data/content';

interface ModulePlaceholderProps {
  featureKey: FeatureKey;
  icon: ReactNode;
  accentTone: string;
}

export function ModulePlaceholder({
  featureKey,
  icon,
  accentTone,
}: ModulePlaceholderProps) {
  const details = FEATURE_ITEMS.find((item) => item.key === featureKey);
  if (!details) return null;

  return (
    <div className="h-full min-h-[calc(100vh-112px)] flex items-center justify-center px-4">
      <div className="text-center max-w-sm">
        <span
          className={`mx-auto w-11 h-11 rounded-[12px] flex items-center justify-center ${accentTone}`}
        >
          {icon}
        </span>
        <h2 className="mt-4 text-[22px] font-bold tracking-[-0.02em] text-[#131b2e]">
          {details.title}
        </h2>
        <p className="mt-1.5 text-[14px] text-slate-400">
          Empty workspace — ready to build.
        </p>
      </div>
    </div>
  );
}
