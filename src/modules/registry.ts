import { BooleanAssistModule } from './BooleanAssistModule';
import { HomeModule } from './HomeModule';
import { InterviewReminderModule } from './InterviewReminderModule';
import { RawResumeModule } from './RawResumeModule';
import { SimplifiedJdModule } from './SimplifiedJdModule';
import { SpreadsheetReportingModule } from './SpreadsheetReportingModule';
import type { ModuleDefinition, ModuleId } from './types';
import { XRaySearchModule } from './XRaySearchModule';

/**
 * Single registry for all 7 workspace sidebar items.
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
    status: 'planned',
    accentTone: 'bg-violet-50 text-violet-600',
    component: SimplifiedJdModule,
  },
  {
    id: 'boolean-assist',
    order: 3,
    title: 'Boolean Assist',
    status: 'planned',
    accentTone: 'bg-sky-50 text-sky-600',
    component: BooleanAssistModule,
  },
  {
    id: 'xray-search',
    order: 4,
    title: 'X-Ray Search',
    status: 'planned',
    accentTone: 'bg-teal-50 text-teal-600',
    component: XRaySearchModule,
  },
  {
    id: 'raw-resume-to-skills',
    order: 5,
    title: 'Raw Resume to Skills',
    status: 'planned',
    accentTone: 'bg-indigo-50 text-indigo-600',
    component: RawResumeModule,
  },
  {
    id: 'spreadsheet-reporting',
    order: 6,
    title: 'Spreadsheet Reporting',
    status: 'planned',
    accentTone: 'bg-emerald-50 text-emerald-600',
    component: SpreadsheetReportingModule,
  },
  {
    id: 'auto-interview-reminder',
    order: 7,
    title: 'Auto Interview Reminder',
    status: 'planned',
    accentTone: 'bg-amber-50 text-amber-600',
    component: InterviewReminderModule,
  },
];

export function getModuleById(id: ModuleId): ModuleDefinition {
  return MODULES_REGISTRY.find((mod) => mod.id === id) ?? MODULES_REGISTRY[0];
}
