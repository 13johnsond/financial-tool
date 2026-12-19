import './styles.css';
import './lock.css';
import { registerSW } from 'virtual:pwa-register';
import { DB } from './lib/db';
import { repoFromDb } from './modules/import-budget/repo';
import { runPrivacyCleanup } from './modules/import-budget/privacyCleanup';
import { h } from './lib/dom';
import { formatMoney } from './lib/money';
import type { AppContext, FeatureModule } from './lib/module';
import { homeView } from './views/home';
import { accountsView } from './views/accounts';
import { incomeView } from './views/income';
import { settingsView } from './views/settings';
import { moreView } from './views/more';
import { helpView } from './views/help';
import { syncView } from './views/sync';
import { categoriesView } from './views/categories';
import { featureModules } from './modules';
import { requestPersistence, isStandalone } from './lib/install';
import { applyTheme, watchSystemTheme } from './lib/theme';
import { lang, langPref, setLangPref, t } from './lib/i18n';
import { APP_NAME } from './lib/brand';
import { loadLock, saveLock, shouldRelock } from './lib/lock';
import { showLockScreen } from './views/lock';
import { newVersionReady, reloadIfReady } from './lib/updates';

const MAX_TABS = 5;

async function start() {
  const app = document.getElementById('app')!;
  document.documentElement.lang = lang();
  applyTheme();
  watchSystemTheme();
  // Name used when adding to the Home Screen.
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', APP_NAME);
  let db: DB;
  try {
    db = await DB.open();
  } catch (e) {
    app.replaceChildren(h('div', { class: 'fatal' }, h('h1', {}, t('Storage unavailable')),
      h('p', {}, t('This browser is blocking on-device storage (private browsing can do this). Open the app in a normal Safari or Chrome window.')),
      h('p', { class: 'muted small' }, String((e as Error)?.message ?? e))));
    return;
  }

  // App lock: nothing with financial data is drawn until the passcode is entered.
  const eraseEverything = async () => {
    await db.eraseAll();
    const keepLang = langPref();
    localStorage.clear();
    setLangPref(keepLang);
    saveLock(null);
  };
  const initialLock = loadLock();
  if (initialLock) await showLockScreen(initialLock, eraseEverything);
  // Data saved by older versions: remove personal details (names, ID numbers, full account numbers).
  try { await runPrivacyCleanup(repoFromDb(db)); } catch (e) { console.error(e); }
  await db.settings(); // loads the budget month start day used by the Budget screen
  if (!(await db.getSetting<string | null>('firstUseAt', null))) await db.setSetting('firstUseAt', new Date().toISOString());

  const modTabs = featureModules.filter((m) => m.placement === 'tab');
  const tabs: FeatureModule[] = [homeView, accountsView, incomeView, ...modTabs].slice(0, MAX_TABS - 1);
  const overflow = [...[homeView, accountsView, incomeView, ...modTabs].slice(MAX_TABS - 1)];
  const moreItems = () => [...overflow, ...featureModules.filter((m) => m.placement === 'more'), syncView, settingsView, helpView];
  const more = moreView(moreItems);
  tabs.push(more);
  // categoriesView is opened from Settings and Budget, so it has a route but no place in the menus.
  const all = new Map<string, FeatureModule>([...tabs, ...moreItems(), categoriesView].map((m) => [m.id, m]));

  const main = h('main', { id: 'view', tabindex: -1 });
  const toastEl = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
  const nav = h('nav', { class: 'tabbar', 'aria-label': t('Main') }, tabs.map((t) =>
    h('a', { href: `#/${t.id}`, 'data-id': t.id }, h('span', { class: 'tab-icon', 'aria-hidden': 'true' }, t.icon), h('span', {}, t.title))));
  app.replaceChildren(main, nav, toastEl);

  let toastTimer = 0;
  const ctx: AppContext = {
    db,
    toast(msg) {
      toastEl.textContent = msg;
      toastEl.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2600);
    },
    go(id) {
      if (location.hash === `#/${id}`) void route(); else location.hash = `#/${id}`;
    },
    money: (c, cur = 'USD') => formatMoney(c, cur),
  };

  let cleanup: void | (() => void);
  let seq = 0;
  async function route() {
    const id = location.hash.replace(/^#\/?/, '') || 'home';
    const mod = all.get(id) ?? homeView;
    const my = ++seq;
    if (typeof cleanup === 'function') cleanup();
    cleanup = undefined;
    const tabId = tabs.some((t) => t.id === mod.id) ? mod.id : 'more';
    nav.querySelectorAll('a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.id === tabId));
    const root = h('div', { class: 'view' });
    try {
      const c = await mod.render(root, ctx);
      if (my !== seq) { if (typeof c === 'function') c(); return; }
      cleanup = c;
    } catch (e) {
      console.error(e);
      root.replaceChildren(h('div', { class: 'card' }, h('h2', {}, t('Something went wrong')), h('p', { class: 'small' }, String((e as Error)?.message ?? e))));
    }
    if (my !== seq) return;
    main.replaceChildren(root);
    document.title = `${mod.title} · ${APP_NAME}`;
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', () => { reloadIfReady(); void route(); });
  await route();

  // Lock again after the app has been in the background (Settings > App lock > Lock after).
  let hiddenAt: number | null = null;
  let locking = false;
  document.addEventListener('visibilitychange', async () => {
    const cfg = loadLock();
    if (document.visibilityState === 'hidden') {
      if (cfg) { hiddenAt = Date.now(); document.body.classList.add('privacy-cover'); }
      return;
    }
    if (locking) return;
    if (shouldRelock(cfg, hiddenAt, Date.now())) {
      locking = true;
      if (typeof cleanup === 'function') cleanup();
      cleanup = undefined;
      seq++;
      main.replaceChildren();
      document.querySelectorAll('.sheet-wrap').forEach((el) => el.remove());
      document.body.classList.remove('privacy-cover');
      await showLockScreen(cfg!, eraseEverything);
      locking = false;
      await route();
    }
    hiddenAt = null;
    document.body.classList.remove('privacy-cover');
  });

  if (isStandalone()) void requestPersistence();

  registerSW({
    immediate: true,
    onNeedRefresh() {},
    // A new version is active: reload to use it, but never in the middle of an unsaved import review
    // or form (that used to happen when the iPhone app was reopened while an update was waiting).
    onNeedReload() { newVersionReady(); },
    onOfflineReady() { ctx.toast(t('Ready to work offline')); },
    // An app on the iPhone Home Screen is often resumed, not restarted, so it would only look for
    // updates after being closed from the app switcher. Check again whenever it comes back to the
    // screen (at most every 10 minutes) and every hour while open. A new version then loads by itself
    // once nothing unsaved is on screen.
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      let last = Date.now();
      const check = () => {
        if (!navigator.onLine || Date.now() - last < 10 * 60_000) return;
        last = Date.now();
        reg.update().catch(() => {});
      };
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      setInterval(() => { last = 0; check(); }, 60 * 60_000);
    },
  });
}

void start();
