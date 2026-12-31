import { BooleanAssistModule } from './BooleanAssistModule';
import { HomeModule } from './HomeModule';
import { JdToCvMatcherModule } from './JdToCvMatcherModule';
import { MobileContactsSyncModule } from './MobileContactsSyncModule';
import { OfficialEmailOutreachModule } from './OfficialEmailOutreachModule';
import { SimplifiedJdModule } from './SimplifiedJdModule';
import { StorageModule } from './StorageModule';
import { TalentFlowModule } from './TalentFlowModule';
import type { ModuleDefinition, ModuleId } from './types';
import { VaultMatchModule } from './VaultMatchModule';
import { WhatsAppOutreachModule } from './WhatsAppOutreachModule';
import { XRaySearchModule } from './XRaySearchModule';

/**
 * Single registry for all workspace sidebar items.
 * Build each tool strictly inside its own file under src/modules/
 * so changes never affect authentication, session lock rules, or sibling tools.
 */
export const MODULES_REGISTRY: ModuleDefinition[] = [
  {
    id: 'home',
    order: 1,
    title: 'Home',
    status: 'active',
    accentTone: 'bg-blue-50 text-[#2859c5]',
    component: HomeModule,
  },
  {
    id: 'simplified-jd',
    order: 2,
    title: 'Simplified JD',
    status: 'active',
    accentTone: 'bg-violet-50 text-violet-600',
    component: SimplifiedJdModule,
  },
  {
    id: 'boolean-assist',
    order: 3,
    title: 'Boolean Assist',
    status: 'active',
    accentTone: 'bg-sky-50 text-sky-600',
    component: BooleanAssistModule,
  },
  {
    id: 'xray-search',
    order: 4,
    title: 'X-Ray Search',
    status: 'active',
    accentTone: 'bg-teal-50 text-teal-600',
    component: XRaySearchModule,
  },
  {
    id: 'jd-to-cv-matcher',
    order: 5,
    title: 'JD to CV Matcher',
    status: 'active',
    accentTone: 'bg-emerald-50 text-emerald-600',
    component: JdToCvMatcherModule,
  },
  {
    id: 'whatsapp-outreach',
    order: 6,
    title: 'WhatsApp Outreach',
    status: 'active',
    accentTone: 'bg-green-50 text-green-700',
    component: WhatsAppOutreachModule,
  },
  {
    id: 'mobile-contacts-sync',
    order: 7,
    title: 'Mobile Contact Sync',
    status: 'active',
    accentTone: 'bg-indigo-50 text-indigo-600',
    component: MobileContactsSyncModule,
  },
  {
    id: 'email-outreach',
    order: 8,
    title: 'Email Outreach',
    status: 'active',
    accentTone: 'bg-sky-50 text-[#2859c5]',
    component: OfficialEmailOutreachModule,
  },
  {
    id: 'storage',
    order: 9,
    title: 'Storage',
    status: 'active',
    accentTone: 'bg-amber-50 text-amber-600',
    component: StorageModule,
  },
  {
    id: 'talentflow-ats',
    order: 10,
    title: 'Priority Call',
    subtitle: '(Resume Fitment Check to Auto Reply)',
    section: 'Workflow Automations',
    status: 'active',
    accentTone: 'bg-slate-100 text-slate-700',
    component: TalentFlowModule,
  },
  {
    id: 'vault-match',
    order: 11,
    title: 'Vault Match',
    subtitle: '(Multiple JDs to Ready Resumes)',
    section: 'Workflow Automations',
    status: 'planned',
    accentTone: 'bg-indigo-50 text-indigo-700',
    component: VaultMatchModule,
  },
];

export function getModuleById(id: ModuleId): ModuleDefinition {
  return MODULES_REGISTRY.find((mod) => mod.id === id) ?? MODULES_REGISTRY[0];
}
