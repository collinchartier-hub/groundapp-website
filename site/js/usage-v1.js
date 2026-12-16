/* Optional first-party usage. A separate choice from Cloudflare Web Analytics and Meta.
   Public routes must match lib/usage-routes.js when publishing new pages. */
(function () {
  'use strict';
  var PUBLIC = ['/', '/about', '/privacy', '/terms', '/blog/',
    '/blog/science-of-breathwork/', '/blog/breathing-techniques-for-anxiety/',
    '/blog/nervous-system-regulation-explained/', '/blog/why-i-built-groundapp/',
    '/blog/future-of-breathwork-tech/', '/atlas/three-part-breath/',
    '/atlas/coherence/', '/atlas/alternate-nostril/'];
  var CHOICE = 'ga-usage-choice', SESSION = 'ga-usage-session';
  var YEAR = 365 * 24 * 60 * 60 * 1000, SESSION_IDLE = 30 * 60 * 1000;
  var preferencesOnly = !!document.querySelector('meta[name="ga-usage-preferences-only"]');
  var canonical = document.querySelector('link[rel="canonical"]');
  var canonicalUrl;
  try { canonicalUrl = canonical && new URL(canonical.href); } catch (_) { if (!preferencesOnly) return; }
  if (!preferencesOnly && (!canonicalUrl || canonicalUrl.origin !== 'https://groundapp.live' ||
      PUBLIC.indexOf(canonicalUrl.pathname) < 0 || canonicalUrl.search || canonicalUrl.hash)) return;
  var path = preferencesOnly ? null : canonicalUrl.pathname;
  var id, sessionId, start, previousSample, previousPath = null, activeMs = 0, lastInput = 0, lastSentActive = 0;
  var visible = document.visibilityState === 'visible' && document.hasFocus();
  var paused = false, granted = false, requests = [];
  var panel, accept, decline, trigger, openedManually = false;

  function privateMode() {
    return navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' ||
      window.doNotTrack === '1' || navigator.msDoNotTrack === '1';
  }
  function uuid() {
    // Never fall back to Math.random for an identifier used in an analytics request.
    return window.crypto && typeof window.crypto.randomUUID === 'function' ? window.crypto.randomUUID() : null;
  }
  function getChoice() {
    try {
      var saved = JSON.parse(window.localStorage.getItem(CHOICE));
      return saved && saved.until > Date.now() && (saved.value === 'yes' || saved.value === 'no') ? saved.value : null;
    } catch (_) { return null; }
  }
  function setChoice(value) {
    try { window.localStorage.setItem(CHOICE, JSON.stringify({ value: value, until: Date.now() + YEAR })); } catch (_) {}
  }
  function eligible() { return granted && !privateMode() && !paused; }
  function attribution() {
    var params = new URLSearchParams(window.location.search);
    var rawSource = (params.get('utm_source') || '').toLowerCase();
    var rawMedium = (params.get('utm_medium') || '').toLowerCase();
    var host = '';
    try { host = new URL(document.referrer).hostname.toLowerCase(); } catch (_) {}
    var source = 'direct', medium = 'direct';
    var sources = { ig: 'instagram', instagram: 'instagram', fb: 'facebook', facebook: 'facebook', meta: 'facebook',
      youtube: 'youtube', yt: 'youtube', tiktok: 'tiktok', google: 'google', email: 'email' };
    if (rawSource) source = sources[rawSource] || 'other';
    else if (host && host !== window.location.hostname) {
      source = Object.keys(sources).filter(function (name) { return host === name + '.com' || host.endsWith('.' + name + '.com'); })
        .map(function (name) { return sources[name]; })[0] || 'referral';
    }
    var mediums = { social: 'social', paid_social: 'social', email: 'email', cpc: 'cpc', ppc: 'cpc', organic: 'organic', referral: 'referral', direct: 'direct' };
    medium = rawMedium ? (mediums[rawMedium] || 'other') : source === 'direct' ? 'direct'
      : source === 'email' ? 'email' : ['instagram', 'facebook', 'youtube', 'tiktok'].indexOf(source) >= 0 ? 'social'
      : source === 'google' ? 'organic' : 'referral';
    var result = { source: source, medium: medium };
    var campaign = params.get('utm_campaign');
    if (campaign && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(campaign) && !/\d{10,}/.test(campaign) &&
        !/^(?:gclid|fbclid|msclkid|ttclid|email|phone|user|uid)[_-]/i.test(campaign)) result.campaign = campaign;
    return result;
  }
  function session() {
    var saved;
    try { saved = JSON.parse(window.sessionStorage.getItem(SESSION)); } catch (_) {}
    var now = Date.now();
    var valid = saved && typeof saved.id === 'string' && /^[0-9a-f-]{36}$/i.test(saved.id) &&
      Number.isFinite(saved.last) && saved.last <= now && now - saved.last < SESSION_IDLE;
    if (!valid) {
      saved = { id: uuid(), last: now };
      // A new session cannot inherit a journey edge from an expired tab session.
      try { window.sessionStorage.removeItem('ga-usage-last-path'); } catch (_) {}
    }
    if (!saved.id) return null;
    try { window.sessionStorage.setItem(SESSION, JSON.stringify(saved)); } catch (_) {}
    return saved.id;
  }
  function touchSession() {
    if (!eligible() || !sessionId) return;
    try { window.sessionStorage.setItem(SESSION, JSON.stringify({ id: sessionId, last: Date.now() })); } catch (_) {}
  }
  function send(event, final) {
    if (!eligible()) return;
    var body = JSON.stringify(event);
    if (body.length > 4096) return;
    if (final && typeof navigator.sendBeacon === 'function') {
      try { if (navigator.sendBeacon('/api/usage', new Blob([body], { type: 'application/json' }))) return; } catch (_) {}
    }
    try {
      var controller = new AbortController();
      requests.push(controller);
      window.fetch('/api/usage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body,
        credentials: 'same-origin', keepalive: !!final, signal: controller.signal })
        .catch(function () {}).finally(function () { requests = requests.filter(function (r) { return r !== controller; }); });
    } catch (_) { /* Failure cannot interrupt the site or navigation. */ }
  }
  function sample(now) {
    if (!eligible() || !id) return;
    if (visible) activeMs += Math.max(0, Math.min(now, lastInput + 60000) - previousSample);
    previousSample = now;
  }
  function pageEvent(final, force) {
    if (!eligible() || !id) return;
    var now = performance.now();
    sample(now);
    var active = Math.min(86400, Math.floor(activeMs / 1000));
    if (!force && active - lastSentActive < 15) return;
    var elapsed = Math.min(86400, Math.max(active, Math.floor((now - start) / 1000)));
    var event = Object.assign({ v: 1, type: 'page', id: id, session_id: sessionId, path: path,
      active_seconds: active, elapsed_seconds: elapsed }, attribution());
    // Immutable journey metadata belongs to this page ID, not the last page another tab/navigation wrote.
    if (previousPath) event.previous_path = previousPath;
    send(event, final);
    lastSentActive = active;
    touchSession();
  }
  function begin() {
    if (!path || granted || privateMode()) return;
    id = uuid();
    if (!id) return;
    sessionId = session();
    if (!sessionId) return;
    granted = true;
    paused = false;
    start = previousSample = lastInput = performance.now();
    activeMs = lastSentActive = 0;
    var previous;
    try { previous = window.sessionStorage.getItem('ga-usage-last-path'); } catch (_) {}
    previousPath = previous && previous !== path && PUBLIC.indexOf(previous) >= 0 ? previous : null;
    visible = document.visibilityState === 'visible' && document.hasFocus();
    lastActivity = Date.now();
    pageEvent(false, true);
    try { window.sessionStorage.setItem('ga-usage-last-path', path); } catch (_) {}
  }
  function stop() {
    granted = false; id = sessionId = null; activeMs = 0; lastSentActive = 0;
    requests.forEach(function (controller) { controller.abort(); }); requests = [];
    try { window.sessionStorage.removeItem(SESSION); window.sessionStorage.removeItem('ga-usage-last-path'); } catch (_) {}
  }
  function updateVisibility() {
    if (paused) return;
    if (granted) sample(performance.now());
    visible = document.visibilityState === 'visible' && document.hasFocus();
    if (!visible) { if (granted) pageEvent(true, true); return; }
    if (granted && Date.now() - lastActivity >= SESSION_IDLE) { pageEvent(true, true); stop(); }
    if (!granted && getChoice() === 'yes' && !privateMode()) begin();
  }
  var lastActivity = Date.now();
  function interaction() {
    if (paused) return;
    if (!granted && getChoice() === 'yes' && !privateMode()) begin();
    if (!granted) return;
    var now = performance.now(); sample(now);
    if (Date.now() - lastActivity >= SESSION_IDLE) { pageEvent(true, true); stop(); begin(); }
    lastInput = performance.now();
    lastActivity = Date.now();
    touchSession();
  }
  function preference(manual) {
    panel.hidden = false;
    accept.disabled = privateMode();
    if (manual === true) { openedManually = true; decline.focus(); }
  }
  function choose(value) {
    if (value === 'yes' && privateMode()) return;
    setChoice(value);
    if (value === 'no') stop();
    else begin();
    panel.hidden = true;
    if (openedManually) trigger.focus({ preventScroll: true });
    openedManually = false;
  }
  function button(text, onClick) {
    var b = document.createElement('button'); b.type = 'button'; b.textContent = text;
    b.addEventListener('click', onClick); return b;
  }
  function buildPreferences() {
    var style = document.createElement('style');
    style.textContent = '.ga-usage-trigger{font:inherit;color:inherit;background:none;border:0;text-decoration:underline;cursor:pointer;padding:6px 0}.ga-usage-trigger:focus-visible,.ga-usage-choice button:focus-visible{outline:2px solid #D4A574;outline-offset:3px}.ga-usage-choice{position:fixed;z-index:100;bottom:12px;left:12px;right:12px;max-width:470px;padding:18px;border:1px solid #A89585;border-radius:12px;background:#231916;color:#E8DDD0;box-shadow:0 8px 32px #1A110E;font:16px/1.5 "Source Serif 4",Georgia,serif}.ga-usage-choice[hidden]{display:none}.ga-usage-choice p{margin:0 0 12px}.ga-usage-actions{display:flex;gap:12px}.ga-usage-actions button{flex:1;padding:10px;min-height:44px;background:#2D1E17;color:#E8DDD0;border:1px solid #C4935A;border-radius:6px;font:inherit;cursor:pointer}.ga-usage-actions button:disabled{opacity:.5;cursor:not-allowed}';
    style.textContent += '.ga-usage-trigger{display:block;width:max-content;max-width:100%;margin:12px auto 0;color:#E8DDD0}';
    style.textContent += 'body.bar-on .ga-usage-choice{bottom:calc(var(--ga-usage-bar-height,80px) + 12px);max-height:calc(100dvh - var(--ga-usage-bar-height,80px) - 24px);overflow-y:auto}';
    document.body.appendChild(style);
    var footer = document.querySelector('footer') || document.body;
    trigger = button('Usage preferences', function () { preference(true); });
    trigger.className = 'ga-usage-trigger'; footer.appendChild(trigger);
    panel = document.createElement('section'); panel.className = 'ga-usage-choice'; panel.hidden = true;
    panel.setAttribute('role', 'region'); panel.setAttribute('aria-label', 'Optional website usage preferences');
    var description = document.createElement('p');
    description.textContent = 'Help us understand how visitors use this site? With your permission, we count pages, link destinations and time actively spent here. This is separate from Cloudflare traffic totals and Meta ads. You can change your choice here anytime.';
    panel.appendChild(description);
    if (privateMode()) {
      var notice = document.createElement('p'); notice.textContent = 'Your browser privacy signal disables optional usage measurement.';
      panel.appendChild(notice);
    }
    var actions = document.createElement('div'); actions.className = 'ga-usage-actions';
    decline = button('Decline', function () { choose('no'); });
    accept = button('Accept', function () { choose('yes'); });
    actions.appendChild(decline); actions.appendChild(accept); panel.appendChild(actions);
    document.body.appendChild(panel);
    var bar = document.querySelector('#mbar');
    if (bar) {
      function measureBar() { panel.style.setProperty('--ga-usage-bar-height', Math.ceil(bar.getBoundingClientRect().height) + 'px'); }
      measureBar();
      if (window.ResizeObserver) new window.ResizeObserver(measureBar).observe(bar);
      else window.addEventListener('resize', measureBar);
    }
    if (getChoice() === 'yes' && !privateMode()) begin();
    else if (!getChoice()) preference();
  }
  function targetFor(link) {
    try {
      var url = new URL(link.href, window.location.origin);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
      if (url.origin === window.location.origin) return PUBLIC.indexOf(url.pathname) >= 0 ? url.pathname : null;
      if (url.hostname === 'apps.apple.com') return 'app_store';
      return 'external';
    } catch (_) { return null; }
  }
  function placeFor(link) {
    var value = link.dataset && link.dataset.usagePlacement;
    if (['header', 'hero', 'body', 'footer', 'navigation', 'other'].indexOf(value) >= 0) return value;
    if (link.closest('header')) return 'header';
    if (link.closest('footer')) return 'footer';
    if (link.closest('nav')) return 'navigation';
    return 'body';
  }
  document.addEventListener('click', function (event) {
    if (!eligible()) return;
    var link = event.target.closest && event.target.closest('a[href]');
    if (!link) return;
    var target = targetFor(link);
    var linkId = target && uuid();
    if (linkId) send({ v: 1, type: 'link', id: linkId, session_id: sessionId, path: path,
      target: target, placement: placeFor(link) }, true);
  });
  document.addEventListener('visibilitychange', updateVisibility);
  window.addEventListener('focus', updateVisibility);
  window.addEventListener('blur', updateVisibility);
  window.addEventListener('pagehide', function (event) {
    if (granted) pageEvent(true, true);
    paused = true;
  });
  window.addEventListener('pageshow', function (event) {
    if (!event.persisted) return;
    paused = false; previousSample = performance.now();
    if (getChoice() !== 'yes' || privateMode()) stop();
    else if (!granted) begin();
    else updateVisibility();
    // BFCache restoration makes this document the most recent path again.
    if (granted) try { window.sessionStorage.setItem('ga-usage-last-path', path); } catch (_) {}
  });
  ['pointerdown', 'keydown', 'scroll'].forEach(function (type) { document.addEventListener(type, interaction, { passive: true }); });
  window.setInterval(function () {
    if (!granted || paused) return;
    if (privateMode() || getChoice() !== 'yes') { stop(); return; }
    if (Date.now() - lastActivity >= SESSION_IDLE) {
      pageEvent(true, true); stop();
    } else pageEvent(false, false);
  }, 1000);
  buildPreferences();
})();
