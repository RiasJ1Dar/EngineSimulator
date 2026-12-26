/** What an engine's figures are called and measured in: a jet has thrust, a ramjet an airspeed. */
import { EngineSpec, displacement, hasCycle, isExternal, isJet } from '../core/spec';
import { Key, t } from './i18n';

export const speedUnit = (s: EngineSpec): string => t(s.layout === 'pulsejet' ? 'pulses' : s.layout === 'ramjet' ? 'kmh' : 'rpm');
export const pullName = (s: EngineSpec): Key => (isJet(s) ? 'thrust' : 'torque');
/** Ship engines turn with millions of newton metres: those read better in thousands. */
const giant = (s: EngineSpec): boolean => hasCycle(s) && displacement(s) > 5000;
export const pullUnit = (s: EngineSpec): string => t(isJet(s) ? 'kn' : giant(s) ? 'knm' : 'nm');
export const pullFactor = (s: EngineSpec): number => (giant(s) ? 0.001 : 1);
/** Small engines need decimals. */
export const digits = (max: number): number => (max < 10 ? 1 : 0);
export const airName = (s: EngineSpec): string =>
  isJet(s) ? t('gasHeat') : s.layout === 'electric' ? t('current') : `${t('bar')}, ${t(isExternal(s) ? (s.fuel === 'steam' ? 'boiler' : 'inside') : s.boost ? 'boost' : 'vacuum').toLowerCase()}`;
