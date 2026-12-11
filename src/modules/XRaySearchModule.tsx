import { ModuleIcon } from './ModuleIcon';
import { ModulePlaceholder } from './ModulePlaceholder';

export function XRaySearchModule() {
  return (
    <ModulePlaceholder
      featureKey="xray-search"
      icon={<ModuleIcon id="xray-search" className="w-5 h-5" />}
      accentTone="bg-teal-50 text-teal-600"
    />
  );
}
