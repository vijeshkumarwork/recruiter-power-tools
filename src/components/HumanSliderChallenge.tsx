import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { CheckCircle2, ChevronsRight } from 'lucide-react';

interface HumanSliderChallengeProps {
  verified: boolean;
  resetSignal?: number;
  onVerifyChange: (verified: boolean) => void;
}

const KNOB_WIDTH = 42;
const TRACK_PADDING = 3;
const COMPLETE_RATIO = 0.9;

export function HumanSliderChallenge({
  verified,
  resetSignal = 0,
  onVerifyChange,
}: HumanSliderChallengeProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const startXRef = useRef(0);
  const maxTravelRef = useRef(0);

  const [progress, setProgress] = useState(verified ? 1 : 0);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    setProgress(verified ? 1 : 0);
  }, [verified, resetSignal]);

  const computeTravel = (): number => {
    const trackWidth = trackRef.current?.clientWidth ?? 0;
    return Math.max(1, trackWidth - KNOB_WIDTH - TRACK_PADDING * 2);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (verified) return;
    event.preventDefault();
    maxTravelRef.current = computeTravel();
    draggingRef.current = true;
    startXRef.current = event.clientX - progress * maxTravelRef.current;
    setIsDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || verified) return;
    const travel = maxTravelRef.current;
    const delta = event.clientX - startXRef.current;
    const ratio = Math.max(0, Math.min(1, delta / travel));
    setProgress(ratio);

    if (ratio >= COMPLETE_RATIO) {
      draggingRef.current = false;
      setIsDragging(false);
      setProgress(1);
      onVerifyChange(true);
    }
  };

  const handlePointerUp = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsDragging(false);
    if (!verified) {
      setProgress(0);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (verified) return;
    if (event.key === 'ArrowRight' || event.key === 'End' || event.key === ' ') {
      event.preventDefault();
      setProgress(1);
      onVerifyChange(true);
    }
  };

  const trackWidth = trackRef.current?.clientWidth ?? 280;
  const maxOffset = Math.max(0, trackWidth - KNOB_WIDTH - TRACK_PADDING * 2);
  const knobOffset = Math.round(progress * maxOffset);

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={verified ? -1 : 0}
      aria-label="Human verification slider: drag right to verify"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      onKeyDown={handleKeyDown}
      className={`relative h-[42px] w-full rounded-[9px] border select-none overflow-hidden transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5] focus-visible:ring-offset-1 ${
        verified
          ? 'border-emerald-300 bg-emerald-50/75'
          : 'border-slate-300/90 bg-slate-100/80'
      }`}
    >
      {/* Progress fill */}
      <div
        aria-hidden="true"
        style={{ width: verified ? '100%' : `${knobOffset + KNOB_WIDTH / 2}px` }}
        className={`absolute inset-y-0 left-0 ${
          isDragging ? '' : 'transition-[width] duration-200'
        } ${verified ? 'bg-emerald-500/15' : 'bg-[#2859c5]/14'}`}
      />

      {/* Centered prompt */}
      <div className="relative z-10 h-full flex items-center justify-center px-12 pointer-events-none">
        {verified ? (
          <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-emerald-800">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Verified human</span>
          </span>
        ) : (
          <span className="text-[12px] font-medium text-slate-600 whitespace-nowrap">
            Drag right to verify human
          </span>
        )}
      </div>

      {/* Draggable knob */}
      {!verified && (
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ transform: `translate3d(${knobOffset}px, 0, 0)`, width: `${KNOB_WIDTH}px` }}
          className={`absolute top-[3px] left-[3px] z-20 h-[34px] rounded-[7px] bg-white border border-slate-300/90 shadow-[0_1px_3px_rgba(19,27,46,0.12)] flex items-center justify-center text-[#2859c5] touch-none ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab transition-transform duration-200'
          }`}
        >
          <ChevronsRight className="w-4 h-4 stroke-[2.1]" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
