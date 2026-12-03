import type {RekapApi} from './common/bridge';

// `window.rekap` is typed in common/bridge.ts; this makes the same object reachable as `globalThis.rekap`,
// which is what the linter rewrites `window.rekap` to.
declare global {
  // eslint-disable-next-line no-var
  var rekap: RekapApi;
}
