import { useState } from 'react';
import { PipelineConfig, PipelineStep, StepId } from '../../data/pipelineConfig';
import { ToolGraphic, ToolType } from './ToolIcons';
import powertoolsCloudImg from '../../assets/images/powertools_cloud_notify_1797776764263.jpg';

interface FlowNodeCardProps {
  step: PipelineStep;
  config: PipelineConfig;
  selected: boolean;
  simActive: boolean;
  simRunning: boolean;
  presentMode: boolean;
  onSelect: () => void;
  onToggleStep: (enabled: boolean) => void;
  onRename: (title: string) => void;
  onUpdateSettings: (patch: Partial<PipelineConfig['settings']>) => void;
  width: number;
  height: number;
}

const ACCENT_STYLES: Record<
  PipelineStep['accent'],
  { border: string; bg: string; text: string; pill: string; switchOn: string; simRing: string }
> = {
  blue: {
    border: '#3b82f6',
    bg: '#eff6ff',
    text: '#1e3a8a',
    pill: 'bg-blue-100 text-blue-800',
    switchOn: 'bg-blue-600',
    simRing: 'ring-blue-300 border-blue-600',
  },
  slate: {
    border: '#64748b',
    bg: '#ffffff',
    text: '#1e293b',
    pill: 'bg-slate-100 text-slate-700',
    switchOn: 'bg-slate-800',
    simRing: 'ring-slate-300 border-slate-700',
  },
  indigo: {
    border: '#6366f1',
    bg: '#eef2ff',
    text: '#312e81',
    pill: 'bg-indigo-100 text-indigo-800',
    switchOn: 'bg-indigo-600',
    simRing: 'ring-indigo-300 border-indigo-600',
  },
  amber: {
    border: '#f59e0b',
    bg: '#fffbeb',
    text: '#78350f',
    pill: 'bg-amber-100 text-amber-800',
    switchOn: 'bg-amber-500',
    simRing: 'ring-amber-300 border-amber-500',
  },
  green: {
    border: '#22c55e',
    bg: '#f0fdf4',
    text: '#14532d',
    pill: 'bg-emerald-100 text-emerald-800',
    switchOn: 'bg-emerald-600',
    simRing: 'ring-emerald-300 border-emerald-600',
  },
  rose: {
    border: '#f43f5e',
    bg: '#fff1f2',
    text: '#881337',
    pill: 'bg-rose-100 text-rose-800',
    switchOn: 'bg-rose-600',
    simRing: 'ring-rose-300 border-rose-600',
  },
  teal: {
    border: '#14b8a6',
    bg: '#f0fdfa',
    text: '#134e4a',
    pill: 'bg-teal-100 text-teal-800',
    switchOn: 'bg-teal-600',
    simRing: 'ring-teal-300 border-teal-600',
  },
};

function MiniSwitch({
  checked,
  onToggle,
  activeColor,
  label,
}: {
  checked: boolean;
  onToggle: (next: boolean) => void;
  activeColor: string;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(!checked);
      }}
      className={`relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full p-0.5 transition-colors ${
        checked ? activeColor : 'bg-slate-300'
      }`}
    >
      <span
        className={`h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-3.5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

function SubChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-none transition-colors ${
        active
          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
          : 'border-slate-200 bg-slate-100/80 text-slate-400 line-through hover:text-slate-600'
      }`}
    >
      {label}
    </button>
  );
}

