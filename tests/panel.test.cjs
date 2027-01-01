const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const panel = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
const screenshots = fs.readFileSync(path.join(__dirname, '..', 'screenshots.js'), 'utf8');
function section(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `Missing section ${start}`);
  return source.slice(a, b);
}

test('unsupported performance entries are excluded from scoring', () => {
  const callbacks = {};
  class Observer {
    static supportedEntryTypes = ['event', 'paint', 'largest-contentful-paint'];
    constructor(callback) { this.callback = callback; }
    observe({ type }) { callbacks[type] = this.callback; }
  }
  const context = vm.createContext({ window: {}, PerformanceObserver: Observer, Map });
  vm.runInContext(section(panel, 'function installObservers()', 'function pagePerf()'), context);
  vm.runInContext('installObservers()', context);
  assert.equal(context.window.__adtObs.supported['layout-shift'], false);
  assert.equal(context.window.__adtObs.supported.longtask, false);
  assert.equal(context.window.__adtObs.supported.event, true);
  callbacks.event({ getEntries: () => [
    { interactionId: 7, duration: 80, name: 'pointerdown' },
    { interactionId: 7, duration: 120, name: 'click' },
    { interactionId: 14, duration: 40, name: 'click' },
  ] });
  assert.equal(context.window.__adtObs.interactions.size, 2);
  assert.equal(context.window.__adtObs.interactions.get(7).duration, 120);

  const document = { getElementsByTagName: () => [], querySelectorAll: () => [], images: [] };
  Object.assign(context, {
    document, location: { hostname: 'example.com' }, devicePixelRatio: 1, innerHeight: 800, URL,
    performance: { getEntriesByType: () => [] },
    C: (status, label, value, items) => ({ status, label, value, items }),
    grade: (v, good, poor) => v <= good ? 'ok' : v <= poor ? 'warn' : 'bad',
    ms: v => `${Math.round(v)} ms`, kb: v => String(v), it: () => ({}),
  });
  vm.runInContext(section(panel, 'function pagePerf()', 'function pageResp()'), context);
  const checks = vm.runInContext('pagePerf()[0][1]', context);
  assert.equal(checks.find(x => x.label.startsWith('CLS')).status, 'info');
  assert.equal(checks.find(x => x.label.startsWith('Long tasks')).status, 'info');
  assert.equal(checks.find(x => x.label.startsWith('INP')).value, '120 ms (click)');
});

test('comparison score is unchanged by browser-dependent measurements', () => {
  const context = vm.createContext({});
  vm.runInContext(section(panel, 'const comparisonExcluded', 'const scores ='), context);
  const score = vm.runInContext('scoreOf', context);
  const common = [{ status: 'ok', label: 'Meta viewport' }, { status: 'warn', label: 'Canonical' }];
  const chrome = [...common, { status: 'ok', label: 'CLS – przesunięcia układu' }, { status: 'bad', label: 'Rozmiar zasobów po kodowaniu' }];
  const firefox = [...common, { status: 'info', label: 'CLS – przesunięcia układu' }];
  assert.equal(score([['Test', chrome]]), 75);
  assert.equal(score([['Test', firefox]]), 75);
});

test('a scan finishing after navigation cannot restore old results', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const box = { innerHTML: '' };
  const context = vm.createContext({
    navCount: 0, lastResults: {}, scores: {}, SCANS: { perf: () => pending },
    $: () => box, renderScores: () => {}, renderChecks: () => {},
    cleanGroups: x => x, scoreOf: () => 100,
  });
  vm.runInContext(section(panel, 'const scanSequence', 'let fpsTimer'), context);
  const result = vm.runInContext('scan("perf")', context);
  context.navCount++;
  finish([['Test', []]]);
  assert.equal(await result, false);
  assert.equal(context.lastResults.perf, undefined);
  assert.equal(context.scores.perf, undefined);
});

test('network types match filter names for common Firefox MIME types', () => {
  const context = vm.createContext({});
  vm.runInContext(section(panel, 'function networkType(', 'function addNet('), context);
  const type = mime => context.networkType({ response: { content: { mimeType: mime } } });
  assert.equal(type('application/javascript; charset=utf-8'), 'script');
  assert.equal(type('text/css'), 'stylesheet');
  assert.equal(type('image/webp'), 'image');
  assert.equal(context.networkType({ _cause: { type: 'xmlhttprequest' } }), 'xhr');
});

test('missing resource timing entries make size and count informational', () => {
  const image = {
    complete: true, naturalWidth: 100, currentSrc: 'https://example.com/image.png',
    style: {}, getAttribute: () => null, getBoundingClientRect: () => ({ top: 0 }),
  };
  const context = vm.createContext({
    window: {}, URL, location: { href: 'https://example.com/', origin: 'https://example.com', hostname: 'example.com' },
    document: { baseURI: 'https://example.com/', images: [image], getElementsByTagName: () => [], querySelectorAll: () => [] },
    performance: { getEntriesByType: type => type === 'navigation' ? [{ encodedBodySize: 100 }] : [] },
    getComputedStyle: () => ({ aspectRatio: 'auto' }), devicePixelRatio: 1, innerHeight: 800,
    C: (status, label, value) => ({ status, label, value }), grade: () => 'ok',
    ms: String, kb: String, it: () => ({}),
  });
  vm.runInContext(section(panel, 'function pagePerf()', 'function pageResp()'), context);
  const checks = vm.runInContext('pagePerf()[1][1]', context);
  assert.equal(checks.find(x => x.label.startsWith('Rozmiar zasobów')).status, 'info');
  assert.equal(checks.find(x => x.label.startsWith('Wpisy zasobów')).status, 'info');
  const imageCheck = () => vm.runInContext('pagePerf()[2][1]', context).find(x => x.label.startsWith('Duże PNG/JPG'));
  assert.equal(imageCheck().status, 'info');
  context.performance.getEntriesByType = type => type === 'navigation' ? [{ encodedBodySize: 100 }] : [
    { name: image.currentSrc, initiatorType: 'other', encodedBodySize: 150000, duration: 10 },
  ];
  assert.equal(imageCheck().status, 'warn');
  assert.equal(imageCheck().value, '1');
  context.performance.getEntriesByType = type => type === 'navigation' ? [{ encodedBodySize: 100 }] : [
    { name: image.currentSrc, initiatorType: 'img', encodedBodySize: 0, duration: 10 },
  ];
  assert.equal(imageCheck().status, 'info');
});

test('visible capture refuses an inactive inspected tab', async () => {
  let captured = false;
  const context = vm.createContext({
    TAB_ID: 1, canCaptureVisible: () => true,
    chrome: { runtime: {}, tabs: {
      get: (id, done) => done({ active: false, windowId: 2 }),
      captureVisibleTab: () => { captured = true; },
    } },
  });
  vm.runInContext(section(screenshots, 'function tabCall(', '$("#shotView").onclick'), context);
  await assert.rejects(vm.runInContext('captureVisibleInspectedTab()', context), /Uaktywnij/);
  assert.equal(captured, false);
});
