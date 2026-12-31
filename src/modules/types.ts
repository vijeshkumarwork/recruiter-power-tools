import type { ComponentType } from 'react';
import type { FeatureKey } from '../data/content';

export type ModuleId = 'home' | FeatureKey;

export interface ModuleViewProps {
  username: string;
  isAdmin?: boolean;
  onNavigateModule: (id: ModuleId) => void;
}

export interface ModuleDefinition {
  id: ModuleId;
  order: number;
  title: string;
  subtitle?: string;
  section?: string;
  status: 'active' | 'planned';
  accentTone: string;
  component: ComponentType<ModuleViewProps>;
}
