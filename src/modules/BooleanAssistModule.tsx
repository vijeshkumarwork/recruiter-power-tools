import { ModuleIcon } from './ModuleIcon';
import { ModulePlaceholder } from './ModulePlaceholder';

export function BooleanAssistModule() {
  return (
    <ModulePlaceholder
      featureKey="boolean-assist"
      icon={<ModuleIcon id="boolean-assist" className="w-5 h-5" />}
      accentTone="bg-sky-50 text-sky-600"
    />
  );
}
