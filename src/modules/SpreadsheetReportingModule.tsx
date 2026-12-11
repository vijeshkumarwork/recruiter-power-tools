import { ModuleIcon } from './ModuleIcon';
import { ModulePlaceholder } from './ModulePlaceholder';

export function SpreadsheetReportingModule() {
  return (
    <ModulePlaceholder
      featureKey="spreadsheet-reporting"
      icon={<ModuleIcon id="spreadsheet-reporting" className="w-5 h-5" />}
      accentTone="bg-emerald-50 text-emerald-600"
    />
  );
}
