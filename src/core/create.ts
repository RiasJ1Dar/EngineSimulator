import { ElectricEngine, InductionEngine } from './electric';
import { Engine } from './engine';
import { JetEngine } from './jet';
import { EngineSpec, isJet } from './spec';

export const createEngine = (spec: EngineSpec): Engine =>
  isJet(spec) ? new JetEngine(spec) : spec.layout === 'electric' ? (spec.cage ? new InductionEngine(spec) : new ElectricEngine(spec)) : new Engine(spec);
