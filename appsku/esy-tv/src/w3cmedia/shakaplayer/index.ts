// @ts-nocheck
// Ensure browser-like globals exist before Amazon's Vega W3CMedia polyfills run on Hermes.
if (typeof global.window === 'undefined') {
  global.window = global;
}
if (typeof global.navigator === 'undefined') {
  global.navigator = {};
}

import Document from '../polyfills/DocumentPolyfill';
import DOMParserPolyfill from '../polyfills/DOMParserPolyfill';
import Element from '../polyfills/ElementPolyfill';
import MiscPolyfill from '../polyfills/MiscPolyfill';
import TextDecoderPolyfill from '../polyfills/TextDecoderPolyfill';
import W3CMediaPolyfill from '../polyfills/W3CMediaPolyfill';

let polyfillsInstalled = false;

export function ensureVegaMediaPolyfills() {
  if (polyfillsInstalled) {
    return;
  }
  Document.install();
  Element.install();
  TextDecoderPolyfill.install();
  W3CMediaPolyfill.install();
  MiscPolyfill.install();
  DOMParserPolyfill.install();
  polyfillsInstalled = true;
}

ensureVegaMediaPolyfills();

// Load Shaka Player AFTER polyfills are installed so feature detection sees Vega's W3C Media globals.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const shaka = require('./dist/shaka-player.compiled');

export default shaka;
