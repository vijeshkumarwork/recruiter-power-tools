import type { ModuleViewProps } from './types';

export function HomeModule({ username }: ModuleViewProps) {
  return (
    <div className="h-full min-h-[calc(100vh-112px)] flex items-center justify-center px-4">
      <div className="text-center max-w-md">
        <h2 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.028em] text-[#131b2e]">
          Hello,{' '}
          <span className="text-[#2859c5]">{username}</span>
        </h2>
        <p className="mt-2 text-[14.5px] text-slate-400">
          Select a feature from the left sidebar to begin.
        </p>
      </div>
    </div>
  );
}
