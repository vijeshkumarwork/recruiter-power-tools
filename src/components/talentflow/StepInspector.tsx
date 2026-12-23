import { X } from 'lucide-react';
import { PipelineConfig, PipelineStep, StepId } from '../../data/pipelineConfig';
import { getActiveJds, JdRecord, MAX_ACTIVE_JDS, MAX_TOTAL_JDS } from '../../data/jdLibrary';
import { TOOL_CATALOG, ToolGraphic } from './ToolIcons';
import powertoolsCloudImg from '../../assets/images/powertools_cloud_notify_1797776764263.jpg';

interface StepInspectorProps {
  step: PipelineStep;
  config: PipelineConfig;
  jds?: JdRecord[];
  onOpenJdLibrary?: () => void;
  onOpenBrain?: () => void;
  onOpenTracker?: () => void;
  onOpenActivityLog?: () => void;
  activityLogCount?: number;
  onSelectSpecificJd?: (jd: JdRecord) => void;
  strongFitSync?: { notifyCount: number; eventCount: number; keepInSheetCount: number; mode: 'staged' | 'live' };
  queueStatus?: {
    enabled: boolean;
    maxInFlight: number;
    inFlight: number;
    waiting: number;
    dispatched: number;
  };
  onToggleQueue?: (enabled: boolean) => void;
  onChangeQueueConcurrency?: (maxInFlight: number) => void;
  onClose: () => void;
  onUpdateStep: (id: StepId, patch: Partial<PipelineStep>) => void;
  onUpdateSettings: (patch: Partial<PipelineConfig['settings']>) => void;
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
      <div className="min-w-0">
        <div className="text-xs font-medium text-slate-800">{label}</div>
        {hint && <div className="text-[11px] text-slate-500">{hint}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
          checked ? 'bg-blue-600' : 'bg-slate-300'
        }`}
      >
        <span
          className={`h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

export function StepInspector({
  step,
  config,
  jds = [],
  onOpenJdLibrary,
  onOpenBrain,
  onOpenTracker,
  onOpenActivityLog,
  activityLogCount = 0,
  onSelectSpecificJd,
  strongFitSync,
  queueStatus,
  onToggleQueue,
  onChangeQueueConcurrency,
  onClose,
  onUpdateStep,
  onUpdateSettings,
}: StepInspectorProps) {
  const s = config.settings;
  const activeJds = getActiveJds(jds);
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

  return (
    <aside className="fixed right-4 top-20 z-[35] max-h-[calc(100vh-6.5rem)] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_18px_48px_rgba(15,23,42,0.14)]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Configure Step
          </div>
          <h2 className="truncate font-display text-base font-semibold text-slate-900">
            {step.title}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close panel"
          className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-4 space-y-4">
        {/* Main Step Switch (only for optional downstream steps) */}
        {!isEndNode && !isCoreStep && step.id !== 'condition' && (
          <ToggleRow
            label={step.enabled ? 'Step is ON' : 'Step is OFF'}
            hint={step.enabled ? 'Runs in the automation flow' : 'Skipped cleanly during execution'}
            checked={step.enabled}
            onChange={(next) => onUpdateStep(step.id, { enabled: next })}
          />
        )}

        {/* Rename & Note (hidden on Priority Call so only its live rules show) */}
        {step.id !== 'condition' && step.id !== 'strong_fit' && (
          <div className="space-y-2.5">
            <div>
              <label className="text-xs font-medium text-slate-600">Step name</label>
              <input
                type="text"
                value={step.title}
                onChange={(e) => onUpdateStep(step.id, { title: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-900 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">Reasoning / note</label>
              <textarea
                rows={2}
                value={step.subtitle}
                onChange={(e) => onUpdateStep(step.id, { subtitle: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs leading-relaxed text-slate-700 outline-none focus:border-blue-500"
              />
            </div>
          </div>
        )}

        {/* Step-Specific Controls */}
        {step.id === 'incoming' && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold text-slate-700">Incoming channels</div>
            <ToggleRow
              label="Email inbox"
              checked={s.sourceEmail}
              onChange={(v) => onUpdateSettings({ sourceEmail: v })}
            />
            <ToggleRow
              label="WhatsApp"
              checked={s.sourceWhatsapp}
              onChange={(v) => onUpdateSettings({ sourceWhatsapp: v })}
            />
            <ToggleRow
              label="Webhook / Portal upload"
              checked={s.sourceWebhook}
              onChange={(v) => onUpdateSettings({ sourceWebhook: v })}
            />
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="text-xs font-semibold text-slate-700">Queue load balancer</div>
              <ToggleRow
                label={queueStatus?.enabled !== false ? 'Queue flow is ON' : 'Queue flow is OFF'}
                hint={
                  queueStatus?.enabled !== false
                    ? 'Auto-balances resumes into validation & AI'
                    : 'All incoming CVs default to Storage tag "Queue"'
                }
                checked={queueStatus?.enabled !== false}
                onChange={(v) => {
                  if (onToggleQueue) onToggleQueue(v);
                  else onUpdateSettings({ queueEnabled: v });
                }}
              />
              {queueStatus && (
                <>
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs text-slate-600">Max in flow</span>
                    <div className="flex gap-1">
                      {([1, 2, 3, 5] as const).map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => onChangeQueueConcurrency?.(n)}
                          className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                            queueStatus.maxInFlight === n
                              ? 'border-blue-600 bg-blue-50 text-blue-700'
                              : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] tabular-nums text-slate-600">
                    Waiting: <span className="font-semibold text-amber-700">{queueStatus.waiting}</span> · In flow:{' '}
                    <span className="font-semibold text-blue-700">{queueStatus.inFlight}/{queueStatus.maxInFlight}</span> · Sent:{' '}
                    <span className="font-semibold text-emerald-700">{queueStatus.dispatched}</span>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {step.id === 'validate' && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold text-slate-700">Validation & storage rules</div>
            <ToggleRow
              label="Verify file is a resume"
              hint="Blocks invoices, blanks & spam"
              checked={s.checkIsResume}
              onChange={(v) => onUpdateSettings({ checkIsResume: v })}
            />
            <ToggleRow
              label="Duplicate check"
              hint="Stops repeat CVs before AI"
              checked={s.dedupeEnabled}
              onChange={(v) => onUpdateSettings({ dedupeEnabled: v })}
            />
            {s.dedupeEnabled && (
              <div className="flex items-center justify-between px-1">
                <span className="text-xs text-slate-600">Lookback window</span>
                <div className="flex gap-1">
                  {([30, 60, 90] as const).map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => onUpdateSettings({ dedupeDays: days })}
                      className={`rounded-lg border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                        s.dedupeDays === days
                          ? 'border-blue-600 bg-blue-50 text-blue-700'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {days}d
                    </button>
                  ))}
                </div>
              </div>
            )}
            <ToggleRow
              label="Save to storage"
              checked={s.storageEnabled}
              onChange={(v) => onUpdateSettings({ storageEnabled: v })}
            />
            {s.storageEnabled && (
              <input
                type="text"
                value={s.storageFolder}
                onChange={(e) => onUpdateSettings({ storageFolder: e.target.value })}
                placeholder="/Resumes/Incoming"
                className="w-full rounded-xl border border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-700 outline-none focus:border-blue-500"
              />
            )}
          </div>
        )}

        {step.id === 'jd_rules' && (
          <div className="space-y-2.5 border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-700">JD scope conditions</div>
              {onOpenJdLibrary && (
                <button
                  type="button"
                  onClick={onOpenJdLibrary}
                  className="whitespace-nowrap rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                >
                  Open JD Library
                </button>
              )}
            </div>
            <div className="text-[11px] tabular-nums text-slate-500">
              Active {activeJds.length}/{MAX_ACTIVE_JDS} · Job Briefs{' '}
              <span
                className={
                  activeJds.length > 0 &&
                  activeJds.every((j) => Boolean(j.jobBrief?.trim()))
                    ? 'font-semibold text-emerald-700'
                    : 'font-semibold text-amber-700'
                }
              >
                {activeJds.filter((j) => Boolean(j.jobBrief?.trim())).length}/{activeJds.length}
              </span>{' '}
              · Total {jds.length}/{MAX_TOTAL_JDS}
            </div>

            <ToggleRow
              label="Dedicated specific position"
              hint="Match against one active JD"
              checked={s.jdSpecificEnabled}
              onChange={(v) => onUpdateSettings({ jdSpecificEnabled: v })}
            />
            {s.jdSpecificEnabled && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-slate-500">Select active JD</label>
                {activeJds.length > 0 ? (
                  <>
                    <select
                      value={activeJds.some((j) => j.id === s.specificJdId) ? s.specificJdId : ''}
                      onChange={(e) => {
                        const picked = activeJds.find((j) => j.id === e.target.value);
                        if (picked && onSelectSpecificJd) {
                          onSelectSpecificJd(picked);
                        } else if (picked) {
                          onUpdateSettings({
                            specificJdId: picked.id,
                            specificJdName: `${picked.jobRef} · ${picked.title}`,
                          });
                        }
                      }}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500"
                    >
                      <option value="">Choose an active JD...</option>
                      {activeJds.map((jd) => (
                        <option key={jd.id} value={jd.id}>
                          {jd.jobRef} · {jd.title} ({jd.clientProject})
                        </option>
                      ))}
                    </select>
                    {(() => {
                      const picked = activeJds.find((j) => j.id === s.specificJdId);
                      if (!picked) return null;
                      const brief = picked.jobBrief?.trim();
                      return brief ? (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-[11px] leading-relaxed text-emerald-900">
                          <div className="font-semibold text-emerald-800">
                            Job Brief (inside JD)
                          </div>
                          <p className="mt-0.5 line-clamp-3 text-emerald-900/90">{brief}</p>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                          This JD is missing its <span className="font-semibold">Job Brief</span>. Open JD Library to add your AI expectations inside the JD.
                        </div>
                      );
                    })()}
                  </>
                ) : (
                  <p className="mt-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                    No active JDs available. Open JD Library to add or refresh one.
                  </p>
                )}
              </div>
            )}

            <ToggleRow
              label="All open positions"
              hint="Rank across all active job openings"
              checked={s.jdAllOpenEnabled}
              onChange={(v) => onUpdateSettings({ jdAllOpenEnabled: v })}
            />
            {s.jdAllOpenEnabled && (
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
                <span className="text-xs font-medium text-slate-700">Best-fit cap</span>
                <div className="flex gap-1">
                  {([1, 2, 3] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => onUpdateSettings({ topJdLimit: n })}
                      className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                        s.topJdLimit === n
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      Top {n}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {s.jdSpecificEnabled && s.jdAllOpenEnabled && (
              <div className="rounded-xl border border-blue-100 bg-blue-50/70 px-3 py-2 text-[11px] text-blue-800">
                Checks the dedicated position first, then checks all open positions if needed.
              </div>
            )}
            {!s.jdSpecificEnabled && !s.jdAllOpenEnabled && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                Turn on at least one JD condition so resumes have a target position.
              </div>
            )}
            <div>
              <label className="text-[11px] font-medium text-slate-500">Required skills (comma-separated)</label>
              <input
                type="text"
                value={s.requiredSkills}
                onChange={(e) => onUpdateSettings({ requiredSkills: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs outline-none focus:border-blue-500"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs text-slate-600">Min years exp.</label>
              <input
                type="number"
                min={0}
                max={20}
                value={s.minExperience}
                onChange={(e) => onUpdateSettings({ minExperience: Number(e.target.value) || 0 })}
                className="w-20 rounded-xl border border-slate-200 px-2.5 py-1 text-right text-xs font-semibold tabular-nums outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-slate-500">Knockout / fine-tune rule</label>
              <input
                type="text"
                value={s.knockoutRule}
                onChange={(e) => onUpdateSettings({ knockoutRule: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs outline-none focus:border-blue-500"
              />
            </div>
          </div>
        )}

        {step.id === 'brain' && (
          <div className="space-y-2.5 border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-700">3-stage AI Brain</div>
              {onOpenBrain && (
                <button
                  type="button"
                  onClick={onOpenBrain}
                  className="whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  Open AI Brain
                </button>
              )}
            </div>
            <div className="text-[11px] tabular-nums text-slate-500">
              All {activeJds.length} active JD{activeJds.length === 1 ? '' : 's'} × all CVs · S1 Gate → S2 Context → S3 Judge
            </div>
            <div className="text-xs font-semibold text-slate-700">Matcher strictness</div>
            <div className="grid grid-cols-3 gap-1.5">
              {(['flexible', 'balanced', 'strict'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onUpdateSettings({ brainStrictness: mode })}
                  className={`rounded-xl border py-1.5 text-xs font-medium capitalize ${
                    s.brainStrictness === mode
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        )}

        {step.id === 'condition' && (
          <div className="space-y-3 border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold text-slate-700">Priority Call rules</div>
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-emerald-700">Strong Fit (Sheet + Email + App)</span>
                <span className="font-mono font-semibold tabular-nums text-emerald-700">
                  ≥ {s.strongThreshold}%
                </span>
              </div>
              <input
                type="range"
                min={Math.max(55, s.borderlineThreshold + 5)}
                max={95}
                value={s.strongThreshold}
                onChange={(e) => onUpdateSettings({ strongThreshold: Number(e.target.value) })}
                className="mt-1.5 w-full accent-emerald-600"
              />
            </div>
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-blue-700">Good Match (Sheet + Email only)</span>
                <span className="font-mono font-semibold tabular-nums text-blue-700">
                  {s.borderlineThreshold}–{s.strongThreshold - 1}%
                </span>
              </div>
              <input
                type="range"
                min={25}
                max={Math.min(85, s.strongThreshold - 5)}
                value={s.borderlineThreshold}
                onChange={(e) => onUpdateSettings({ borderlineThreshold: Number(e.target.value) })}
                className="mt-1.5 w-full accent-blue-600"
              />
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
              Below Sheet bar → <span className="font-semibold">Average Fit</span> (kept in ATS for manual review — never sent to Sheet or auto-rejected).
            </div>
          </div>
        )}

        {step.id === 'sheet' && (
          <div className="space-y-2.5 border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-700">Sheet Tracker (≥50%)</div>
              {onOpenTracker && (
                <button
                  type="button"
                  onClick={onOpenTracker}
                  className="whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                >
                  Open Tracker
                </button>
              )}
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">Sheet tab name</label>
              <input
                type="text"
                value={s.sheetTab}
                onChange={(e) => onUpdateSettings({ sheetTab: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-1.5 font-mono text-xs outline-none focus:border-blue-500"
              />
            </div>
            <div className="text-[11px] text-slate-500">
              Receives Strong Fit &amp; Good Match only (≥50% + JD criteria). Average Fit stays in ATS for manual review.
            </div>
            <ToggleRow
              label="Include row link in alerts"
              hint="Lets recruiters jump right to the row"
              checked={s.includeRowLinkInAlert}
              onChange={(v) => onUpdateSettings({ includeRowLinkInAlert: v })}
            />
          </div>
        )}

        {step.id === 'strong_fit' && (
          <div className="space-y-2.5 border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold text-slate-700">Strong Fit gate rules</div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] leading-relaxed text-emerald-900">
              Branch 1 from Priority Call. Sends instant Email + App notification and maps a row to Update Sheet. Good Match branches directly from Priority Call (Email only + Sheet).
            </div>
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-emerald-700">Strong-fit score floor</span>
                <span className="font-mono font-semibold tabular-nums text-emerald-700">
                  ≥ {s.strongFitMinScore}%
                </span>
              </div>
              <input
                type="range"
                min={60}
                max={95}
                value={s.strongFitMinScore}
                onChange={(e) => onUpdateSettings({ strongFitMinScore: Number(e.target.value) })}
                className="mt-1.5 w-full accent-emerald-600"
              />
            </div>
            <ToggleRow
              label="Must-have skills met"
              hint="Blocks alerts with knockout gaps"
              checked={s.strongFitRequireMustHaves}
              onChange={(v) => onUpdateSettings({ strongFitRequireMustHaves: v })}
            />
            <ToggleRow
              label="Role & experience fit"
              hint="Checks relevant recent background"
              checked={s.strongFitRequireRoleFit}
              onChange={(v) => onUpdateSettings({ strongFitRequireRoleFit: v })}
            />
            <ToggleRow
              label="Master QA = Pass"
              hint="Holds flagged or quarantined rows"
              checked={s.strongFitRequireQaPass}
              onChange={(v) => onUpdateSettings({ strongFitRequireQaPass: v })}
            />
            <ToggleRow
              label="Group multi-JD matches"
              hint="1 phone ping per CV, not 3"
              checked={s.strongFitGroupMultiJd}
              onChange={(v) => onUpdateSettings({ strongFitGroupMultiJd: v })}
            />
            <ToggleRow
              label="Include Good Match in daily digest"
              hint="Instant Email always sends to recruiter"
              checked={s.keepInSheetDigest}
              onChange={(v) => onUpdateSettings({ keepInSheetDigest: v })}
            />
            {strongFitSync && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] tabular-nums text-slate-600">
                Strong Fit (Email + App): <span className="font-semibold text-emerald-700">{strongFitSync.eventCount}</span> alert{strongFitSync.eventCount === 1 ? '' : 's'} ({strongFitSync.notifyCount} match{strongFitSync.notifyCount === 1 ? '' : 'es'}) · Good Match (Email only): <span className="font-semibold text-blue-700">{strongFitSync.keepInSheetCount}</span>
              </div>
            )}
          </div>
        )}

        {step.id === 'recruiter_notify' && (
          <div className="space-y-2.5 border-t border-slate-100 pt-3">
            <div className="overflow-hidden rounded-xl border border-emerald-200 bg-white">
              <img
                src={powertoolsCloudImg}
                alt="Notify - by Powertools Android App"
                referrerPolicy="no-referrer"
                className="h-32 w-full scale-[1.15] object-contain"
              />
            </div>
            <div className="text-xs font-semibold text-slate-700">Recruiter channel</div>
            <ToggleRow
              label="Notify - by Powertools Android App"
              hint="Live updates, recruiter actions & Sheet view in app"
              checked={s.recruiterAppEnabled}
              onChange={(v) => onUpdateSettings({ recruiterAppEnabled: v })}
            />
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] leading-relaxed text-emerald-900">
              {strongFitSync?.mode === 'live'
                ? 'Connected to Powertools Android App webhook. Strong Fit sends instant Email + App; Good Match sends instant Email only.'
                : 'Ready to connect later — Strong Fit (Email + App) gate, payload contract, and signed action callback are pre-wired on the server.'}
            </div>
            {strongFitSync && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] tabular-nums text-slate-600">
                Strong Fit (Email + App): <span className="font-semibold text-emerald-700">{strongFitSync.eventCount}</span> grouped alert{strongFitSync.eventCount === 1 ? '' : 's'} · Good Match (Email only): <span className="font-semibold text-blue-700">{strongFitSync.keepInSheetCount}</span>
              </div>
            )}
            <div className="pt-1">
              <div className="mb-1 text-[11px] font-medium text-slate-500">Alert timing</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ recruiterDigestMode: 'instant' })}
                  className={`rounded-xl border py-1.5 text-xs font-medium ${
                    s.recruiterDigestMode === 'instant'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 text-slate-600'
                  }`}
                >
                  Instant
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ recruiterDigestMode: 'daily_digest' })}
                  className={`rounded-xl border py-1.5 text-xs font-medium ${
                    s.recruiterDigestMode === 'daily_digest'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 text-slate-600'
                  }`}
                >
                  Daily Digest
                </button>
              </div>
            </div>
          </div>
        )}

        {step.id === 'auto_reply' && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold text-slate-700">Candidate auto-reply</div>
            <ToggleRow
              label="Send Email reply"
              checked={s.autoReplyEmailEnabled}
              onChange={(v) => onUpdateSettings({ autoReplyEmailEnabled: v })}
            />
            <ToggleRow
              label="Send WhatsApp reply"
              checked={s.autoReplyWhatsappEnabled}
              onChange={(v) => onUpdateSettings({ autoReplyWhatsappEnabled: v })}
            />
            <div className="flex items-center justify-between gap-2 px-1 pt-1">
              <label className="text-xs text-slate-600">Cooldown (days)</label>
              <input
                type="number"
                min={0}
                max={90}
                value={s.autoReplyCooldownDays}
                onChange={(e) => onUpdateSettings({ autoReplyCooldownDays: Number(e.target.value) || 0 })}
                className="w-20 rounded-xl border border-slate-200 px-2.5 py-1 text-right text-xs font-semibold tabular-nums outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-slate-500">Message preview</label>
              <textarea
                rows={3}
                value={s.autoReplyStrongTemplate}
                onChange={(e) => onUpdateSettings({ autoReplyStrongTemplate: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs leading-relaxed text-slate-700 outline-none focus:border-blue-500"
              />
            </div>
          </div>
        )}

        {step.id === 'end_low' && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <ToggleRow
              label="Send polite rejection email"
              hint="Off = archive quietly without emailing"
              checked={s.autoReplyLowEnabled}
              onChange={(v) => onUpdateSettings({ autoReplyLowEnabled: v })}
            />
          </div>
        )}

        {step.id === 'audit_log' && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-700">Branches to log</div>
              {onOpenActivityLog && (
                <button
                  type="button"
                  onClick={onOpenActivityLog}
                  className="whitespace-nowrap rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold tabular-nums text-slate-800 hover:bg-slate-50"
                >
                  Open Log ({activityLogCount})
                </button>
              )}
            </div>
            <ToggleRow
              label="Invalid & Quarantined"
              checked={s.logInvalid}
              onChange={(v) => onUpdateSettings({ logInvalid: v })}
            />
            <ToggleRow
              label="Review (QA hold)"
              checked={s.logBorderline}
              onChange={(v) => onUpdateSettings({ logBorderline: v })}
            />
            <ToggleRow
              label="Average Fit (ATS only)"
              checked={s.logLow}
              onChange={(v) => onUpdateSettings({ logLow: v })}
            />
            <ToggleRow
              label="Good Match (Email only)"
              checked={s.logKeepInSheet}
              onChange={(v) => onUpdateSettings({ logKeepInSheet: v })}
            />
            <ToggleRow
              label="Strong Fit (Email + App)"
              checked={s.logMatched}
              onChange={(v) => onUpdateSettings({ logMatched: v })}
            />
            <div className="flex items-center justify-between px-1 pt-1">
              <span className="text-xs text-slate-600">Keep logs for</span>
              <div className="flex gap-1">
                {([30, 60, 90] as const).map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => onUpdateSettings({ logRetentionDays: days })}
                    className={`rounded-lg border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                      s.logRetentionDays === days
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {days}d
                  </button>
                ))}
              </div>
            </div>
            <p className="px-1 text-[11px] leading-relaxed text-slate-500">
              Genuine branch outcomes only (test simulations never clutter this log).
            </p>
          </div>
        )}

        {/* Optional Tool Icon Swap (hidden on diamonds, audit log, and dedicated cloud card) */}
        {!isEndNode &&
          step.id !== 'audit_log' &&
          step.id !== 'condition' &&
          step.id !== 'strong_fit' &&
          step.id !== 'recruiter_notify' && (
          <div className="border-t border-slate-100 pt-3">
            <div className="text-xs font-medium text-slate-600">Optional tool icon</div>
            <div className="mt-2 grid grid-cols-4 gap-1.5">
              {TOOL_CATALOG.map((item) => {
                const chosen = step.tool === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    title={item.label}
                    onClick={() => onUpdateStep(step.id, { tool: item.key })}
                    style={{ borderColor: chosen ? '#1d4ed8' : item.borderColor }}
                    className={`flex flex-col items-center justify-center gap-0.5 rounded-xl border p-1.5 transition-all hover:scale-[1.03] ${
                      chosen ? 'bg-blue-50 ring-2 ring-blue-100' : 'bg-white'
                    }`}
                  >
                    <ToolGraphic tool={item.key} size={20} />
                    <span className="max-w-full truncate text-[9px] font-medium text-slate-700">
                      {item.key === 'empty'
                        ? 'None'
                        : item.key === 'android'
                        ? 'Android'
                        : item.label === 'Google Sheets'
                        ? 'Sheets'
                        : item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
