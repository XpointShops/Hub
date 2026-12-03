/* First-paint theme shared by catalog, locator and admin. No account data. */
(function (win) {
  'use strict';
  if (!win || !win.document || win.XPointTheme) return;
  var key = 'xpoint.ui.theme.v1', modes = ['system', 'light', 'dark'];
  var media = win.matchMedia ? win.matchMedia('(prefers-color-scheme: dark)') : { matches: false };
  var preference = 'system', resolved = '';
  try { var saved = win.localStorage.getItem(key); if (modes.indexOf(saved) !== -1) preference = saved; } catch (_) { /* Storage can be blocked. */ }
  function apply() {
    var next = preference === 'system' ? (media.matches ? 'dark' : 'light') : preference;
    win.document.documentElement.dataset.theme = next;
    win.document.documentElement.dataset.themePreference = preference;
    win.document.querySelectorAll('[data-theme-picker]').forEach(function (control) { control.value = preference; });
    win.document.querySelectorAll('[data-theme-light][data-theme-dark]').forEach(function (image) {
      image.src = next === 'dark' ? image.dataset.themeDark : image.dataset.themeLight;
    });
    var changed = resolved !== next; resolved = next; return changed;
  }
  function notify() { win.dispatchEvent(new win.CustomEvent('xpoint:theme', { detail: { preference: preference, resolved: resolved } })); }
  function setPreference(next) {
    if (modes.indexOf(next) === -1) return false;
    var changed = next !== preference; preference = next;
    try { win.localStorage.setItem(key, preference); } catch (_) { /* The current page still works. */ }
    if (apply() || changed) notify();
    return true;
  }
  apply(); // Blocking head script, before CSS: no bright first-paint flash.
  win.XPointTheme = Object.freeze({ get preference() { return preference; }, get resolved() { return resolved; }, setPreference: setPreference });
  function systemChanged() { if (preference === 'system' && apply()) notify(); }
  if (media.addEventListener) media.addEventListener('change', systemChanged);
  else if (media.addListener) media.addListener(systemChanged);
  win.addEventListener('storage', function (event) {
    if (event.key !== key && event.key !== null) return;
    preference = modes.indexOf(event.newValue) === -1 ? 'system' : event.newValue; apply(); notify();
  });
  win.document.addEventListener('change', function (event) {
    if (event.target && event.target.matches('[data-theme-picker]')) setPreference(event.target.value);
  });
  win.document.addEventListener('click', function (event) {
    win.document.querySelectorAll('details.theme-menu[open]').forEach(function (menu) {
      if (!menu.contains(event.target)) menu.removeAttribute('open');
    });
  });
  win.document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    win.document.querySelectorAll('details.theme-menu[open]').forEach(function (menu) {
      menu.removeAttribute('open'); menu.querySelector('summary').focus();
    });
  });
  function positionMenu(menu) {
    var panel = menu.querySelector('.theme-menu-popover'); if (!panel) return;
    panel.style.transform = '';
    var box = panel.getBoundingClientRect(), shift = 0;
    if (box.right > win.innerWidth - 12) shift = win.innerWidth - 12 - box.right;
    if (box.left + shift < 12) shift += 12 - box.left - shift;
    panel.style.transform = 'translateX(' + shift + 'px)';
  }
  win.document.addEventListener('toggle', function (event) {
    if (event.target.matches && event.target.matches('details.theme-menu[open]')) positionMenu(event.target);
  }, true);
  win.addEventListener('resize', function () { win.document.querySelectorAll('details.theme-menu[open]').forEach(positionMenu); });
  if (win.document.readyState === 'loading') win.document.addEventListener('DOMContentLoaded', apply, { once: true });
}(typeof window === 'undefined' ? null : window));
