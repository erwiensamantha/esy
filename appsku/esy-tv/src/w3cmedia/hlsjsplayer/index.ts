// @ts-nocheck
import { ensureVegaMediaPolyfills } from '../shakaplayer';

ensureVegaMediaPolyfills();

// Hls.js uses window.getComputedStyle in some caption/sizing paths on Vega
if (typeof global.window !== 'undefined' && !global.window.getComputedStyle) {
  global.window.getComputedStyle = () => global.gmedia;
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Hls = require('./dist/hls.min.js');

export default Hls?.default || Hls;
