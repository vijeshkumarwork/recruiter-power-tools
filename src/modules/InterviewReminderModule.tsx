import { ModuleIcon } from './ModuleIcon';
import { ModulePlaceholder } from './ModulePlaceholder';

export function InterviewReminderModule() {
  return (
    <ModulePlaceholder
      featureKey="auto-interview-reminder"
      icon={<ModuleIcon id="auto-interview-reminder" className="w-5 h-5" />}
      accentTone="bg-amber-50 text-amber-600"
    />
  );
}
