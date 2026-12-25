import { ElectricEngine } from './electric';
import { Engine } from './engine';
import { JetEngine } from './jet';
import { EngineSpec, isJet } from './spec';

export const createEngine = (spec: EngineSpec): Engine =>
  isJet(spec) ? new JetEngine(spec) : spec.layout === 'electric' ? new ElectricEngine(spec) : new Engine(spec);
