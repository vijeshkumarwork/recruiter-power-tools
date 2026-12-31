import type { ModuleViewProps } from './types';

export function VaultMatchModule(_props: ModuleViewProps) {
  return (
    <div className="flex min-h-[calc(100vh-110px)] w-full flex-col overflow-hidden rounded-[14px] border border-slate-200/80 bg-[#fcfcfd] text-slate-800">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200/80 bg-white px-6 py-4">
        <div className="min-w-0">
          <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[#131b2e]">
            Vault Match
          </h1>
          <p className="mt-0.5 text-[12.5px] text-slate-500">
            Multiple JDs to Ready Resumes
          </p>
        </div>
      </header>

      <main className="dot-grid flex flex-1 items-center justify-center p-8">
        <div className="max-w-md text-center">
          <p className="text-[15px] font-semibold text-[#131b2e]">
            Blank workflow canvas
          </p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500">
            Cleared and ready to rebuild as a clean, simple flow.
          </p>
        </div>
      </main>
    </div>
  );
}
