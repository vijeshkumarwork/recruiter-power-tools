import { ModuleIcon } from './ModuleIcon';
import { ModulePlaceholder } from './ModulePlaceholder';

export function RawResumeModule() {
  return (
    <ModulePlaceholder
      featureKey="raw-resume-to-skills"
      icon={<ModuleIcon id="raw-resume-to-skills" className="w-5 h-5" />}
      accentTone="bg-indigo-50 text-indigo-600"
    />
  );
}
