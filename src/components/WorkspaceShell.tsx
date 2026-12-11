import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  Code2,
  FileBarChart2,
  LayoutGrid,
  LogOut,
  Menu,
  Table2,
  Wand2,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { FEATURE_ITEMS, type FeatureKey } from '../data/content';
import { BrandLogo } from './BrandLogo';
import { CommandCenterFrame } from './CommandCenterFrame';

export type WorkspaceSection = 'overview' | FeatureKey;

interface WorkspaceShellProps {
  username: string;
  onLogout: () => void;
  onExpandCommandCenter: () => void;
}

function XRayScopeIcon({ className = 'w-[17px] h-[17px]' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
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

const MODULE_ICONS: Record<FeatureKey, { icon: ReactNode; tone: string }> = {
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
  'raw-resume-to-skills': {
    icon: <FileBarChart2 className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-indigo-50 text-indigo-600',
  },
  'spreadsheet-reporting': {
    icon: <Table2 className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-emerald-50 text-emerald-600',
  },
  'auto-interview-reminder': {
    icon: <CalendarClock className="w-[17px] h-[17px] stroke-[1.8]" aria-hidden="true" />,
    tone: 'bg-amber-50 text-amber-600',
  },
};

export function WorkspaceShell({
  username,
  onLogout,
  onExpandCommandCenter,
}: WorkspaceShellProps) {
  const [activeSection, setActiveSection] = useState<WorkspaceSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileNavOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [mobileNavOpen]);

  const activeFeature =
    activeSection === 'overview'
      ? null
      : FEATURE_ITEMS.find((item) => item.key === activeSection) ?? null;

  const handleNavigate = (section: WorkspaceSection) => {
    setActiveSection(section);
    setMobileNavOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200/85">
      <div className="h-[64px] px-5 flex items-center justify-between border-b border-slate-200/80 shrink-0">
        <button
          type="button"
          onClick={() => handleNavigate('overview')}
          className="inline-flex items-center gap-2.5 text-left whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40 rounded-lg py-1"
        >
          <BrandLogo className="w-7 h-7 shrink-0" />
          <span className="text-[16px] font-bold tracking-[-0.02em] text-[#131b2e]">
            Recruiter Powertools
          </span>
        </button>

        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close sidebar"
          className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
        >
          <X className="w-4.5 h-4.5" />
        </button>
      </div>

      <nav aria-label="Workspace modules" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        <div>
          <button
            type="button"
            aria-current={activeSection === 'overview' ? 'page' : undefined}
            onClick={() => handleNavigate('overview')}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[9px] text-[13.5px] font-medium transition cursor-pointer whitespace-nowrap ${
              activeSection === 'overview'
                ? 'bg-[#edf3fe] text-[#2859c5] font-semibold'
                : 'text-slate-600 hover:bg-slate-50 hover:text-[#131b2e]'
            }`}
          >
            <LayoutGrid className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Overview</span>
          </button>
        </div>

        <div>
          <p className="px-3 mb-1.5 text-[12px] font-medium text-slate-400">
            Modules
          </p>
          <div className="space-y-0.5">
            {FEATURE_ITEMS.map((item) => {
              const isActive = activeSection === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleNavigate(item.key)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[9px] text-[13.5px] font-medium transition cursor-pointer text-left ${
                    isActive
                      ? 'bg-[#edf3fe] text-[#2859c5] font-semibold'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-[#131b2e]'
                  }`}
                >
                  <span className="shrink-0 opacity-85">{MODULE_ICONS[item.key].icon}</span>
                  <span className="truncate">{item.title}</span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      <div className="p-3 border-t border-slate-200/80 shrink-0">
        <div className="px-3 py-2">
          <p className="text-[13.5px] font-semibold text-[#131b2e] truncate" title={username}>
            {username}
          </p>
          <p className="text-[12px] text-slate-500">Recruiter workstation</p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="mt-1 w-full flex items-center justify-center gap-2 h-10 px-3 rounded-[9px] border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-[13px] font-medium text-slate-700 transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40"
        >
          <LogOut className="w-4 h-4 text-slate-500" aria-hidden="true" />
          <span>Log out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#f7faff] text-[#131b2e]">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-[256px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over sidebar */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex bg-[#0f172a]/40 backdrop-blur-[2px]"
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            className="w-[272px] max-w-[84vw] h-full shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-[64px] bg-white/95 backdrop-blur-sm border-b border-slate-200/80 px-5 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open workspace menu"
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 -ml-2 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-[16px] font-semibold tracking-[-0.015em] text-[#131b2e] truncate">
              {activeFeature ? activeFeature.title : 'Overview'}
            </h1>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden sm:inline text-[13px] text-slate-500 truncate max-w-[180px]">
              Signed in as <span className="font-medium text-[#131b2e]">{username}</span>
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[8px] border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-[13px] font-medium text-[#131b2e] transition cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40"
            >
              <LogOut className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              <span>Log out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1140px] mx-auto px-5 sm:px-8 py-8 sm:py-10 space-y-10">
          {activeFeature ? (
            <section className="max-w-2xl">
              <button
                type="button"
                onClick={() => setActiveSection('overview')}
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-500 hover:text-[#2859c5] transition cursor-pointer mb-6"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Back to overview</span>
              </button>

              <div className="flex items-center gap-3.5">
                <span
                  className={`w-11 h-11 rounded-[11px] flex items-center justify-center shrink-0 ${MODULE_ICONS[activeFeature.key].tone}`}
                >
                  {MODULE_ICONS[activeFeature.key].icon}
                </span>
                <div>
                  <p className="text-[12.5px] text-slate-500">
                    Module {FEATURE_ITEMS.findIndex((m) => m.key === activeFeature.key) + 2}{' '}
                    <span aria-hidden="true">·</span> Ready to build next
                  </p>
                  <h2 className="text-[24px] font-bold tracking-[-0.02em] text-[#131b2e]">
                    {activeFeature.title}
                  </h2>
                </div>
              </div>

              <p className="mt-4 text-[15px] leading-[1.65] text-slate-600">
                {activeFeature.description}
              </p>

              <div className="mt-8 pt-6 border-t border-slate-200/80">
                <h3 className="text-[13.5px] font-semibold text-[#131b2e]">
                  Planned scope for this module
                </h3>
                <ul className="mt-3.5 space-y-3">
                  {activeFeature.bullets.map((bullet) => (
                    <li
                      key={bullet}
                      className="flex items-start gap-2.5 text-[14px] text-slate-700 leading-relaxed"
                    >
                      <Check className="w-4 h-4 text-[#2859c5] mt-1 shrink-0" aria-hidden="true" />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <p className="mt-8 text-[13px] text-slate-500">
                When you&apos;re ready, tell me in chat to build{' '}
                <span className="font-medium text-[#131b2e]">{activeFeature.title}</span> and we&apos;ll plug it directly into this workspace.
              </p>
            </section>
          ) : (
            <>
              <section>
                <p className="text-[13px] font-medium text-[#2859c5]">
                  Module 1 active <span aria-hidden="true">·</span> Login &amp; logout ready
                </p>
                <h2 className="mt-1.5 text-[28px] sm:text-[32px] font-extrabold tracking-[-0.028em] text-[#131b2e] text-balance">
                  Welcome back, {username}.
                </h2>
                <p className="mt-2 text-[15px] text-slate-600 max-w-2xl leading-relaxed">
                  You&apos;re starting from a clean, single workspace. Pick any module below whenever you&apos;re ready to build and connect it one step at a time.
                </p>
              </section>

              <section aria-label="Planned modules">
                <div className="flex items-center justify-between gap-4 mb-4">
                  <h3 className="text-[14px] font-semibold text-[#131b2e]">
                    Your recruiting modules
                  </h3>
                  <span className="text-[12.5px] text-slate-500 tabular-nums">
                    6 modules queued
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                  {FEATURE_ITEMS.map((item, index) => {
                    const { icon, tone } = MODULE_ICONS[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setActiveSection(item.key)}
                        className="group text-left rounded-[13px] bg-white border border-slate-200/85 hover:border-[#2859c5]/40 p-5 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span
                            className={`w-9 h-9 rounded-[9px] flex items-center justify-center shrink-0 ${tone}`}
                          >
                            {icon}
                          </span>
                          <span className="text-[12px] text-slate-400 tabular-nums">
                            0{index + 2}
                          </span>
                        </div>
                        <h4 className="mt-4 text-[15px] font-semibold text-[#131b2e] group-hover:text-[#2859c5] transition-colors flex items-center justify-between gap-2">
                          <span>{item.title}</span>
                          <ArrowRight
                            className="w-4 h-4 text-slate-300 group-hover:text-[#2859c5] transition-colors shrink-0"
                            aria-hidden="true"
                          />
                        </h4>
                        <p className="mt-1 text-[13px] text-slate-500 leading-relaxed">
                          {item.subtitle}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section aria-label="Pipeline architecture overview" className="pt-2">
                <CommandCenterFrame onExpand={onExpandCommandCenter} />
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
