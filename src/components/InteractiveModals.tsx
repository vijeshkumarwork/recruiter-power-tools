import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  COMMAND_CENTER_IMAGE,
  FEATURE_ITEMS,
  NAV_ITEMS,
  WALKTHROUGH_STAGES,
  type FeatureKey,
  type NavKey,
} from '../data/content';

export type ActiveModal =
  | { type: 'demo' }
  | { type: 'video' }
  | { type: 'contact' }
  | { type: 'nav'; key: NavKey }
  | { type: 'feature'; key: FeatureKey }
  | null;

interface InteractiveModalsProps {
  modal: ActiveModal;
  isAuthenticated?: boolean;
  onClose: () => void;
  onOpenModal: (next: ActiveModal) => void;
  onFocusLogin: () => void;
}

function ModalShell({
  title,
  subtitle,
  onClose,
  maxWidth = 'max-w-xl',
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  maxWidth?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-[#0f172a]/50 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className={`w-full ${maxWidth} max-h-[90vh] overflow-y-auto rounded-[16px] bg-white border border-slate-200 shadow-[0_28px_70px_-20px_rgba(15,23,42,0.32)]`}
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4 border-b border-slate-100">
          <div>
            <h2
              id="modal-dialog-title"
              className="text-[18px] font-bold tracking-[-0.015em] text-[#131b2e]"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-[13px] text-slate-500">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}

function CommandCenterExplorer({
  autoPlay,
  isAuthenticated,
  onFocusLogin,
  onClose,
}: {
  autoPlay: boolean;
  isAuthenticated: boolean;
  onFocusLogin: () => void;
  onClose: () => void;
}) {
  const [selectedIndex, setSelectedIndex] = useState<number>(autoPlay ? 0 : -1);
  const [isPlaying, setIsPlaying] = useState(autoPlay);

  useEffect(() => {
    setSelectedIndex(autoPlay ? 0 : -1);
    setIsPlaying(autoPlay);
  }, [autoPlay]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setSelectedIndex((prev) => {
        if (prev < 0) return 0;
        if (prev >= WALKTHROUGH_STAGES.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 3500);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

  const activeStage = selectedIndex >= 0 ? WALKTHROUGH_STAGES[selectedIndex] : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-100 p-1">
          {!autoPlay && (
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setSelectedIndex(-1);
              }}
              className={`px-3 py-1.5 rounded-md text-[12.5px] font-medium transition cursor-pointer whitespace-nowrap ${
                selectedIndex === -1
                  ? 'bg-white text-[#131b2e] shadow-xs'
                  : 'text-slate-600 hover:text-[#131b2e]'
              }`}
            >
              Full Overview
            </button>
          )}
          {WALKTHROUGH_STAGES.map((stage, index) => (
            <button
              key={stage.id}
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setSelectedIndex(index);
              }}
              className={`px-3 py-1.5 rounded-md text-[12.5px] font-medium transition cursor-pointer whitespace-nowrap tabular-nums ${
                selectedIndex === index
                  ? 'bg-white text-[#131b2e] shadow-xs'
                  : 'text-slate-600 hover:text-[#131b2e]'
              }`}
            >
              {stage.step}. {stage.title.split(' ')[0]}
            </button>
          ))}
        </div>

        {autoPlay && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setSelectedIndex((prev) => Math.max(0, prev - 1))
              }
              disabled={selectedIndex <= 0}
              aria-label="Previous chapter"
              className="w-8 h-8 rounded-lg border border-slate-200 inline-flex items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (selectedIndex >= WALKTHROUGH_STAGES.length - 1 && !isPlaying) {
                  setSelectedIndex(0);
                  setIsPlaying(true);
                } else {
                  setIsPlaying((prev) => !prev);
                }
              }}
              className="h-8 px-3 rounded-lg bg-[#2859c5] hover:bg-[#1f4aad] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause</span>
                </>
              ) : selectedIndex >= WALKTHROUGH_STAGES.length - 1 ? (
                <>
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Replay</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Play</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() =>
                setSelectedIndex((prev) =>
                  Math.min(WALKTHROUGH_STAGES.length - 1, prev + 1),
                )
              }
              disabled={selectedIndex >= WALKTHROUGH_STAGES.length - 1}
              aria-label="Next chapter"
              className="w-8 h-8 rounded-lg border border-slate-200 inline-flex items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      <div className="relative rounded-[12px] overflow-hidden border border-slate-200 bg-white aspect-[1344/586]">
        <img
          src={COMMAND_CENTER_IMAGE}
          alt="Full view of the AI Recruiting Command Center pipeline"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-top block bg-white"
        />
        {activeStage && (
          <div
            aria-hidden="true"
            className={`absolute ${activeStage.highlightBox} rounded-[14px] border-2 border-[#2859c5] bg-[#2859c5]/6 shadow-[0_0_0_9999px_rgba(15,23,42,0.18)] transition-all duration-300 pointer-events-none`}
          />
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
        <div className="min-w-0">
          {activeStage ? (
            <>
              <div className="text-[12px] font-medium text-[#2859c5] tabular-nums">
                {activeStage.focusLabel} · {activeStage.duration}
              </div>
              <h3 className="text-[15px] font-semibold text-[#131b2e] mt-0.5">
                {activeStage.title}
              </h3>
              <p className="text-[13.5px] text-slate-600 mt-1 leading-relaxed">
                {activeStage.description}
              </p>
            </>
          ) : (
            <p className="text-[13.5px] text-slate-600 leading-relaxed">
              Select any pipeline step above to inspect how Recruiter Powertools moves from job brief to 1-click outreach.
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            onClose();
            if (!isAuthenticated) {
              onFocusLogin();
            }
          }}
          className="px-4.5 py-2.5 rounded-[8px] bg-gradient-to-b from-[#2f66ec] to-[#2354d6] hover:from-[#265ce0] hover:to-[#1d49c2] text-white text-[13.5px] font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
        >
          <span>{isAuthenticated ? 'Back to Workspace' : 'Go to Workstation'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

function ContactSalesForm({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [teamSize, setTeamSize] = useState('2–10 recruiters');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) {
      setError('Please enter your name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Please enter a valid work email address.');
      return;
    }
    setError(null);
    setSubmitted(true);
  };

  if (submitted) {
    return (
      <div className="py-4 text-center space-y-3">
        <div className="mx-auto w-11 h-11 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
          <CheckCircle2 className="w-5 h-5" />
        </div>
        <h3 className="text-[16px] font-semibold text-[#131b2e]">Request recorded</h3>
        <p className="text-[13.5px] text-slate-600 max-w-sm mx-auto leading-relaxed">
          Thanks, {name.trim()}. Your workstation inquiry for <span className="font-medium text-slate-800">{teamSize}</span> ({email.trim()}) is ready in this preview. Connect a form handler before launch to route submissions to your inbox.
        </p>
        <div className="pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-[8px] bg-[#2859c5] hover:bg-[#1f4aad] text-white text-[13.5px] font-semibold cursor-pointer"
          >
            Back to login
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div>
          <label htmlFor="contact-name" className="block text-[12.5px] font-medium text-slate-700 mb-1">
            Full name
          </label>
          <input
            id="contact-name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Priya Nair"
            className="w-full h-10 rounded-[8px] border border-slate-300 px-3 text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none focus:border-[#2859c5] focus:ring-2 focus:ring-[#2859c5]/15"
          />
        </div>
        <div>
          <label htmlFor="contact-email" className="block text-[12.5px] font-medium text-slate-700 mb-1">
            Work email
          </label>
          <input
            id="contact-email"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError(null);
            }}
            placeholder="priya@company.com"
            className="w-full h-10 rounded-[8px] border border-slate-300 px-3 text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none focus:border-[#2859c5] focus:ring-2 focus:ring-[#2859c5]/15"
          />
        </div>
      </div>

      <div>
        <label htmlFor="contact-size" className="block text-[12.5px] font-medium text-slate-700 mb-1">
          Recruiting team size
        </label>
        <select
          id="contact-size"
          value={teamSize}
          onChange={(e) => setTeamSize(e.target.value)}
          className="w-full h-10 rounded-[8px] border border-slate-300 bg-white px-3 text-[13.5px] text-[#131b2e] outline-none focus:border-[#2859c5] focus:ring-2 focus:ring-[#2859c5]/15"
        >
          <option value="Solo recruiter">Solo recruiter</option>
          <option value="2–10 recruiters">2–10 recruiters</option>
          <option value="11–35 recruiters">11–35 recruiters</option>
          <option value="35+ recruiting hub">35+ recruiting hub</option>
        </select>
      </div>

      <div>
        <label htmlFor="contact-notes" className="block text-[12.5px] font-medium text-slate-700 mb-1">
          Hiring goals (optional)
        </label>
        <textarea
          id="contact-notes"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Tell us about your ATS, monthly hiring volume, or WhatsApp setup."
          className="w-full rounded-[8px] border border-slate-300 px-3 py-2.5 text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none focus:border-[#2859c5] focus:ring-2 focus:ring-[#2859c5]/15 resize-none"
        />
      </div>

      {error && (
        <p role="alert" className="text-[12.5px] font-medium text-red-600">
          {error}
        </p>
      )}

      <div className="flex items-center justify-end gap-2.5 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2.5 rounded-[8px] border border-slate-200 text-[13.5px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="submit"
          className="px-5 py-2.5 rounded-[8px] bg-gradient-to-b from-[#2f66ec] to-[#2354d6] hover:from-[#265ce0] hover:to-[#1d49c2] text-white text-[13.5px] font-semibold cursor-pointer"
        >
          Request Workstation Access
        </button>
      </div>
    </form>
  );
}

export function InteractiveModals({
  modal,
  isAuthenticated = false,
  onClose,
  onOpenModal,
  onFocusLogin,
}: InteractiveModalsProps) {
  if (!modal) return null;

  if (modal.type === 'demo') {
    return (
      <ModalShell
        title="AI Recruiting Command Center"
        subtitle="Unobstructed interactive preview of the end-to-end hiring pipeline"
        onClose={onClose}
        maxWidth="max-w-5xl"
      >
        <CommandCenterExplorer
          autoPlay={false}
          isAuthenticated={isAuthenticated}
          onFocusLogin={onFocusLogin}
          onClose={onClose}
        />
      </ModalShell>
    );
  }

  if (modal.type === 'video') {
    return (
      <ModalShell
        title="2-Minute Pipeline Walkthrough"
        subtitle="Guided chapter overview across sourcing, scoring, and outreach"
        onClose={onClose}
        maxWidth="max-w-5xl"
      >
        <CommandCenterExplorer
          autoPlay={true}
          isAuthenticated={isAuthenticated}
          onFocusLogin={onFocusLogin}
          onClose={onClose}
        />
      </ModalShell>
    );
  }

  if (modal.type === 'contact') {
    return (
      <ModalShell
        title="Contact Sales"
        subtitle="Request recruiter seats, team onboarding, or custom ATS integrations"
        onClose={onClose}
        maxWidth="max-w-lg"
      >
        <ContactSalesForm onClose={onClose} />
      </ModalShell>
    );
  }

  if (modal.type === 'nav') {
    const item = NAV_ITEMS.find((entry) => entry.key === modal.key);
    if (!item) return null;
    return (
      <ModalShell title={item.heading} subtitle={item.label} onClose={onClose} maxWidth="max-w-2xl">
        <p className="text-[14.5px] text-slate-600 leading-relaxed">{item.summary}</p>
        <div className="mt-5 divide-y divide-slate-100 border-t border-b border-slate-100">
          {item.highlights.map((highlight, index) => (
            <div key={highlight.title} className="py-3.5 flex items-start gap-3">
              <span className="text-[12.5px] font-semibold text-[#2859c5] tabular-nums pt-0.5 w-6 shrink-0">
                0{index + 1}.
              </span>
              <div>
                <h3 className="text-[14px] font-semibold text-[#131b2e]">{highlight.title}</h3>
                <p className="mt-0.5 text-[13px] text-slate-600 leading-relaxed">
                  {highlight.detail}
                </p>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'demo' })}
            className="px-4 py-2 rounded-[8px] border border-slate-200 text-[13.5px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Inspect Pipeline
          </button>
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'contact' })}
            className="px-4.5 py-2 rounded-[8px] bg-[#2859c5] hover:bg-[#1f4aad] text-white text-[13.5px] font-semibold cursor-pointer"
          >
            Contact Sales
          </button>
        </div>
      </ModalShell>
    );
  }

  const feature = FEATURE_ITEMS.find((entry) => entry.key === modal.key);
  if (!feature) return null;

  return (
    <ModalShell
      title={feature.title}
      subtitle={feature.subtitle}
      onClose={onClose}
      maxWidth="max-w-lg"
    >
      <p className="text-[14px] text-slate-600 leading-relaxed">{feature.description}</p>
      <ul className="mt-4 space-y-2.5">
        {feature.bullets.map((bullet) => (
          <li key={bullet} className="flex items-start gap-2.5 text-[13.5px] text-slate-700">
            <Check className="w-4 h-4 text-[#2859c5] mt-0.5 shrink-0" aria-hidden="true" />
            <span>{bullet}</span>
          </li>
        ))}
      </ul>
      <p className="mt-5 pt-4 border-t border-slate-100 text-[12.5px] font-medium text-slate-500">
        {feature.metricLabel}
      </p>
      <div className="mt-4 flex items-center justify-end gap-2.5">
        <button
          type="button"
          onClick={() => onOpenModal({ type: 'demo' })}
          className="px-4 py-2 rounded-[8px] border border-slate-200 text-[13px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          See in Command Center
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onFocusLogin();
          }}
          className="px-4 py-2 rounded-[8px] bg-[#2859c5] hover:bg-[#1f4aad] text-white text-[13px] font-semibold cursor-pointer"
        >
          Sign in
        </button>
      </div>
    </ModalShell>
  );
}