function PortionRow({
  icon,
  label,
  active,
  onToggle,
  presentMode,
}: {
  icon: ToolType;
  label: string;
  active: boolean;
  onToggle: () => void;
  presentMode: boolean;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        if (presentMode) return;
        e.stopPropagation();
        onToggle();
      }}
      className={`flex w-full items-center justify-between gap-1.5 rounded-lg border px-2 py-1 text-left transition-colors ${
        active
          ? 'border-emerald-200 bg-emerald-50/75 text-slate-800 hover:border-emerald-300'
          : 'border-slate-200 bg-slate-50 text-slate-400 hover:border-slate-300'
      } ${presentMode ? 'cursor-default' : 'cursor-pointer'}`}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <ToolGraphic tool={icon} size={13} />
        <span className={`truncate text-[10px] font-semibold ${active ? 'text-slate-800' : 'line-through'}`}>
          {label}
        </span>
      </span>
      {!presentMode && (
        <span
          className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
            active ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-500'
          }`}
        >
          {active ? 'ON' : 'OFF'}
        </span>
      )}
    </button>
  );
}

export function FlowNodeCard({
  step,
  config,
  selected,
  simActive,
  simRunning,
  presentMode,
  onSelect,
  onToggleStep,
  onRename,
  onUpdateSettings,
  width,
  height,
}: FlowNodeCardProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(step.title);
  const style = ACCENT_STYLES[step.accent];
  const s = config.settings;

  const isEndNode =
    step.id === 'end_invalid' ||
    step.id === 'end_review' ||
    step.id === 'end_low' ||
    step.id === 'end_complete';
  const isCoreStep =
    step.id === 'incoming' ||
    step.id === 'validate' ||
    step.id === 'jd_rules' ||
    step.id === 'brain';
  const showToggle = !isEndNode && !isCoreStep && step.id !== 'condition' && !presentMode;
  const dimmed =
    (!config.masterEnabled && !isEndNode && step.id !== 'condition') ||
    (!isCoreStep && !isEndNode && step.id !== 'condition' && !step.enabled);
  const simDimmed = simRunning && !simActive;

  const startEdit = () => {
    if (presentMode) return;
    setDraft(step.title);
    setEditing(true);
  };

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed) onRename(trimmed);
    setEditing(false);
  };

  const renderTitle = (className: string, textColor?: string) =>
    editing ? (
      <input
        type="text"
        autoFocus
        value={draft}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setEditing(false);
        }}
        style={textColor ? { color: textColor } : undefined}
        className="w-full rounded-md bg-white/95 px-1.5 py-0.5 text-center text-[13px] font-semibold outline-none ring-2 ring-blue-500"
      />
    ) : (
      <span
        onDoubleClick={(e) => {
          e.stopPropagation();
          startEdit();
        }}
        title={presentMode ? undefined : 'Double-click to rename'}
        style={textColor ? { color: textColor } : undefined}
        className={`${className} ${presentMode ? '' : 'cursor-text'}`}
      >
        {step.title}
      </span>
    );

  // Quick interactive sub-toggles directly on the card
  const renderQuickChips = (id: StepId) => {
    if (presentMode) {
      if (id === 'incoming') {
        const active = [s.sourceEmail && 'Email', s.sourceWhatsapp && 'WA', s.sourceWebhook && 'API'].filter(Boolean);
        return <div className="text-[10px] font-medium text-slate-600">{active.join(' · ') || 'Manual'}</div>;
      }
      if (id === 'jd_rules') {
        return (
          <div className="text-center text-[10px] font-medium leading-tight text-slate-600">
            Includes Job Brief
          </div>
        );
      }
      if (id === 'recruiter_notify') {
        return (
          <div className="flex w-full flex-col gap-1">
            <PortionRow
              icon="android"
              label="Powertools App"
              active={s.recruiterAppEnabled}
              onToggle={() => onUpdateSettings({ recruiterAppEnabled: !s.recruiterAppEnabled })}
              presentMode
            />
          </div>
        );
      }
      if (id === 'auto_reply') {
        return (
          <div className="flex w-full flex-col gap-1">
            <PortionRow
              icon="gmail"
              label="1. Email"
              active={s.autoReplyEmailEnabled}
              onToggle={() => onUpdateSettings({ autoReplyEmailEnabled: !s.autoReplyEmailEnabled })}
              presentMode
            />
            <PortionRow
              icon="whatsapp"
              label="2. WhatsApp"
              active={s.autoReplyWhatsappEnabled}
              onToggle={() => onUpdateSettings({ autoReplyWhatsappEnabled: !s.autoReplyWhatsappEnabled })}
              presentMode
            />
          </div>
        );
      }
      return null;
    }

    switch (id) {
      case 'incoming':
        return (
          <div className="flex flex-wrap items-center justify-center gap-1">
            <SubChip
              label="Email"
              active={s.sourceEmail}
              onClick={() => onUpdateSettings({ sourceEmail: !s.sourceEmail })}
            />
            <SubChip
              label="WA"
              active={s.sourceWhatsapp}
              onClick={() => onUpdateSettings({ sourceWhatsapp: !s.sourceWhatsapp })}
            />
            <SubChip
              label="API"
              active={s.sourceWebhook}
              onClick={() => onUpdateSettings({ sourceWebhook: !s.sourceWebhook })}
            />
          </div>
        );
      case 'validate':
        return (
          <div className="flex flex-wrap items-center justify-center gap-1">
            <SubChip
              label="Valid?"
              active={s.checkIsResume}
              onClick={() => onUpdateSettings({ checkIsResume: !s.checkIsResume })}
            />
            <SubChip
              label="Dedupe"
              active={s.dedupeEnabled}
              onClick={() => onUpdateSettings({ dedupeEnabled: !s.dedupeEnabled })}
            />
          </div>
        );
      case 'jd_rules':
        return (
          <div className="text-center text-[11px] font-medium leading-tight text-slate-600">
            Includes Job Brief
          </div>
        );
      case 'brain':
        return (
          <div className="flex items-center gap-1 text-[11px] font-semibold text-indigo-700">
            <span>3-Stage Match</span>
          </div>
        );
      case 'sheet':
        return (
          <div className="max-w-full truncate font-mono text-[11px] text-emerald-700/85">
            {s.sheetTab}
          </div>
        );
      case 'recruiter_notify':
        return (
          <div className="flex w-full flex-col gap-1">
            <PortionRow
              icon="android"
              label="Powertools App"
              active={s.recruiterAppEnabled}
              onToggle={() => onUpdateSettings({ recruiterAppEnabled: !s.recruiterAppEnabled })}
              presentMode={false}
            />
          </div>
        );
      case 'auto_reply':
        return (
          <div className="flex w-full flex-col gap-1">
            <PortionRow
              icon="gmail"
              label="1. Email"
              active={s.autoReplyEmailEnabled}
              onToggle={() => onUpdateSettings({ autoReplyEmailEnabled: !s.autoReplyEmailEnabled })}
              presentMode={false}
            />
            <PortionRow
              icon="whatsapp"
              label="2. WhatsApp"
              active={s.autoReplyWhatsappEnabled}
              onToggle={() => onUpdateSettings({ autoReplyWhatsappEnabled: !s.autoReplyWhatsappEnabled })}
              presentMode={false}
            />
          </div>
        );
      default:
        return null;
    }
  };

  if (step.shape === 'diamond') {
    const isStrongFit = step.id === 'strong_fit';
    const dimDiamond = !config.masterEnabled || (isStrongFit && !step.enabled);
    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        style={{ width, height }}
        className={`relative flex cursor-pointer select-none items-center justify-center transition-all duration-200 ${
          simDimmed ? 'opacity-35' : dimDiamond ? 'opacity-65' : 'opacity-100'
        }`}
      >
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="pointer-events-none absolute inset-0 overflow-visible"
        >
          {(selected || simActive) && (
            <polygon
              points={`${width / 2},-4 ${width + 5},${height / 2} ${width / 2},${height + 4} -5,${height / 2}`}
              fill="none"
              stroke={simActive ? (isStrongFit ? '#6ee7b7' : '#fcd34d') : '#bfdbfe'}
              strokeWidth="6"
              strokeLinejoin="round"
            />
          )}
          <polygon
            points={`${width / 2},2 ${width - 2},${height / 2} ${width / 2},${height - 2} 2,${height / 2}`}
            fill={dimDiamond ? '#f8fafc' : isStrongFit ? style.bg : '#fffbeb'}
            stroke={selected ? '#1d4ed8' : dimDiamond ? '#cbd5e1' : style.border}
            strokeWidth={selected || simActive ? 2.8 : isStrongFit ? 2 : 2.5}
            strokeDasharray={dimDiamond ? '5 4' : undefined}
            strokeLinejoin="round"
          />
        </svg>
        <div className="relative z-[1] flex max-w-[100px] flex-col items-center justify-center text-center leading-tight">
          {renderTitle(
            isStrongFit
              ? 'font-display text-[13px] font-semibold'
              : 'font-display text-[13px] font-bold',
            dimDiamond ? '#64748b' : style.text
          )}
          <span
            className={`mt-0.5 text-[11px] font-semibold ${
              dimDiamond
                ? 'text-slate-400'
                : isStrongFit
                ? 'text-emerald-700'
                : 'text-amber-700'
            }`}
          >
            {isStrongFit ? 'Fit + QA' : '(Checkpoint)'}
          </span>
        </div>
      </div>
    );
  }

  if (step.shape === 'pill' && step.id === 'incoming') {
    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        style={{
          width,
          height,
          borderColor: selected ? '#1d4ed8' : dimmed ? '#94a3b8' : '#2563eb',
          backgroundColor: dimmed ? '#f8fafc' : '#eff6ff',
        }}
        className={`relative flex cursor-pointer select-none flex-col items-center justify-between rounded-3xl border-[2.5px] px-3 py-2.5 shadow-[0_8px_24px_rgba(37,99,235,0.14)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_28px_rgba(37,99,235,0.2)] ${
          selected ? 'ring-4 ring-blue-200' : ''
        } ${simActive ? 'ring-4 ring-blue-300' : ''} ${
          dimmed ? 'border-dashed opacity-65' : ''
        } ${simDimmed ? 'opacity-30' : ''}`}
      >
        <span className="inline-flex items-center rounded-full bg-blue-600 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white shadow-sm">
          Start
        </span>
        <div className="flex flex-col items-center gap-1 text-center">
          <div className="flex items-center gap-1.5">
            {step.tool !== 'empty' && <ToolGraphic tool={step.tool} size={24} />}
            {renderTitle(
              'font-display text-[15px] font-bold leading-tight',
              dimmed ? '#64748b' : '#1e3a8a'
            )}
          </div>
        </div>
        {renderQuickChips('incoming')}
      </div>
    );
  }

  if (step.shape === 'pill') {
    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        style={{
          width,
          height,
          borderColor: selected ? '#1d4ed8' : dimmed ? '#cbd5e1' : style.border,
          backgroundColor: dimmed ? '#f8fafc' : style.bg,
        }}
        className={`relative flex cursor-pointer select-none flex-col items-center justify-center gap-1 rounded-full border-[2px] px-3 shadow-[0_4px_14px_rgba(15,23,42,0.04)] transition-all duration-200 hover:shadow-[0_8px_22px_rgba(15,23,42,0.09)] ${
          selected ? 'ring-4 ring-blue-100' : ''
        } ${simActive ? `ring-4 ${style.simRing}` : ''} ${
          dimmed ? 'border-dashed opacity-65' : ''
        } ${simDimmed ? 'opacity-30' : ''}`}
      >
        <div className="flex max-w-full items-center gap-1.5">
          {step.tool !== 'empty' && <ToolGraphic tool={step.tool} size={18} />}
          {renderTitle('truncate font-display text-[13px] font-semibold', dimmed ? '#64748b' : style.text)}
        </div>
      </div>
    );
  }

  if (step.shape === 'rail') {
    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        style={{
          width,
          height,
          borderColor: selected ? '#1d4ed8' : dimmed ? '#cbd5e1' : '#334155',
        }}
        className={`relative flex cursor-pointer select-none items-center justify-between gap-4 rounded-2xl border-[2px] bg-white px-5 shadow-[0_6px_18px_rgba(15,23,42,0.05)] transition-all duration-200 hover:shadow-[0_10px_24px_rgba(15,23,42,0.09)] ${
          selected ? 'ring-4 ring-blue-100' : ''
        } ${simActive ? 'border-emerald-600 bg-emerald-50/50 ring-4 ring-emerald-200' : ''} ${
          dimmed ? 'border-dashed opacity-60' : ''
        } ${simDimmed ? 'opacity-35' : ''}`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              step.enabled && config.masterEnabled ? 'bg-emerald-500' : 'bg-slate-300'
            }`}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {renderTitle('font-display text-sm font-semibold text-slate-900')}
              <span className="hidden text-xs text-slate-500 sm:inline">— {step.subtitle}</span>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100">
            View Log →
          </span>
        </div>
      </div>
    );
  }

  // Dedicated cloud graphic card for Notify - by Powertools Android App
  if (step.id === 'recruiter_notify') {
    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        style={{
          width,
          height,
          borderColor: selected ? '#1d4ed8' : dimmed ? '#cbd5e1' : style.border,
          backgroundColor: '#ffffff',
        }}
        className={`relative flex cursor-pointer select-none items-center justify-center overflow-hidden rounded-2xl border-[2px] shadow-[0_6px_18px_rgba(15,23,42,0.05)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_24px_rgba(15,23,42,0.09)] ${
          selected ? 'ring-4 ring-blue-100' : ''
        } ${simActive ? `ring-4 ${style.simRing}` : ''} ${
          dimmed ? 'border-dashed opacity-65' : ''
        } ${simDimmed ? 'opacity-30' : ''}`}
      >
        <img
          src={powertoolsCloudImg}
          alt={step.title}
          referrerPolicy="no-referrer"
          draggable={false}
          className="pointer-events-none h-full w-full scale-[1.28] object-contain"
        />
        {showToggle && (
          <div className="absolute right-2 top-2 z-10">
            <MiniSwitch
              checked={step.enabled && s.recruiterAppEnabled}
              onToggle={(next) => {
                onToggleStep(next);
                onUpdateSettings({ recruiterAppEnabled: next });
              }}
              activeColor={style.switchOn}
              label={`Toggle ${step.title}`}
            />
          </div>
        )}
      </div>
    );
  }

  // Standard rectangular step card with tool badge, ON/OFF switch & quick chips
  const isHeroBrain = step.id === 'brain';
  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      style={{
        width,
        height,
        borderColor: selected
          ? '#1d4ed8'
          : dimmed
          ? '#cbd5e1'
          : isHeroBrain
          ? '#4f46e5'
          : style.border,
        background: dimmed
          ? '#f8fafc'
          : isHeroBrain
          ? 'linear-gradient(180deg, #eef2ff 0%, #ffffff 78%)'
          : '#ffffff',
      }}
      className={`relative flex cursor-pointer select-none flex-col justify-between rounded-2xl px-2.5 py-2 transition-all duration-200 hover:-translate-y-0.5 ${
        isHeroBrain
          ? 'border-[2.5px] shadow-[0_10px_28px_rgba(79,70,229,0.16)] hover:shadow-[0_14px_32px_rgba(79,70,229,0.22)]'
          : 'border-[2px] shadow-[0_6px_18px_rgba(15,23,42,0.05)] hover:shadow-[0_10px_24px_rgba(15,23,42,0.09)]'
      } ${selected ? 'ring-4 ring-blue-100' : ''} ${
        simActive ? `ring-4 ${style.simRing}` : ''
      } ${dimmed ? 'border-dashed opacity-65' : ''} ${simDimmed ? 'opacity-30' : ''}`}
    >
      <div className="flex items-center justify-between gap-1.5">
        <div
          className={`flex shrink-0 items-center justify-center rounded-lg border ${
            isHeroBrain
              ? 'h-8 w-8 border-indigo-200 bg-white shadow-sm'
              : 'h-7 w-7 border-slate-100 bg-slate-50'
          }`}
        >
          {step.tool !== 'empty' ? (
            <ToolGraphic tool={step.tool} size={isHeroBrain ? 22 : 20} />
          ) : (
            <span
              style={{ backgroundColor: style.border }}
              className="h-2.5 w-2.5 rounded-full"
            />
          )}
        </div>
        {showToggle && (
          <MiniSwitch
            checked={step.enabled}
            onToggle={onToggleStep}
            activeColor={style.switchOn}
            label={`Toggle ${step.title}`}
          />
        )}
      </div>

      <div className="my-0.5 text-center leading-tight">
        {renderTitle(
          isHeroBrain
            ? 'block truncate font-display text-[14px] font-bold'
            : 'block truncate font-display text-[13px] font-semibold',
          dimmed ? '#64748b' : isHeroBrain ? '#1e1b4b' : '#0f172a'
        )}
      </div>

      <div className="flex min-h-[18px] items-center justify-center">
        {renderQuickChips(step.id)}
      </div>
    </div>
  );
}
