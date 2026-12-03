import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../../ui/theme.js', import.meta.url), 'utf8');
const key = 'xpoint.ui.theme.v1';
function boot({ saved, dark = false, blocked = false } = {}) {
  const storage = new Map(saved === undefined ? [] : [[key, saved]]), events = new Map(), controls = [{ value: '' }];
  const media = { matches: dark, addEventListener: (_, fn) => { media.change = fn; } };
  const document = { documentElement: { dataset: {} }, readyState: 'complete', querySelectorAll: selector => selector === '[data-theme-picker]' ? controls : [], addEventListener() {} };
  const win = { document, matchMedia: () => media, localStorage: {
    getItem: k => { if (blocked) throw new Error('Storage blocked'); return storage.get(k) ?? null; },
    setItem: (k, v) => { if (blocked) throw new Error('Storage blocked'); storage.set(k, v); },
  }, addEventListener: (name, fn) => events.set(name, fn), dispatchEvent() {}, CustomEvent: class { constructor(type, data) { this.type = type; this.detail = data.detail; } } };
  vm.runInNewContext(source, { window: win });
  return { win, media, storage, events, controls };
}
test('default follows device and reacts to device changes without storing account data', () => {
  const { win, media, storage } = boot({ dark: true });
  assert.equal(win.XPointTheme.preference, 'system'); assert.equal(win.document.documentElement.dataset.theme, 'dark');
  media.matches = false; media.change(); assert.equal(win.document.documentElement.dataset.theme, 'light');
  assert.equal(storage.size, 0);
});
for (const saved of ['light', 'dark']) test(`explicit ${saved} survives boot and overrides device`, () => {
  const { win, media, storage } = boot({ saved, dark: saved === 'light' });
  assert.equal(win.XPointTheme.resolved, saved);
  media.matches = !media.matches; media.change(); assert.equal(win.XPointTheme.resolved, saved);
  win.XPointTheme.setPreference('system'); assert.equal(win.XPointTheme.resolved, media.matches ? 'dark' : 'light');
  assert.equal(storage.get(key), 'system');
});
test('blocked storage does not break appearance changes or initialization', () => {
  const { win } = boot({ blocked: true, dark: true });
  assert.equal(win.XPointTheme.resolved, 'dark');
  assert.equal(win.XPointTheme.setPreference('light'), true); assert.equal(win.XPointTheme.resolved, 'light');
});
test('invalid values fail closed and same-origin tabs synchronize preference', () => {
  const { win, events, controls } = boot({ saved: '__proto__' });
  assert.equal(win.XPointTheme.preference, 'system');
  assert.equal(win.XPointTheme.setPreference('javascript:alert(1)'), false);
  events.get('storage')({ key, newValue: 'dark' }); assert.equal(win.XPointTheme.resolved, 'dark'); assert.equal(controls[0].value, 'dark');
  events.get('storage')({ key: 'unrelated', newValue: 'light' }); assert.equal(win.XPointTheme.resolved, 'dark');
  events.get('storage')({ key: null, newValue: null }); assert.equal(win.XPointTheme.preference, 'system');
});
test('loading the bootstrap twice reuses one controller', () => {
  const { win } = boot(); const first = win.XPointTheme;
  vm.runInNewContext(source, { window: win }); assert.equal(win.XPointTheme, first);
});
