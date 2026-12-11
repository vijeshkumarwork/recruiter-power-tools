import { ModuleIcon } from './ModuleIcon';
import { ModulePlaceholder } from './ModulePlaceholder';

export function SimplifiedJdModule() {
  return (
    <ModulePlaceholder
      featureKey="simplified-jd"
      icon={<ModuleIcon id="simplified-jd" className="w-5 h-5" />}
      accentTone="bg-violet-50 text-violet-600"
    />
  );
}
