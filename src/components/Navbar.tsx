import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { NAV_ITEMS, type NavKey } from '../data/content';
import { BrandLogo } from './BrandLogo';

interface NavbarProps {
  onSelectNav: (key: NavKey) => void;
  onContactSales: () => void;
  onResetHome: () => void;
}

export function Navbar({ onSelectNav, onContactSales, onResetHome }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleNavClick = (key: NavKey) => {
    setMobileOpen(false);
    onSelectNav(key);
  };

  return (
    <header className="sticky top-0 z-40 w-full bg-white/95 backdrop-blur-sm border-b border-slate-200/80">
      <div className="max-w-[1380px] mx-auto h-[68px] px-5 sm:px-8 lg:px-10 xl:px-12 flex items-center justify-between gap-6">
        {/* Brand lockup */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setMobileOpen(false);
            onResetHome();
          }}
          className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40 rounded-lg py-1"
        >
          <BrandLogo className="w-[30px] h-[30px] shrink-0" />
          <span className="text-[18.5px] sm:text-[19.5px] font-bold tracking-[-0.025em] text-[#131b2e]">
            Recruiter Powertools
          </span>
          <span className="hidden xs:inline-block sm:inline-block ml-0.5 rounded-full bg-slate-100/95 px-2.5 py-0.5 text-[11.5px] italic font-medium text-slate-500">
            by Vijesh
          </span>
        </a>

        {/* Desktop navigation + primary outline action */}
        <div className="hidden md:flex items-center gap-7 lg:gap-9 shrink-0">
          <nav aria-label="Primary" className="flex items-center gap-6 lg:gap-8">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => handleNavClick(item.key)}
                className="text-[14px] font-medium text-slate-600 hover:text-[#131b2e] transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40 rounded"
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={onContactSales}
            className="px-4.5 py-2 rounded-[8px] border border-slate-300/90 bg-[#fafcff] hover:bg-slate-100/80 hover:border-slate-400/80 text-[13.5px] font-semibold text-[#131b2e] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40"
          >
            Contact Sales
          </button>
        </div>

        {/* Mobile menu trigger */}
        <button
          type="button"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((prev) => !prev)}
          className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Mobile collapsible navigation */}
      {mobileOpen && (
        <div className="md:hidden border-t border-slate-200/80 bg-white px-5 py-4 space-y-1 shadow-lg">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => handleNavClick(item.key)}
              className="w-full text-left px-3 py-2.5 rounded-lg text-[14.5px] font-medium text-slate-700 hover:bg-slate-50 hover:text-[#131b2e] transition-colors cursor-pointer"
            >
              {item.label}
            </button>
          ))}
          <div className="pt-2">
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onContactSales();
              }}
              className="w-full py-2.5 px-4 rounded-[8px] border border-slate-300 bg-[#fafcff] hover:bg-slate-100 text-[14px] font-semibold text-[#131b2e] transition-colors cursor-pointer"
            >
              Contact Sales
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
