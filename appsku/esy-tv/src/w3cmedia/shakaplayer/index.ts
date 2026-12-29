// @ts-nocheck
// Ensure browser-like globals exist before Amazon's Vega W3CMedia polyfills run on Hermes.
if (typeof global.window === 'undefined') {
  global.window = global;
}
if (typeof global.self === 'undefined') {
  global.self = global;
}
if (typeof global.navigator === 'undefined') {
  global.navigator = {};
}
if (typeof global.location === 'undefined') {
  global.location = {
    href: 'https://localhost/',
    protocol: 'https:',
    host: 'localhost',
    hostname: 'localhost',
    port: '',
    origin: 'https://localhost',
    pathname: '/',
    search: '',
    hash: '',
  };
}
if (typeof global.window.location === 'undefined') {
  global.window.location = global.location;
}
if (typeof global.self.location === 'undefined') {
  global.self.location = global.location;
}
if (typeof global.performance === 'undefined' || typeof global.performance.now !== 'function') {
  global.performance = { now: () => Date.now() };
}
if (typeof global.window.performance === 'undefined') {
  global.window.performance = global.performance;
}
if (typeof global.DOMException === 'undefined') {
  global.DOMException = class DOMException extends Error {
    constructor(message?: string, name = 'DOMException') {
      super(message);
      this.name = name;
    }
  };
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

  // Hls.js checks `media instanceof HTMLVideoElement` and `window.getComputedStyle`
  if (typeof global.HTMLVideoElement === 'undefined' && typeof global.HTMLMediaElement !== 'undefined') {
    global.HTMLVideoElement = global.HTMLMediaElement;
  }
  if (typeof global.window.HTMLVideoElement === 'undefined' && typeof global.HTMLVideoElement !== 'undefined') {
    global.window.HTMLVideoElement = global.HTMLVideoElement;
  }
  if (typeof global.window.getComputedStyle !== 'function') {
    global.window.getComputedStyle = () => global.gmedia;
  }
  polyfillsInstalled = true;
}

ensureVegaMediaPolyfills();

// Load Shaka Player AFTER polyfills are installed so feature detection sees Vega's W3C Media globals.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const shaka = require('./dist/shaka-player.compiled');

export default shaka;
