import {
  CalendarClock,
  Code2,
  FileBarChart2,
  Home,
  Table2,
  Wand2,
} from 'lucide-react';
import type { ModuleId } from './types';

function XRayScopeIcon({ className }: { className?: string }) {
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

export function ModuleIcon({ id, className = 'w-[18px] h-[18px]' }: { id: ModuleId; className?: string }) {
  switch (id) {
    case 'home':
      return <Home className={`${className} stroke-[1.8]`} aria-hidden="true" />;
    case 'simplified-jd':
      return <Wand2 className={`${className} stroke-[1.8]`} aria-hidden="true" />;
    case 'boolean-assist':
      return <Code2 className={`${className} stroke-[1.8]`} aria-hidden="true" />;
    case 'xray-search':
      return <XRayScopeIcon className={className} />;
    case 'raw-resume-to-skills':
      return <FileBarChart2 className={`${className} stroke-[1.8]`} aria-hidden="true" />;
    case 'spreadsheet-reporting':
      return <Table2 className={`${className} stroke-[1.8]`} aria-hidden="true" />;
    case 'auto-interview-reminder':
      return <CalendarClock className={`${className} stroke-[1.8]`} aria-hidden="true" />;
  }
}
