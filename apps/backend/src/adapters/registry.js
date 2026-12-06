/**
 * [AYUSHMAN] Pluggable adapter registry. The worker only calls getAdapter(type) and
 * never needs to know how individual tools work.
 */
import { AdapterError, AdapterType, ErrorCode, assertAdapter } from '@assurance/shared';
import { PlaywrightAdapter } from './PlaywrightAdapter.js';
import { TrivyAdapter } from './TrivyAdapter.js';
import { ZapAdapter } from './ZapAdapter.js';
import { K6Adapter } from './K6Adapter.js';

const factories = new Map([
  [AdapterType.PLAYWRIGHT, () => new PlaywrightAdapter()],
  [AdapterType.TRIVY, () => new TrivyAdapter()],
  [AdapterType.ZAP, () => new ZapAdapter()],
  [AdapterType.K6, () => new K6Adapter()],
]);

/** Register (or override) an adapter factory — e.g. a ZAP or Nuclei adapter later. */
export function registerAdapter(type, factory) {
  if (typeof factory !== 'function') throw new TypeError('factory must be a function');
  factories.set(type, factory);
}

export function getAdapter(type) {
  const factory = factories.get(type);
  if (!factory) throw new AdapterError(`No adapter registered for type "${type}"`, { code: ErrorCode.ADAPTER_NOT_FOUND });
  return assertAdapter(factory());
}

export function listAdapters() {
  return [...factories.keys()];
}
