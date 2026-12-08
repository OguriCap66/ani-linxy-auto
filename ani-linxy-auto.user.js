// ==UserScript==
// @name         四万分之一 自动领包 / 开爆
// @name:en      Ani Linxy Auto Claim & Open
// @namespace    https://ani.linxy.dev/
// @version      1.0.2
// @description  在 ani.linxy.dev 上自动领取市场卡包、基础包、黄金名人包和宝箱，并自动开包翻卡。1.0.2：优先全开时若只剩 1 包仍单开。
// @author       自动抽卡
// @license      MIT
// @homepageURL  https://github.com/OguriCap66/ani-linxy-auto
// @supportURL   https://github.com/OguriCap66/ani-linxy-auto/issues
// @updateURL    https://raw.githubusercontent.com/OguriCap66/ani-linxy-auto/main/ani-linxy-auto.user.js
// @downloadURL  https://raw.githubusercontent.com/OguriCap66/ani-linxy-auto/main/ani-linxy-auto.user.js
// @match        *://ani.linxy.dev/*
// @match        *://*.ani.linxy.dev/*
// @run-at       document-start
// @all-frames   true
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const SAVE_KEY = 'anime-archive-1';
  const CLAIM_KEY = 'ani.linxy:auto:claim';
  const OPEN_KEY = 'ani.linxy:auto:open';
  const KEEP_GOLD_KEY = 'ani.linxy:auto:keep-gold-famous';
  const PREFER_ALL_OPEN_KEY = 'ani.linxy:auto:prefer-all-open';
  const ALL_OPEN_MIN_STARDUST = 5;
  const UI_COLLAPSED_KEY = 'ani.linxy:auto:ui-collapsed';
  const KEEPALIVE_HINT = '点「后台保活」会弹出小窗；开着小窗时可切到后台继续领包开包。关掉小窗就会停止保活。';
  const ACTION_GAP_MS = 480;
  const TICK_MS = 400;
  const STUCK_MS = 18000;
  const RECOVER_RETRY_MS = 9000;
  const LOG = '[四万分之一自动]';

  const I_KNOW_RE = /^(I Know|我知道了|知道了)$/i;
  const CLOSE_RE = /^(Close|关闭|關閉)$/i;
  const OK_RE = /^(OK|Okay|确定|確定|好的|继续|繼續|Continue|Got it|了解|确认|確認|太棒了！?)$/i;
  const SKIP_DIALOG_RE = /礼品码|禮物碼|Gift Code|礼物|禮物|Redeem|兑换|兌換|导入存档|导出存档|存档数据|Data|Import|Export|你的名字|前世回忆|同名之缘/i;

  let claimOn = readFlag(CLAIM_KEY, true);
  let openOn = readFlag(OPEN_KEY, true);
  let keepGoldFamous = readFlag(KEEP_GOLD_KEY, true);
  let preferAllOpen = readFlag(PREFER_ALL_OPEN_KEY, false);
  let lastActionAt = 0;
  let statusText = '已就绪';
  let pipWin = null;
  let pipTimer = null;
  let pipVideo = null;
  let stoppingKeepAlive = false;
  let visibilitySpoofOn = false;
  let allowSyntheticVisibility = false;
  let realHidden = Boolean(typeof document !== 'undefined' && document.hidden);
  let rafProxyActive = false;
  let visibilityHookTarget = null;
  let origHiddenDesc = null;
  let origVisibilityStateDesc = null;
  let origHiddenGet = null;
  let origVisibilityStateGet = null;
  let visibilityCaptureBound = false;
  let nativeRequestAnimationFrame = window.requestAnimationFrame.bind(window);
  let nativeCancelAnimationFrame = window.cancelAnimationFrame.bind(window);
  let nativeWebkitRAF = typeof window.webkitRequestAnimationFrame === 'function'
    ? window.webkitRequestAnimationFrame.bind(window)
    : null;
  let nativeWebkitCAF = typeof window.webkitCancelAnimationFrame === 'function'
    ? window.webkitCancelAnimationFrame.bind(window)
    : (typeof window.webkitCancelRequestAnimationFrame === 'function'
      ? window.webkitCancelRequestAnimationFrame.bind(window)
      : null);
  const RAF_ID_BASE = 0x72000000;
  let nextRafId = RAF_ID_BASE;
  const pendingRafs = new Map();
  let rafWorker = null;
  let rafWorkerUrl = null;
  let dismissKey = '';
  let dismissHits = 0;
  let lastProgressAt = 0;
  let lastProgressSnap = '';
  let lastRecoverAt = 0;

  function readFlag(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return fallback;
      return raw === '1' || raw === 'true';
    } catch {
      return fallback;
    }
  }

  function writeFlag(key, value) {
    try { localStorage.setItem(key, value ? '1' : '0'); } catch { /* ignore */ }
  }

  function readSave() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      return data && typeof data === 'object' ? data : null;
    } catch {
      return null;
    }
  }

  function norm(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function isOnScreen(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isVisible(el) {
    return isOnScreen(el);
  }

  function isEnabled(el) {
    return Boolean(
      el &&
      !el.disabled &&
      el.getAttribute('aria-disabled') !== 'true' &&
      !el.hasAttribute('disabled')
    );
  }

  function isOurWidget(el) {
    return Boolean(el && el.closest && el.closest('#ani-auto-widget, #ani-auto-style'));
  }

  function labelsOf(el) {
    return [...new Set([
      norm(el.getAttribute && el.getAttribute('aria-label')),
      norm(el.getAttribute && el.getAttribute('title')),
      norm(el.innerText),
      norm(el.textContent),
    ].filter(Boolean))];
  }

  function labelOf(el) {
    return labelsOf(el)[0] || '';
  }

  function matchLabel(el, regex) {
    return labelsOf(el).some((text) => regex.test(text));
  }

  function clickableRoot(el) {
    if (!el) return null;
    let node = el;
    while (node && node !== document.documentElement && node !== document.body) {
      if (isOurWidget(node)) return null;
      const tag = node.tagName;
      if ((/^(BUTTON|A)$/.test(tag) || (node.getAttribute && node.getAttribute('role') === 'button')) && isEnabled(node)) {
        return node;
      }
      node = node.parentElement;
    }
    return isEnabled(el) ? el : null;
  }

  function fireClick(el, clientX, clientY) {
    const opts = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX,
      clientY,
      screenX: clientX,
      screenY: clientY,
      pointerId: 1,
      pointerType: 'mouse',
      buttons: 1,
      button: 0,
      isPrimary: true,
      detail: 1,
    };
    for (const [Ctor, type] of [
      [PointerEvent, 'pointerdown'],
      [MouseEvent, 'mousedown'],
      [PointerEvent, 'pointerup'],
      [MouseEvent, 'mouseup'],
      [MouseEvent, 'click'],
    ]) {
      try { el.dispatchEvent(new Ctor(type, opts)); } catch { /* ignore */ }
    }
    if (typeof el.click === 'function') {
      try { el.click(); } catch { /* ignore */ }
    }
  }

  function robustClick(el) {
    if (!el) return false;
    const target = clickableRoot(el) || el;
    const rect = target.getBoundingClientRect();
    const x = rect.left + Math.max(rect.width / 2, 1);
    const y = rect.top + Math.max(rect.height / 2, 1);
    let top = null;
    try { top = document.elementFromPoint(x, y); } catch { /* ignore */ }
    fireClick(target, x, y);
    if (top && top !== target && !isOurWidget(top) && !target.contains(top)) fireClick(top, x, y);
    return true;
  }

  function visibleButtons(root = document) {
    return [...root.querySelectorAll('button, a, [role="button"], [type="button"]')]
      .filter((btn) => isOnScreen(btn) && !isOurWidget(btn));
  }

  function currentScreen() {
    return String((document.body && document.body.dataset && document.body.dataset.screen) || '');
  }

  function byId(id) {
    return document.getElementById(id);
  }

  function packKind(key) {
    return String(key || '').split(':')[0];
  }

  function isNamePackKey(key) {
    const kind = packKind(key);
    return kind === 'past' || kind === 'namesake';
  }

  function isGoldFamousKey(key) {
    return /^goldFamous$/i.test(packKind(key));
  }

  function shouldSkipOpenKey(key) {
    if (!key) return true;
    if (isNamePackKey(key)) return true;
    if (keepGoldFamous && isGoldFamousKey(key)) return true;
    return false;
  }

  function packInventory(save) {
    const packs = (save && save.packs && typeof save.packs === 'object') ? save.packs : {};
    return Object.entries(packs)
      .filter(([, n]) => Number(n) > 0)
      .map(([key, n]) => ({ key, count: Number(n) }));
  }

  function openableInventory(save) {
    return packInventory(save).filter((item) => !shouldSkipOpenKey(item.key));
  }

  function reservedGoldCount(save) {
    if (!keepGoldFamous) return 0;
    return packInventory(save)
      .filter((item) => isGoldFamousKey(item.key))
      .reduce((sum, item) => sum + item.count, 0);
  }

  function currentPackKey(save) {
    if (save && typeof save.currentPack === 'string' && save.currentPack) return save.currentPack;
    const pouch = byId('pouch');
    if (pouch && pouch.dataset && pouch.dataset.pack) return pouch.dataset.pack;
    return '';
  }

  function marketClaimButtons() {
    const root = byId('marketView') || document;
    return [...root.querySelectorAll('button.claim[data-claim], button.claim[data-base], button.claim[data-free]')]
      .filter((btn) => isEnabled(btn) && isOnScreen(btn) && !btn.hasAttribute('data-shop') && !btn.hasAttribute('data-gift'));
  }

  function marketBadgePresent() {
    const badge = document.querySelector('#marketButton .entry-badge');
    if (!badge) return false;
    if (badge.hidden) return false;
    const text = norm(badge.textContent);
    if (!text) return isOnScreen(badge);
    if (/^0+$/.test(text)) return false;
    return true;
  }

  function hasMarketClaimable() {
    if (marketClaimButtons().length) return true;
    if (marketBadgePresent()) return true;
    return false;
  }

  function dialogLooksDangerous(root) {
    if (!root) return true;
    if (root.querySelector('#pastInput, [data-past], [data-gift], [data-data], [data-share], textarea.gift-input, #giftInput, #giftFile')) {
      return true;
    }
    const text = norm(root.innerText || root.textContent);
    return SKIP_DIALOG_RE.test(text);
  }

  function isSafeDismissTarget(el) {
    if (!el || isOurWidget(el)) return false;
    if (el.closest && el.closest('#giftButton, [data-gift], [data-shop], [data-data], [data-share], [data-past], [data-all-go], #pastInput')) {
      return false;
    }
    const dialog = el.closest && el.closest('#dialog, #levelDialog, dialog, [role="dialog"], [role="alertdialog"]');
    if (dialog && dialogLooksDangerous(dialog) && !el.id?.startsWith('levelDialog')) return false;
    return true;
  }

  function dismissTargetKey(el) {
    if (!el) return '';
    const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0 };
    return [el.id || el.tagName, labelOf(el), Math.round(rect.left), Math.round(rect.top), currentScreen()].join('|');
  }

  function dismissLooping(el) {
    const key = dismissTargetKey(el);
    if (key && key === dismissKey) dismissHits += 1;
    else {
      dismissKey = key;
      dismissHits = 1;
    }
    return dismissHits >= 3;
  }

  function tryDismiss(el) {
    if (!el || !isSafeDismissTarget(el) || !isEnabled(el)) return false;
    if (dismissLooping(el)) return false;
    return robustClick(el);
  }

  function dismissAction(regex, root = document) {
    const controls = visibleButtons(root).filter((el) => isEnabled(el) && matchLabel(el, regex) && isSafeDismissTarget(el));
    if (controls.length) return clickableRoot(controls[0]) || controls[0];
    return null;
  }

  function dismissLevelDialog() {
    const level = byId('levelDialog');
    if (!level || level.hidden) return false;
    const ok = byId('levelDialogOk');
    if (ok && isEnabled(ok) && isOnScreen(ok)) return tryDismiss(ok);
    return false;
  }

  function dismissDialogs() {
    if (dismissLevelDialog()) return true;
    const dialog = byId('dialog');
    if (!dialog || !dialog.open) return false;
    if (dialogLooksDangerous(dialog)) return false;
    const know = dismissAction(I_KNOW_RE, dialog);
    if (know && tryDismiss(know)) return true;
    const ok = dismissAction(OK_RE, dialog);
    if (ok && tryDismiss(ok)) return true;
    const close = dismissAction(CLOSE_RE, dialog);
    if (close && tryDismiss(close)) return true;
    return false;
  }

  function isBusy() {
    const screen = currentScreen();
    if (screen === 'result' || screen === 'grid') return true;
    const pouch = byId('pouch');
    if (pouch && pouch.getAttribute('aria-busy') === 'true') return true;
    if (document.body && document.body.classList.contains('chest-collecting')) return true;
    const stage = byId('stage');
    if (stage && (stage.classList.contains('opening') || stage.classList.contains('swapping'))) return true;
    const level = byId('levelDialog');
    if (level && !level.hidden) return true;
    const dialog = byId('dialog');
    if (dialog && dialog.open) return true;
    return false;
  }

  function hasPacksToOpen(save) {
    const screen = currentScreen();
    if (screen === 'result' || screen === 'grid') return true;
    if (save && save.pending) {
      const pendingPack = save.pending.pack || '';
      if (!shouldSkipOpenKey(pendingPack)) return true;
    }
    return openableInventory(save).length > 0;
  }

  function isOffPath() {
    const screen = currentScreen();
    return screen === 'binder' || screen === 'trophy';
  }

  function goMarket() {
    const btn = byId('marketButton');
    if (!btn || btn.hidden) return false;
    return robustClick(btn);
  }

  function goHome() {
    const btn = byId('homeButton');
    if (!btn) return false;
    return robustClick(btn);
  }

  function claimOneMarket() {
    const buttons = marketClaimButtons();
    if (!buttons.length) return false;
    // Prefer free gold / base first, then rotating shelf.
    const free = buttons.find((b) => 'free' in b.dataset);
    if (free) return robustClick(free);
    const base = buttons.find((b) => 'base' in b.dataset);
    if (base) return robustClick(base);
    return robustClick(buttons[0]);
  }

  function claimChest() {
    if (currentScreen() !== 'home') return false;
    if (isBusy()) return false;
    const chest = byId('levelChest');
    if (!chest || !chest.classList.contains('has')) return false;
    if (chest.getAttribute('aria-busy') === 'true') return false;
    if (!isEnabled(chest) || !isOnScreen(chest)) return false;
    return robustClick(chest);
  }

  function trayPackButtons() {
    const tray = byId('tray');
    if (!tray) return [];
    return [...tray.querySelectorAll('button.tray-pack[data-pack]')]
      .filter((btn) => isOnScreen(btn) && isEnabled(btn));
  }

  function selectOpenableTrayPack(save) {
    const current = currentPackKey(save);
    if (current && !shouldSkipOpenKey(current)) return false;
    const candidates = trayPackButtons().filter((btn) => !shouldSkipOpenKey(btn.dataset.pack));
    if (!candidates.length) return false;
    return robustClick(candidates[0]);
  }

  function stardustBalance(save) {
    const n = save && save.stardust;
    return Number.isFinite(n) ? Math.max(0, Number(n)) : 0;
  }

  function openablePackCount(save) {
    return openableInventory(save).reduce((sum, item) => sum + item.count, 0);
  }

  // 全开：开着「优先全开」、开包开着、星辰 ≥ 5、可开包 ≥ 2，且没有要保留的黄金名人包时才用。
  function canPreferAllOpen(save) {
    if (!preferAllOpen || !openOn) return false;
    if (stardustBalance(save) < ALL_OPEN_MIN_STARDUST) return false;
    // 只有 1 包时全开没意义，强制单开
    if (openablePackCount(save) < 2) return false;
    // 保留黄金名人包时全开会把保留包也开掉 → 禁止
    if (keepGoldFamous && reservedGoldCount(save) > 0) return false;
    return true;
  }

  // 游戏的「全开」确认弹窗：#dialog 标题为「全开」，确认按钮 [data-all-go]。
  function allOpenDialog() {
    const dialog = byId('dialog');
    if (!dialog || !dialog.open) return null;
    const title = norm(byId('dialogTitle') && byId('dialogTitle').textContent);
    if (title !== '全开' && !dialog.querySelector('[data-all-go]')) return null;
    return dialog;
  }

  function allOpenGoButton(dialog) {
    if (!dialog) return null;
    return [...dialog.querySelectorAll('[data-all-go]')]
      .find((btn) => isEnabled(btn) && isOnScreen(btn) && !btn.hidden) || null;
  }

  // 处理全开确认弹窗。返回 true 表示本轮已动作。
  function confirmAllOpenDialog(save) {
    const dialog = allOpenDialog();
    if (!dialog) return false;
    if (!preferAllOpen || !openOn) return false; // 用户自己点开的全开弹窗，不插手
    const go = allOpenGoButton(dialog);
    if (go) {
      if (!canPreferAllOpen(save)) return false; // 有确认按钮但条件不满足：不点，留给用户
      statusText = '正在确认全开';
      return robustClick(go);
    }
    // 没有确认按钮（星辰不够开）：关掉弹窗改单开
    try { dialog.close(); } catch { /* ignore */ }
    if (dialog.open) return false;
    statusText = '全开不可用，改单开';
    return true;
  }

  function tryPreferAllOpen(save) {
    if (currentScreen() !== 'home') return false;
    if (!canPreferAllOpen(save)) return false;
    if (document.body && document.body.classList.contains('chest-collecting')) return false;
    const allOpen = byId('allOpen');
    if (!allOpen || allOpen.hidden || !isEnabled(allOpen) || !isOnScreen(allOpen)) return false;
    statusText = '正在全开';
    return robustClick(allOpen);
  }

  function progressOpen(save) {
    const screen = currentScreen();

    if (confirmAllOpenDialog(save)) return true;

    if (screen === 'result') {
      const again = byId('againButton');
      if (again && isEnabled(again) && isOnScreen(again)) {
        statusText = '正在收卡 / 下一包';
        return robustClick(again);
      }
      return false;
    }

    if (screen === 'grid') {
      const skip = byId('tenSkip');
      if (skip && !skip.hidden && isEnabled(skip) && isOnScreen(skip)) {
        statusText = '正在跳过十连动画';
        return robustClick(skip);
      }
      const back = byId('tenBack');
      if (back && isEnabled(back) && isOnScreen(back)) {
        // When tenSkip is hidden, phase is done — go back. Never click tenAgain (may cost 星辰).
        statusText = '十连结束，返回主页';
        return robustClick(back);
      }
      return false;
    }

    if (screen !== 'home') return false;
    if (document.body && document.body.classList.contains('chest-collecting')) return false;

    if (tryPreferAllOpen(save)) return true;

    if (selectOpenableTrayPack(save)) {
      statusText = keepGoldFamous ? '已跳过保留包，改开其他包' : '正在切换卡包';
      return true;
    }

    const current = currentPackKey(save);
    if (shouldSkipOpenKey(current)) {
      if (openableInventory(save).length > 0) {
        statusText = '准备切换可开卡包';
        return false;
      }
      const reserved = reservedGoldCount(save);
      statusText = reserved > 0
        ? `已保留黄金名人包 ×${reserved}，暂无其他可开的包`
        : '暂无可自动开的包（已跳过名字包）';
      return false;
    }

    const pouch = byId('pouch');
    if (pouch && isEnabled(pouch) && isOnScreen(pouch) && pouch.getAttribute('aria-busy') !== 'true') {
      statusText = '正在开包';
      return robustClick(pouch);
    }
    return false;
  }

  function nextWaitMessage(save) {
    const reserved = reservedGoldCount(save);
    const reservedNote = keepGoldFamous && reserved > 0 ? `，已保留黄金名人包 ×${reserved}` : '';
    if (hasMarketClaimable()) return '市场有可领取卡包' + reservedNote;
    if (hasPacksToOpen(save)) return '有可开卡包' + reservedNote;
    return '暂无可领，也没有可开的包' + reservedNote;
  }

  function progressSnapshot(save) {
    const packs = packInventory(save).map((p) => p.key + ':' + p.count).sort().join(',');
    const chest = save && save.chests != null ? String(save.chests) : '0';
    const claimCount = marketClaimButtons().length;
    const badge = marketBadgePresent() ? '1' : '0';
    const pouchBusy = (byId('pouch') && byId('pouch').getAttribute('aria-busy') === 'true') ? '1' : '0';
    const levelOpen = (byId('levelDialog') && !byId('levelDialog').hidden) ? '1' : '0';
    const dialogOpen = (byId('dialog') && byId('dialog').open) ? '1' : '0';
    const tenSkip = byId('tenSkip');
    const tenState = tenSkip ? (tenSkip.hidden ? 'done' : 'run') : '-';
    return [
      currentScreen(),
      currentPackKey(save),
      packs,
      chest,
      claimCount,
      badge,
      pouchBusy,
      levelOpen,
      dialogOpen,
      tenState,
      claimOn ? '1' : '0',
      openOn ? '1' : '0',
    ].join('|');
  }

  function isHealthyIdle(save) {
    if (isBusy()) return false;
    if (claimOn && hasMarketClaimable()) return false;
    if (openOn && hasPacksToOpen(save)) return false;
    if (claimOn && byId('levelChest') && byId('levelChest').classList.contains('has') && currentScreen() === 'home') return false;
    if (byId('levelDialog') && !byId('levelDialog').hidden) return false;
    return true;
  }

  function noteProgress(save) {
    const snap = progressSnapshot(save);
    const now = Date.now();
    if (isHealthyIdle(save)) {
      lastProgressSnap = snap;
      lastProgressAt = now;
      return false;
    }
    if (!lastProgressSnap) {
      lastProgressSnap = snap;
      lastProgressAt = now;
      return false;
    }
    if (snap !== lastProgressSnap) {
      lastProgressSnap = snap;
      lastProgressAt = now;
      return true;
    }
    return false;
  }

  function recoverToWorkPage(save, status) {
    const message = status || '无进展，正在回归';
    if (claimOn && hasMarketClaimable() && currentScreen() !== 'market') {
      if (goMarket()) {
        setStatus(message);
        return true;
      }
    }
    if (currentScreen() !== 'home') {
      if (goHome()) {
        setStatus(message);
        return true;
      }
    }
    return false;
  }

  function tryWatchdogRecover(save) {
    if (isHealthyIdle(save)) return false;
    if (!lastProgressAt) lastProgressAt = Date.now();
    const now = Date.now();
    if (now - lastProgressAt < STUCK_MS) return false;
    if (lastRecoverAt && now - lastRecoverAt < RECOVER_RETRY_MS) return false;
    // Hard rule: never location.reload() for recovery.
    if (!recoverToWorkPage(save, '无进展，正在回归')) return false;
    lastRecoverAt = now;
    lastActionAt = now;
    return true;
  }

  function recoverOffPath(save) {
    if (!isOffPath()) return false;
    if (currentScreen() === 'result' || currentScreen() === 'grid') return false;
    if (claimOn && hasMarketClaimable()) {
      setStatus('正在回到市场');
      return goMarket();
    }
    if (openOn && hasPacksToOpen(save)) {
      setStatus('正在回到主页');
      return goHome();
    }
    setStatus(currentScreen() === 'trophy' ? '已从奖杯页回归' : '异常页面，正在回归');
    return goHome();
  }

  /* ---------- background keep-alive (ported from 100bv 1.0.26 cloak) ---------- */

  function readRealHidden() {
    try {
      if (origHiddenGet) return Boolean(origHiddenGet.call(document));
    } catch { /* ignore */ }
    try { return Boolean(document.hidden); } catch { return false; }
  }

  function updateRealHidden() {
    realHidden = readRealHidden();
    return realHidden;
  }

  function emitVisibilityChange() {
    allowSyntheticVisibility = true;
    try { document.dispatchEvent(new Event('visibilitychange')); }
    catch (err) { console.warn(LOG, '可见性同步失败', err); }
    finally { allowSyntheticVisibility = false; }
  }

  function ensureRafWorker() {
    if (rafWorker) return;
    try {
      const src = 'setInterval(function(){postMessage(0);},16);';
      rafWorkerUrl = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
      rafWorker = new Worker(rafWorkerUrl);
      rafWorker.onmessage = () => {
        if (!rafProxyActive) return;
        const batch = [];
        for (const [id, entry] of pendingRafs.entries()) {
          if (entry && entry.type === 'worker') batch.push([id, entry]);
        }
        for (const [id, entry] of batch) {
          if (!pendingRafs.has(id)) continue;
          pendingRafs.delete(id);
          try { entry.callback(performance.now()); }
          catch (err) { console.warn(LOG, '代理 rAF 回调失败', err); }
        }
      };
    } catch (err) {
      console.warn(LOG, 'Worker 节拍不可用', err);
      rafWorker = null;
    }
  }

  function teardownRafWorker() {
    if (rafWorker) {
      try { rafWorker.terminate(); } catch { /* ignore */ }
      rafWorker = null;
    }
    if (rafWorkerUrl) {
      try { URL.revokeObjectURL(rafWorkerUrl); } catch { /* ignore */ }
      rafWorkerUrl = null;
    }
  }

  function cancelPendingProxiedRafs() {
    for (const [id, entry] of [...pendingRafs.entries()]) {
      if (!entry || entry.type === 'native') continue;
      pendingRafs.delete(id);
      try {
        if (entry.type === 'pip' && entry.win) entry.win.cancelAnimationFrame(entry.handle);
        else if (entry.type === 'timeout') clearTimeout(entry.handle);
        else if (entry.type === 'rvfc' && entry.video && typeof entry.video.cancelVideoFrameCallback === 'function') {
          entry.video.cancelVideoFrameCallback(entry.handle);
        }
      } catch { /* ignore */ }
    }
  }

  function scheduleProxiedRaf(id, callback) {
    if (pipWin && !pipWin.closed && typeof pipWin.requestAnimationFrame === 'function') {
      try {
        const handle = pipWin.requestAnimationFrame(() => {
          if (!pendingRafs.has(id)) return;
          pendingRafs.delete(id);
          try { callback(performance.now()); }
          catch (err) { console.warn(LOG, '代理 rAF 回调失败', err); }
        });
        pendingRafs.set(id, { type: 'pip', handle, win: pipWin });
        return;
      } catch (err) {
        console.warn(LOG, 'PiP rAF 调度失败', err);
      }
    }
    if (pipVideo && typeof pipVideo.requestVideoFrameCallback === 'function') {
      try {
        const handle = pipVideo.requestVideoFrameCallback(() => {
          if (!pendingRafs.has(id)) return;
          pendingRafs.delete(id);
          try { callback(performance.now()); }
          catch (err) { console.warn(LOG, '代理 rAF 回调失败', err); }
        });
        pendingRafs.set(id, { type: 'rvfc', handle, video: pipVideo });
        return;
      } catch (err) {
        console.warn(LOG, 'VideoFrame rAF 调度失败', err);
      }
    }
    ensureRafWorker();
    if (rafWorker) {
      pendingRafs.set(id, { type: 'worker', callback });
      return;
    }
    const handle = setTimeout(() => {
      if (!pendingRafs.has(id)) return;
      pendingRafs.delete(id);
      try { callback(performance.now()); }
      catch (err) { console.warn(LOG, '代理 rAF 回调失败', err); }
    }, 16);
    pendingRafs.set(id, { type: 'timeout', handle });
  }

  function wrappedRequestAnimationFrame(callback) {
    if (typeof callback !== 'function') return nativeRequestAnimationFrame(callback);
    const id = nextRafId++;
    if (!rafProxyActive) {
      const handle = nativeRequestAnimationFrame((ts) => {
        if (!pendingRafs.has(id)) return;
        pendingRafs.delete(id);
        try { callback(typeof ts === 'number' ? ts : performance.now()); }
        catch (err) { console.warn(LOG, 'rAF 回调失败', err); }
      });
      pendingRafs.set(id, { type: 'native', handle });
      return id;
    }
    scheduleProxiedRaf(id, callback);
    return id;
  }

  function wrappedCancelAnimationFrame(id) {
    const entry = pendingRafs.get(id);
    if (entry) {
      pendingRafs.delete(id);
      try {
        if (entry.type === 'native') nativeCancelAnimationFrame(entry.handle);
        else if (entry.type === 'pip' && entry.win) entry.win.cancelAnimationFrame(entry.handle);
        else if (entry.type === 'timeout') clearTimeout(entry.handle);
        else if (entry.type === 'rvfc' && entry.video && typeof entry.video.cancelVideoFrameCallback === 'function') {
          entry.video.cancelVideoFrameCallback(entry.handle);
        }
      } catch { /* ignore */ }
      return;
    }
    try { nativeCancelAnimationFrame(id); } catch { /* ignore */ }
    if (nativeWebkitCAF) {
      try { nativeWebkitCAF(id); } catch { /* ignore */ }
    }
  }

  function installAnimationFrameProxy() {
    try {
      window.requestAnimationFrame = wrappedRequestAnimationFrame;
      window.cancelAnimationFrame = wrappedCancelAnimationFrame;
      if (nativeWebkitRAF) window.webkitRequestAnimationFrame = wrappedRequestAnimationFrame;
      if (nativeWebkitCAF) {
        window.webkitCancelAnimationFrame = wrappedCancelAnimationFrame;
        if ('webkitCancelRequestAnimationFrame' in window) {
          window.webkitCancelRequestAnimationFrame = wrappedCancelAnimationFrame;
        }
      }
    } catch (err) {
      console.warn(LOG, 'rAF 代理安装失败', err);
    }
  }

  function syncRafProxyMode(kick = false) {
    const shouldProxy = Boolean(visibilitySpoofOn && updateRealHidden());
    const changed = shouldProxy !== rafProxyActive;
    rafProxyActive = shouldProxy;
    if (!rafProxyActive) cancelPendingProxiedRafs();
    if (changed && kick) {
      queueMicrotask(() => {
        try { emitVisibilityChange(); } catch { /* ignore */ }
      });
    }
  }

  function defineVisibilityHook(target, prop, spoofValue, origGet) {
    Object.defineProperty(target, prop, {
      configurable: true,
      enumerable: true,
      get() {
        if (visibilitySpoofOn) return spoofValue;
        try { return origGet.call(this); }
        catch { return spoofValue; }
      }
    });
  }

  function hookVisibilityGetters() {
    if (origHiddenGet && origVisibilityStateGet && visibilityHookTarget) return true;
    try {
      const protoDescHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
      const protoDescState = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
      if (
        protoDescHidden && typeof protoDescHidden.get === 'function' && protoDescHidden.configurable
        && protoDescState && typeof protoDescState.get === 'function' && protoDescState.configurable
      ) {
        visibilityHookTarget = Document.prototype;
        origHiddenDesc = protoDescHidden;
        origVisibilityStateDesc = protoDescState;
        origHiddenGet = protoDescHidden.get;
        origVisibilityStateGet = protoDescState.get;
        defineVisibilityHook(Document.prototype, 'hidden', false, origHiddenGet);
        defineVisibilityHook(Document.prototype, 'visibilityState', 'visible', origVisibilityStateGet);
        return true;
      }
    } catch (err) {
      console.warn(LOG, 'Document.prototype 可见性 hook 失败', err);
    }
    try {
      const docHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
      const docState = Object.getOwnPropertyDescriptor(document, 'visibilityState');
      const hiddenGet = (docHidden && docHidden.get)
        || (Object.getOwnPropertyDescriptor(Document.prototype, 'hidden') || {}).get
        || function () { return false; };
      const stateGet = (docState && docState.get)
        || (Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState') || {}).get
        || function () { return 'visible'; };
      visibilityHookTarget = document;
      origHiddenDesc = docHidden || null;
      origVisibilityStateDesc = docState || null;
      origHiddenGet = hiddenGet.bind(document);
      origVisibilityStateGet = stateGet.bind(document);
      defineVisibilityHook(document, 'hidden', false, origHiddenGet);
      defineVisibilityHook(document, 'visibilityState', 'visible', origVisibilityStateGet);
      return true;
    } catch (err) {
      console.warn(LOG, 'document 可见性 hook 失败', err);
      return false;
    }
  }

  function restoreVisibilityGetters() {
    if (!visibilityHookTarget) {
      origHiddenGet = null;
      origVisibilityStateGet = null;
      return;
    }
    try {
      if (origHiddenDesc) Object.defineProperty(visibilityHookTarget, 'hidden', origHiddenDesc);
      else delete visibilityHookTarget.hidden;
    } catch (err) {
      console.warn(LOG, '恢复 hidden 失败', err);
    }
    try {
      if (origVisibilityStateDesc) Object.defineProperty(visibilityHookTarget, 'visibilityState', origVisibilityStateDesc);
      else delete visibilityHookTarget.visibilityState;
    } catch (err) {
      console.warn(LOG, '恢复 visibilityState 失败', err);
    }
    visibilityHookTarget = null;
    origHiddenDesc = null;
    origVisibilityStateDesc = null;
    origHiddenGet = null;
    origVisibilityStateGet = null;
  }

  function onVisibilityChangeCapture(event) {
    updateRealHidden();
    if (visibilitySpoofOn && event && event.isTrusted && !allowSyntheticVisibility) {
      try { event.stopImmediatePropagation(); }
      catch {
        try { event.stopPropagation(); } catch { /* ignore */ }
      }
      syncRafProxyMode(true);
      return;
    }
    syncRafProxyMode(false);
  }

  function attachVisibilityCapture() {
    if (visibilityCaptureBound) return;
    try {
      document.addEventListener('visibilitychange', onVisibilityChangeCapture, true);
      visibilityCaptureBound = true;
    } catch (err) {
      console.warn(LOG, '可见性监听安装失败', err);
    }
  }

  function detachVisibilityCapture() {
    if (!visibilityCaptureBound) return;
    try { document.removeEventListener('visibilitychange', onVisibilityChangeCapture, true); }
    catch { /* ignore */ }
    visibilityCaptureBound = false;
  }

  function enableBackgroundCloak() {
    try {
      attachVisibilityCapture();
      hookVisibilityGetters();
      visibilitySpoofOn = true;
      syncRafProxyMode(false);
      emitVisibilityChange();
    } catch (err) {
      console.warn(LOG, '后台伪装启用失败', err);
    }
  }

  function disableBackgroundCloak() {
    try {
      visibilitySpoofOn = false;
      rafProxyActive = false;
      cancelPendingProxiedRafs();
      restoreVisibilityGetters();
      detachVisibilityCapture();
      teardownRafWorker();
      emitVisibilityChange();
    } catch (err) {
      console.warn(LOG, '后台伪装关闭失败', err);
    }
  }

  installAnimationFrameProxy();

  function setStatus(text) {
    statusText = text;
    const el = document.querySelector('#ani-auto-widget .ani-status');
    if (el) el.textContent = text;
    if (pipWin && !pipWin.closed) {
      const pipStatus = pipWin.document.querySelector('.ani-status');
      if (pipStatus) pipStatus.textContent = text;
    }
    drawPipCanvas();
  }

  function isKeepAliveActive() {
    return Boolean((pipWin && !pipWin.closed) || document.pictureInPictureElement);
  }

  function syncKeepAliveButton() {
    const btn = document.querySelector('#ani-auto-widget .ani-keepalive');
    if (!btn) return;
    const on = isKeepAliveActive();
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  }

  function drawPipCanvas() {
    const canvas = pipVideo && pipVideo._canvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#160f28';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#7dffb0';
    ctx.beginPath();
    ctx.arc(28, 32, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f4f0ff';
    ctx.font = '600 22px sans-serif';
    ctx.fillText('四万分之一 保活中', 46, 40);
    ctx.fillStyle = '#cbbfff';
    ctx.font = '16px sans-serif';
    const msg = String(statusText || '');
    let line = '';
    let y = 80;
    for (const ch of msg) {
      const next = line + ch;
      if (ctx.measureText(next).width > w - 32) {
        ctx.fillText(line, 16, y);
        line = ch;
        y += 24;
        if (y > h - 20) break;
      } else {
        line = next;
      }
    }
    if (y <= h - 20 && line) ctx.fillText(line, 16, y);
  }

  function fillPipWindow(win) {
    const doc = win.document;
    doc.documentElement.lang = 'zh-CN';
    doc.title = '四万分之一 后台保活';
    doc.body.style.margin = '0';
    doc.body.innerHTML = `
      <style>
        html,body{margin:0;height:100%;background:#160f28;color:#f4f0ff;font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans SC",sans-serif}
        .box{padding:12px;box-sizing:border-box;height:100%}
        h1{margin:0 0 8px;font-size:14px}
        .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#7dffb0;margin-right:6px;box-shadow:0 0 8px #7dffb0}
        .ani-status{margin:0 0 8px;color:#cbbfff;min-height:2.6em}
        .tip{margin:0;color:#8f86b3;font-size:11px}
      </style>
      <div class="box">
        <h1><span class="dot"></span>后台保活中</h1>
        <p class="ani-status"></p>
        <p class="tip">可切到后台继续领包开包。关掉这个小窗就会停止保活。</p>
      </div>
    `;
    const st = doc.querySelector('.ani-status');
    if (st) st.textContent = statusText;
  }

  function startPipTimer(win) {
    if (pipTimer) {
      try {
        if (pipWin) pipWin.clearInterval(pipTimer);
        else clearInterval(pipTimer);
      } catch { /* ignore */ }
      pipTimer = null;
    }
    if (!win) return;
    pipTimer = win.setInterval(() => {
      try { tick(); }
      catch (err) { console.warn(LOG, '保活节拍失败', err); }
    }, TICK_MS);
  }

  async function startDocumentPip() {
    if (!window.documentPictureInPicture) return false;
    if (documentPictureInPicture.window && !documentPictureInPicture.window.closed) {
      pipWin = documentPictureInPicture.window;
    } else {
      pipWin = await documentPictureInPicture.requestWindow({ width: 280, height: 210 });
    }
    fillPipWindow(pipWin);
    pipWin.addEventListener('pagehide', () => stopKeepAlive(false), { once: true });
    startPipTimer(pipWin);
    return true;
  }

  function bindVideoBeat(video) {
    const beat = () => {
      if (document.pictureInPictureElement !== video) return;
      try { tick(); }
      catch (err) { console.warn(LOG, '保活节拍失败', err); }
      drawPipCanvas();
    };
    if (typeof video.requestVideoFrameCallback === 'function') {
      const loop = () => {
        if (document.pictureInPictureElement !== video) return;
        beat();
        video.requestVideoFrameCallback(loop);
      };
      video.requestVideoFrameCallback(loop);
    } else {
      video.addEventListener('timeupdate', beat);
    }
  }

  async function startVideoPip() {
    if (!document.pictureInPictureEnabled || typeof HTMLVideoElement === 'undefined' || !HTMLVideoElement.prototype.requestPictureInPicture) {
      return false;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const stream = canvas.captureStream(8);
    const video = document.createElement('video');
    video.setAttribute('playsinline', '');
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.srcObject = stream;
    video._canvas = canvas;
    video.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none';
    document.documentElement.appendChild(video);
    pipVideo = video;
    drawPipCanvas();
    await video.play();
    await video.requestPictureInPicture();
    video.addEventListener('leavepictureinpicture', () => stopKeepAlive(false), { once: true });
    bindVideoBeat(video);
    return true;
  }

  function stopKeepAlive(closeWin = true) {
    if (stoppingKeepAlive) return;
    stoppingKeepAlive = true;
    try {
      disableBackgroundCloak();
      if (pipTimer) {
        try {
          if (pipWin) pipWin.clearInterval(pipTimer);
          else clearInterval(pipTimer);
        } catch { /* ignore */ }
        pipTimer = null;
      }
      if (closeWin && pipWin && !pipWin.closed) {
        try { pipWin.close(); } catch { /* ignore */ }
      }
      pipWin = null;
      if (document.pictureInPictureElement) {
        try { document.exitPictureInPicture(); } catch { /* ignore */ }
      }
      if (pipVideo) {
        try {
          pipVideo.pause();
          pipVideo.srcObject = null;
          pipVideo.remove();
        } catch { /* ignore */ }
        pipVideo = null;
      }
      syncKeepAliveButton();
    } finally {
      stoppingKeepAlive = false;
    }
  }

  async function startKeepAlive() {
    try {
      if (await startDocumentPip()) {
        enableBackgroundCloak();
        syncKeepAliveButton();
        if (!/后台保活/.test(statusText)) setStatus('后台保活已开启：可切到后台继续领包开包');
        return;
      }
      if (await startVideoPip()) {
        enableBackgroundCloak();
        syncKeepAliveButton();
        if (!/后台保活/.test(statusText)) setStatus('后台保活已开启：可切到后台继续领包开包');
        return;
      }
      setStatus('当前浏览器不支持画中画保活，请把窗口缩到旁边露出一点');
    } catch (err) {
      console.warn(LOG, '保活启动失败', err);
      setStatus('保活启动失败，请再打开一次「后台保活」');
    } finally {
      syncKeepAliveButton();
    }
  }

  async function toggleKeepAlive() {
    if (isKeepAliveActive()) {
      stopKeepAlive(true);
      syncKeepAliveButton();
      setStatus('已关闭后台保活');
      return;
    }
    await startKeepAlive();
    syncKeepAliveButton();
  }

  function tick() {
    if (!claimOn && !openOn) {
      setStatus('已暂停');
      return;
    }
    if (Date.now() - lastActionAt < ACTION_GAP_MS) return;

    const saveForProgress = readSave();
    noteProgress(saveForProgress);

    if (confirmAllOpenDialog(saveForProgress)) {
      lastActionAt = Date.now();
      setStatus(statusText);
      return;
    }

    if (dismissDialogs()) {
      lastActionAt = Date.now();
      setStatus('已关闭弹窗');
      return;
    }

    const save = readSave();

    if (recoverOffPath(save)) {
      lastActionAt = Date.now();
      return;
    }

    if (tryWatchdogRecover(save)) return;

    // Chest before open/claim when idle on home.
    if (claimOn && !isBusy() && currentScreen() === 'home' && claimChest()) {
      lastActionAt = Date.now();
      setStatus('正在领取宝箱');
      return;
    }

    // Open flow first when already mid-result/grid, else claim then open.
    const screen = currentScreen();
    if (openOn && (screen === 'result' || screen === 'grid' || (byId('pouch') && byId('pouch').getAttribute('aria-busy') === 'true'))) {
      if (progressOpen(save)) {
        lastActionAt = Date.now();
        setStatus(statusText);
        return;
      }
    }

    if (claimOn && hasMarketClaimable()) {
      if (screen !== 'market') {
        if (isBusy()) {
          // Finish current open/result first.
        } else if (goMarket()) {
          lastActionAt = Date.now();
          setStatus('正在打开市场');
          return;
        }
      } else if (claimOneMarket()) {
        lastActionAt = Date.now();
        setStatus('正在领取卡包');
        return;
      }
    }

    if (openOn && hasPacksToOpen(save)) {
      if (screen !== 'home' && screen !== 'result' && screen !== 'grid') {
        if (goHome()) {
          lastActionAt = Date.now();
          setStatus('返回主页准备开包');
          return;
        }
      } else if (progressOpen(save)) {
        lastActionAt = Date.now();
        setStatus(statusText);
        return;
      }
    }

    if (claimOn && !hasMarketClaimable() && !hasPacksToOpen(save) && currentScreen() === 'home' && claimChest()) {
      lastActionAt = Date.now();
      setStatus('正在领取宝箱');
      return;
    }

    setStatus(nextWaitMessage(save));
  }

  function renderWidget() {
    if (document.getElementById('ani-auto-widget')) return;
    const style = document.createElement('style');
    style.id = 'ani-auto-style';
    style.textContent = `
      #ani-auto-widget{position:fixed;right:16px;top:16px;z-index:2147483646;width:248px;font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans SC",sans-serif;color:#f4f0ff;background:rgba(22,16,40,.96);border:2px solid #b79bff;border-radius:14px;box-shadow:0 12px 40px rgba(10,6,24,.45),0 0 0 6px rgba(124,92,255,.18);backdrop-filter:blur(10px);overflow:hidden}
      #ani-auto-widget.collapsed{width:auto}
      #ani-auto-widget.collapsed .ani-body{display:none}
      #ani-auto-widget .ani-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;background:linear-gradient(90deg,#4b2d8a,#2a184f);cursor:pointer;user-select:none}
      #ani-auto-widget .ani-title{font-weight:650;letter-spacing:.02em}
      #ani-auto-widget .ani-toggle-ui{border:0;background:transparent;color:#efe8ff;cursor:pointer;font-size:14px;line-height:1;padding:2px 4px}
      #ani-auto-widget .ani-body{padding:10px}
      #ani-auto-widget .ani-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 8px}
      #ani-auto-widget .ani-switch{position:relative;width:40px;height:22px;border:0;border-radius:999px;background:#3a3358;cursor:pointer;padding:0}
      #ani-auto-widget .ani-switch.on{background:#7c5cff}
      #ani-auto-widget .ani-switch i{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;transition:left .16s ease}
      #ani-auto-widget .ani-switch.on i{left:20px}
      #ani-auto-widget .ani-status{margin:0;color:#cbbfff;font-size:12px;min-height:2.8em}
      #ani-auto-widget .ani-tip{margin:6px 0 0;color:#8f86b3;font-size:11px}
    `;
    document.documentElement.appendChild(style);

    const widget = document.createElement('div');
    widget.id = 'ani-auto-widget';
    if (readFlag(UI_COLLAPSED_KEY, false)) widget.classList.add('collapsed');
    widget.innerHTML = `
      <div class="ani-head">
        <span class="ani-title">四万分之一 自动</span>
        <button type="button" class="ani-toggle-ui" aria-label="折叠">${widget.classList.contains('collapsed') ? '▸' : '▾'}</button>
      </div>
      <div class="ani-body">
        <div class="ani-row"><span>自动领包</span><button type="button" class="ani-switch ani-claim" aria-pressed="false"><i></i></button></div>
        <div class="ani-row"><span>自动开爆</span><button type="button" class="ani-switch ani-open" aria-pressed="false"><i></i></button></div>
        <div class="ani-row"><span>保留黄金名人包</span><button type="button" class="ani-switch ani-keep-gold" aria-pressed="false"><i></i></button></div>
        <div class="ani-row"><span>优先全开</span><button type="button" class="ani-switch ani-prefer-all" aria-pressed="false"><i></i></button></div>
        <div class="ani-row"><span>后台保活</span><button type="button" class="ani-switch ani-keepalive" aria-pressed="false"><i></i></button></div>
        <p class="ani-status"></p>
        <p class="ani-tip">只会点领取、开包、宝箱和安全弹窗，不会点星辰兑换 / 礼物码 / 名字包输入。名字包与（可选）黄金名人包会跳过。优先全开需星辰≥5 且至少 2 包；只剩 1 包或保留黄金名人包时仍单开。${KEEPALIVE_HINT}</p>
      </div>
    `;
    document.documentElement.appendChild(widget);

    const syncSwitches = () => {
      const claimBtn = widget.querySelector('.ani-claim');
      const openBtn = widget.querySelector('.ani-open');
      const keepBtn = widget.querySelector('.ani-keep-gold');
      const allBtn = widget.querySelector('.ani-prefer-all');
      claimBtn.classList.toggle('on', claimOn);
      openBtn.classList.toggle('on', openOn);
      keepBtn.classList.toggle('on', keepGoldFamous);
      allBtn.classList.toggle('on', preferAllOpen);
      claimBtn.setAttribute('aria-pressed', String(claimOn));
      openBtn.setAttribute('aria-pressed', String(openOn));
      keepBtn.setAttribute('aria-pressed', String(keepGoldFamous));
      allBtn.setAttribute('aria-pressed', String(preferAllOpen));
      setStatus(claimOn || openOn ? statusText : '已暂停');
    };

    widget.querySelector('.ani-head').addEventListener('click', (event) => {
      if (event.target.closest('.ani-switch')) return;
      widget.classList.toggle('collapsed');
      writeFlag(UI_COLLAPSED_KEY, widget.classList.contains('collapsed'));
      widget.querySelector('.ani-toggle-ui').textContent = widget.classList.contains('collapsed') ? '▸' : '▾';
    });
    widget.querySelector('.ani-claim').addEventListener('click', (event) => {
      event.stopPropagation();
      claimOn = !claimOn;
      writeFlag(CLAIM_KEY, claimOn);
      syncSwitches();
    });
    widget.querySelector('.ani-open').addEventListener('click', (event) => {
      event.stopPropagation();
      openOn = !openOn;
      writeFlag(OPEN_KEY, openOn);
      syncSwitches();
    });
    widget.querySelector('.ani-keep-gold').addEventListener('click', (event) => {
      event.stopPropagation();
      keepGoldFamous = !keepGoldFamous;
      writeFlag(KEEP_GOLD_KEY, keepGoldFamous);
      syncSwitches();
    });
    widget.querySelector('.ani-prefer-all').addEventListener('click', (event) => {
      event.stopPropagation();
      preferAllOpen = !preferAllOpen;
      writeFlag(PREFER_ALL_OPEN_KEY, preferAllOpen);
      syncSwitches();
    });
    widget.querySelector('.ani-keepalive').addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleKeepAlive();
    });
    syncSwitches();
    syncKeepAliveButton();
  }

  function isGamePage() {
    return /ani\.linxy\.dev/i.test(location.hostname)
      || Boolean(document.querySelector('#pouch, #marketView, #homeButton'));
  }

  let booted = false;
  function boot() {
    if (booted) return;
    if (!document.documentElement) return;
    booted = true;
    renderWidget();
    if (!isGamePage()) {
      setStatus('脚本已运行。请打开 ani.linxy.dev 再开始领包开包。');
      console.info(LOG, '已加载，但当前不是抽卡页：', location.href);
      return;
    }
    setStatus(claimOn || openOn ? '已启动，正在检查页面' : '已暂停');
    console.info(LOG, '已启动', location.href);
    setInterval(tick, TICK_MS);
    tick();
  }

  function tryBoot() {
    if (document.documentElement) boot();
  }

  tryBoot();
  document.addEventListener('DOMContentLoaded', tryBoot, { once: true });
  const bootTimer = setInterval(() => {
    if (document.body || document.documentElement) {
      clearInterval(bootTimer);
      tryBoot();
    }
  }, 100);
})();
