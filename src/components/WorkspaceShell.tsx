import { useEffect, useState } from 'react';
import { Lock, LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { ModuleIcon } from '../modules/ModuleIcon';
import { getModuleById, MODULES_REGISTRY } from '../modules/registry';
import type { ModuleId } from '../modules/types';
import { BrandLogo } from './BrandLogo';

interface WorkspaceShellProps {
  username: string;
  isLocked: boolean;
  onLockNow: () => void;
  onLogout: () => void;
}

export function WorkspaceShell({
  username,
  isLocked,
  onLockNow,
  onLogout,
}: WorkspaceShellProps) {
  const [activeModuleId, setActiveModuleId] = useState<ModuleId>('home');
  const [desktopToolsOpen, setDesktopToolsOpen] = useState(true);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);

  useEffect(() => {
    if (!mobileToolsOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileToolsOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileToolsOpen]);

  const activeModule = getModuleById(activeModuleId);
  const ActiveModuleComponent = activeModule.component;

  const handleSelectModule = (id: ModuleId) => {
    setActiveModuleId(id);
    setMobileToolsOpen(false);
  };

  const navList = (
    <nav aria-label="Workspace features" className="flex-1 overflow-y-auto px-2.5 pt-1 pb-4">
      <ul className="space-y-1">
        {MODULES_REGISTRY.map((mod) => {
          const isActive = mod.id === activeModuleId;
          return (
            <li key={mod.id}>
              <button
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => handleSelectModule(mod.id)}
                className={`w-full rounded-full px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40 ${
                  isActive
                    ? 'bg-[#dce8fc] text-[#1a47a8] font-semibold'
                    : 'text-slate-700 hover:bg-[#e4ecf8] font-medium'
                }`}
              >
                <span className="shrink-0">
                  <ModuleIcon id={mod.id} className="w-[18px] h-[18px]" />
                </span>
                <span className="text-[13.5px] leading-snug truncate flex-1">
                  {mod.title}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  return (
    <div
      aria-hidden={isLocked || undefined}
      className={`min-h-screen flex bg-white text-[#131b2e] transition-[filter] duration-200 ${
        isLocked ? 'blur-[10px] pointer-events-none select-none' : ''
      }`}
    >
      {/* Desktop collapsible 20% left sidebar */}
      <aside
        aria-label="Tools sidebar"
        aria-hidden={!desktopToolsOpen || undefined}
        className={`hidden lg:flex flex-col shrink-0 sticky top-0 h-screen bg-[#f0f4fa] overflow-hidden transition-[width] duration-200 ${
          desktopToolsOpen
            ? 'w-[20%] min-w-[236px] max-w-[304px] border-r border-slate-200/75'
            : 'w-0 min-w-0 border-r-0 pointer-events-none invisible'
        }`}
      >
        <div className="flex flex-col h-full w-full min-w-[236px]">
          <div className="h-[64px] px-4 flex items-center justify-between gap-2 shrink-0">
            <span className="text-[13px] font-semibold text-slate-600 pl-1 whitespace-nowrap">
              Tools
            </span>
            <button
              type="button"
              tabIndex={desktopToolsOpen ? 0 : -1}
              onClick={() => setDesktopToolsOpen(false)}
              aria-label="Close tools sidebar"
              title="Close tools bar"
              className="w-9 h-9 rounded-full inline-flex items-center justify-center text-slate-600 hover:text-[#131b2e] hover:bg-[#e2eaf6] transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40"
            >
              <PanelLeftClose className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>
          </div>

          {navList}

          <div className="p-2.5 border-t border-slate-200/70 shrink-0">
            <button
              type="button"
              tabIndex={desktopToolsOpen ? 0 : -1}
              onClick={onLockNow}
              className="w-full rounded-full px-3.5 py-2.5 flex items-center gap-2.5 text-[13px] font-medium text-slate-600 hover:text-[#131b2e] hover:bg-[#e4ecf8] transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40"
            >
              <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Lock screen</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile slide-over tools sidebar */}
      {mobileToolsOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden flex bg-[#0f172a]/35 backdrop-blur-[2px]"
          onClick={() => setMobileToolsOpen(false)}
        >
          <aside
            aria-label="Tools sidebar"
            className="w-[276px] max-w-[82vw] h-full bg-[#f0f4fa] flex flex-col shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="h-[64px] px-4 flex items-center justify-between gap-2 shrink-0">
              <span className="text-[13.5px] font-semibold text-slate-700 pl-1 whitespace-nowrap">
                Tools
              </span>
              <button
                type="button"
                onClick={() => setMobileToolsOpen(false)}
                aria-label="Close tools sidebar"
                title="Close tools bar"
                className="w-9 h-9 rounded-full inline-flex items-center justify-center text-slate-600 hover:bg-[#e2eaf6] cursor-pointer"
              >
                <PanelLeftClose className="w-[18px] h-[18px]" aria-hidden="true" />
              </button>
            </div>

            {navList}

            <div className="p-2.5 border-t border-slate-200/70 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMobileToolsOpen(false);
                  onLockNow();
                }}
                className="w-full rounded-full px-3.5 py-2.5 flex items-center gap-2.5 text-[13px] font-medium text-slate-600 hover:text-[#131b2e] hover:bg-[#e4ecf8] transition-colors cursor-pointer"
              >
                <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Lock screen</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main empty-ready workspace canvas (80% open / 100% when tools bar is closed) */}
      <div className="flex-1 min-w-0 flex flex-col bg-white">
        <header className="sticky top-0 z-30 h-[64px] bg-white/95 backdrop-blur-sm px-4 sm:px-7 flex items-center justify-between gap-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            {/* Open tools bar button (always visible on mobile; visible on desktop whenever sidebar is closed) */}
            <button
              type="button"
              onClick={() => setMobileToolsOpen(true)}
              aria-label="Open tools sidebar"
              title="Open tools bar"
              className="lg:hidden inline-flex items-center gap-1.5 rounded-full border border-slate-200 hover:border-slate-300 hover:bg-slate-50 px-3 py-2 text-[13px] font-medium text-[#131b2e] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <PanelLeftOpen className="w-4 h-4 text-slate-600" aria-hidden="true" />
              <span>Tools</span>
            </button>

            {!desktopToolsOpen && (
              <button
                type="button"
                onClick={() => setDesktopToolsOpen(true)}
                aria-label="Open tools sidebar"
                title="Open tools bar"
                className="hidden lg:inline-flex items-center gap-1.5 rounded-full border border-slate-200 hover:border-slate-300 hover:bg-slate-50 px-3 py-1.5 text-[13px] font-medium text-[#131b2e] transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40"
              >
                <PanelLeftOpen className="w-4 h-4 text-slate-600" aria-hidden="true" />
                <span>Tools</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleSelectModule('home')}
              className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40 rounded-lg py-1"
            >
              <BrandLogo className="w-[25px] h-[25px] shrink-0" />
              <span className="text-[16px] font-bold tracking-[-0.02em] text-[#131b2e]">
                Recruiter Powertools
              </span>
            </button>

            {activeModuleId !== 'home' && (
              <span className="hidden sm:inline-flex items-center gap-2 text-[14px] text-slate-500 min-w-0">
                <span className="text-slate-300" aria-hidden="true">/</span>
                <span className="truncate font-medium text-slate-700">{activeModule.title}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden md:inline text-[13px] font-medium text-slate-500 pr-1 truncate max-w-[140px]">
              {username}
            </span>
            <button
              type="button"
              onClick={onLockNow}
              aria-label="Lock screen"
              title="Lock screen"
              className="w-9 h-9 rounded-full border border-slate-200/90 hover:border-slate-300 hover:bg-slate-50 text-slate-600 inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40"
            >
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/95 hover:border-slate-300 hover:bg-slate-50 px-4 py-2 text-[13px] font-medium text-[#131b2e] transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40"
            >
              <LogOut className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              <span>Log out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 w-full px-5 sm:px-8 py-6">
          <ActiveModuleComponent
            username={username}
            onNavigateModule={handleSelectModule}
          />
        </main>
      </div>
    </div>
  );
}
