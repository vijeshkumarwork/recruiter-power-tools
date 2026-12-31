import {
  Code2,
  FileCheck2,
  FolderOpen,
  Home,
  Layers,
  Mail,
  MessageSquare,
  Smartphone,
  Wand2,
  Workflow,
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
    case 'jd-to-cv-matcher':
      return <FileCheck2 className={`${className} stroke-[1.8]`} aria-hidden="true" />;
    case 'whatsapp-outreach':
      return <MessageSquare className={`${className} stroke-[1.8]`} aria-hidden="true" />;
    case 'mobile-contacts-sync':
      return <Smartphone className={`${className} stroke-[1.8]`} aria-hidden="true" />;
    case 'email-outreach':
      return <Mail className={`${className} stroke-[1.8]`} aria-hidden="true" />;
    case 'storage':
      return <FolderOpen className={`${className} stroke-[1.8]`} aria-hidden="true" />;
    case 'talentflow-ats':
      return <Workflow className={`${className} stroke-[1.8]`} aria-hidden="true" />;
    case 'vault-match':
      return <Layers className={`${className} stroke-[1.8]`} aria-hidden="true" />;
  }
}
