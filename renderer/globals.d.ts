import type {KapApi} from './common/bridge';

// `window.kap` is typed in common/bridge.ts; this makes the same object reachable as `globalThis.kap`,
// which is what the linter rewrites `window.kap` to.
declare global {
  // eslint-disable-next-line no-var
  var kap: KapApi;
}
