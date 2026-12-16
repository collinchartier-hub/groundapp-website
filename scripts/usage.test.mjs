// Run separately with: node --test scripts/usage.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../site/js/usage-v1.js', import.meta.url), 'utf8');
let sequence = 0;

function browser({ consent, privacy = false, path = '/about', search = '', referrer = '', state, preferencesOnly = false, mobileBarHeight = 0 } = {}) {
  let time = 1_000_000;
  const clock = state?.clock ?? { now: Date.now() };
  let focused = true;
  const sent = [];
  const storage = state?.storage ?? new Map(consent ? [['ga-usage-choice', JSON.stringify({ value: consent, until: Date.now() + 10_000_000_000 })]] : []);
  const session = state?.session ?? new Map();
  const listeners = new Map();
  const docListeners = new Map();
  const randomIds = () => '00000000-0000-4000-8000-' + String(++sequence).padStart(12, '0');
  const FakeDate = class extends Date { static now() { return clock.now; } };
  const canonical = { href: 'https://groundapp.live' + path };
  const footer = { appendChild() {} };
  const focusHistory = [];
  const elements = [];
  function element(tag) {
    const events = new Map();
    const node = { tagName: tag.toUpperCase(), children: [], style: { setProperty(key, value) { this[key] = value; } }, dataset: {}, textContent: '', hidden: false,
      setAttribute(key, value) { this[key] = value; }, appendChild(child) { this.children.push(child); return child; },
      addEventListener(type, fn) { events.set(type, fn); }, click() { events.get('click')?.({ preventDefault() {}, target: this }); },
      remove() { elements.splice(elements.indexOf(this), 1); }, focus() { focusHistory.push(this.textContent); }, getAttribute(key) { return this[key] ?? null; },
      closest(selector) { return selector === 'a[href]' && tag === 'a' ? this : null; },
    };
    elements.push(node);
    return node;
  }
  const doc = { visibilityState: 'visible', referrer,
    querySelector(selector) { return selector === '#mbar' ? (mobileBarHeight ? { getBoundingClientRect: () => ({ height: mobileBarHeight }) } : null) : selector === 'meta[name="ga-usage-preferences-only"]' ? (preferencesOnly ? {} : null) : selector === 'link[rel="canonical"]' ? (preferencesOnly ? null : canonical) : selector === 'footer' ? footer : null; },
    createElement: element, addEventListener(type, fn) { docListeners.set(type, fn); }, hasFocus() { return focused; },
    body: footer,
  };
  const win = { location: { origin: 'https://groundapp.live', hostname: 'groundapp.live', search, pathname: path },
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
    sessionStorage: { getItem: k => session.get(k) ?? null, setItem: (k, v) => session.set(k, v), removeItem: k => session.delete(k) },
    crypto: { randomUUID: randomIds },
    navigator: { globalPrivacyControl: privacy, doNotTrack: privacy ? '1' : '0', sendBeacon: (url, body) => { sent.push({ url, body: JSON.parse(body.parts.join('')) }); return true; } },
    addEventListener(type, fn) { listeners.set(type, fn); },
    setInterval(fn) { this.tick = fn; }, clearInterval() {},
    setTimeout(fn) { this.delayed = fn; },
    fetch(url, options) { sent.push({ url, body: JSON.parse(options.body) }); return Promise.resolve({ status: 204 }); },
  };
  runInNewContext(script, { window: win, document: doc, navigator: win.navigator, URL, URLSearchParams, Date: FakeDate, JSON, Math, console, Blob: class { constructor(parts) { this.parts = parts; } }, AbortController, setTimeout: win.setTimeout, setInterval: win.setInterval, clearInterval: win.clearInterval, performance: { now: () => time } });
  const findButton = text => elements.find(e => e.tagName === 'BUTTON' && e.textContent === text);
  return { win, doc, sent, storage, session, clock, focusHistory, elements, findButton, advance(seconds) { time += seconds * 1000; clock.now += seconds * 1000; win.tick?.(); },
    dispatch(type, evt = {}) { listeners.get(type)?.(evt); }, documentEvent(type, evt = {}) { docListeners.get(type)?.(evt); },
    focus(value) { focused = value; listeners.get(value ? 'focus' : 'blur')?.(); }, link(href, placement) {
      const a = element('a'); a.href = href; a.dataset.usagePlacement = placement; a.closest = selector => selector === 'a[href]' ? a : null;
      docListeners.get('click')?.({ target: a, preventDefault() { throw new Error('usage must not block navigation'); } });
    },
  };
}

test('suspicious campaign input is omitted rather than exposing PII or losing the page event', () => {
  const b = browser({ search: '?utm_campaign=email_jane&utm_source=unknown' });
  b.findButton('Accept')?.click();
  assert.equal(b.sent[0].body.source, 'other');
  assert.equal('campaign' in b.sent[0].body, false);
  assert.equal(b.sent.length, 1);
});

test('unanswered and declined consent do not allocate identity or send measurements', () => {
  const b = browser();
  b.advance(45);
  assert.equal(b.sent.length, 0);
  assert.equal(b.session.size, 0);
  b.findButton('Decline')?.click();
  b.advance(45);
  assert.equal(b.sent.length, 0);
  assert.equal(b.session.size, 0);
  assert.ok(b.storage.has('ga-usage-choice'));
});

test('accept starts a page visit with safe canonical pathname and coded acquisition only', () => {
  const b = browser({ path: '/blog/', search: '?utm_source=instagram&utm_medium=social&utm_campaign=launch_1&email=private@example.com', referrer: 'https://another.example/private?q=secret' });
  b.findButton('Accept')?.click();
  assert.equal(b.sent.length, 1);
  assert.equal(b.sent[0].body.path, '/blog/');
  assert.equal(b.sent[0].body.source, 'instagram');
  assert.equal(b.sent[0].body.medium, 'social');
  assert.equal(b.sent[0].body.campaign, 'launch_1');
  assert.equal(JSON.stringify(b.sent).includes('private'), false);
  assert.ok(b.session.has('ga-usage-session'));
});

test('foreground active time excludes unfocused, hidden, and idle intervals and flushes cumulatively', () => {
  const b = browser(); b.findButton('Accept')?.click();
  b.advance(16);
  assert.equal(b.sent.at(-1).body.active_seconds, 16);
  const id = b.sent.at(-1).body.id;
  b.focus(false); b.advance(30); b.focus(true);
  b.doc.visibilityState = 'hidden'; b.documentEvent('visibilitychange'); b.advance(30);
  b.doc.visibilityState = 'visible'; b.documentEvent('visibilitychange'); b.advance(61); b.dispatch('pagehide');
  assert.equal(b.sent.at(-1).body.active_seconds, 16);
  assert.equal(b.sent.at(-1).body.id, id);
  assert.ok(b.sent.at(-1).body.elapsed_seconds >= 137);
});

test('sixty-second idle cap counts only the active part of a long foreground timer delay', () => {
  const b = browser(); b.findButton('Accept')?.click();
  b.advance(75); b.dispatch('pagehide');
  assert.equal(b.sent.at(-1).body.active_seconds, 60);
  assert.equal(b.sent.at(-1).body.elapsed_seconds, 75);
});

test('withdrawal removes session identity and stops all further sends including link clicks', () => {
  const b = browser(); b.findButton('Accept')?.click();
  b.findButton('Usage preferences')?.click();
  b.findButton('Decline')?.click();
  const before = b.sent.length;
  b.advance(60); b.link('https://groundapp.live/about?email=secret', 'footer'); b.dispatch('pagehide');
  assert.equal(b.sent.length, before);
  assert.equal(b.session.size, 0);
});

test('GPC or DNT overrides a saved yes and does not reuse its session', () => {
  const b = browser({ consent: 'yes', privacy: true });
  b.advance(50); b.findButton('Accept')?.click();
  assert.equal(b.sent.length, 0);
  assert.equal(b.session.size, 0);
});

test('links use only allowlisted targets and placement while never preventing navigation', () => {
  const b = browser(); b.findButton('Accept')?.click();
  b.link('https://groundapp.live/about?email=secret#x', 'footer');
  b.link('https://apps.apple.com/us/app/groundapp/id6760352779?ct=secret', 'hero');
  b.link('https://groundapp.live/admin', 'hero');
  assert.equal(b.sent.length, 3);
  assert.equal(b.sent[1].body.target, '/about');
  assert.equal(b.sent[1].body.placement, 'footer');
  assert.equal(b.sent[2].body.target, 'app_store');
  assert.equal(JSON.stringify(b.sent).includes('secret'), false);
});

test('pagehide and BFCache restore keep one cumulative page visit; new reload rotates page id', () => {
  const b = browser(); b.findButton('Accept')?.click();
  b.advance(15); b.dispatch('pagehide', { persisted: true });
  const id = b.sent[0].body.id;
  b.dispatch('pageshow', { persisted: true }); b.advance(15);
  assert.ok(b.sent.every(e => e.body.type !== 'page' || e.body.id === id));
  const next = browser({ consent: 'yes' });
  assert.notEqual(next.sent[0].body.id, id);
});

test('session rotates after 30 minutes without activity and does not send on nonpublic pages', () => {
  const b = browser(); b.findButton('Accept')?.click();
  const id = b.sent[0].body.session_id;
  b.doc.visibilityState = 'hidden'; b.documentEvent('visibilitychange'); b.advance(1801);
  b.doc.visibilityState = 'visible'; b.documentEvent('visibilitychange');
  assert.notEqual(b.sent.at(-1).body.session_id, id);
  const excluded = browser({ path: '/admin' });
  assert.equal(excluded.findButton('Accept'), undefined);
  assert.equal(excluded.sent.length, 0);
});

test('a reload retains the consented session but uses a new page id and a safe prior canonical path', () => {
  const first = browser({ path: '/blog/' }); first.findButton('Accept')?.click();
  const next = browser({ path: '/about', state: { storage: first.storage, session: first.session } });
  assert.equal(next.sent[0].body.session_id, first.sent[0].body.session_id);
  assert.notEqual(next.sent[0].body.id, first.sent[0].body.id);
  assert.equal(next.sent[0].body.previous_path, '/blog/');
  next.advance(16);
  assert.equal(next.sent.at(-1).body.previous_path, '/blog/', 'cumulative updates must preserve immutable journey metadata');
  assert.equal(next.sent.at(-1).body.active_seconds, 16);
});

test('a 404 footer can change consent without measuring a noncanonical URL', () => {
  const b = browser({ path: '/missing?private=1', preferencesOnly: true });
  assert.ok(b.findButton('Usage preferences'));
  b.findButton('Accept')?.click(); b.advance(60);
  assert.equal(b.sent.length, 0);
  assert.equal(b.session.size, 0);
  assert.ok(b.storage.has('ga-usage-choice'));
});

test('BFCache restores the current page as the next journey origin without changing its visit id', () => {
  const x = browser({ path: '/about' }); x.findButton('Accept')?.click();
  const state = { storage: x.storage, session: x.session, clock: x.clock };
  x.dispatch('pagehide', { persisted: true });
  const y = browser({ path: '/blog/', state });
  x.dispatch('pageshow', { persisted: true });
  x.advance(16);
  assert.equal(x.sent.at(-1).body.id, x.sent[0].body.id);
  const z = browser({ path: '/privacy', state });
  assert.equal(z.sent[0].body.previous_path, '/about');
  assert.notEqual(z.sent[0].body.previous_path, y.sent[0].body.path);
});

test('new session after idle does not inherit the old session journey origin', () => {
  const first = browser({ path: '/about' }); first.findButton('Accept')?.click();
  const state = { storage: first.storage, session: first.session };
  const old = JSON.parse(state.session.get('ga-usage-session'));
  state.session.set('ga-usage-session', JSON.stringify({ id: old.id, last: Date.now() - 31 * 60 * 1000 }));
  const next = browser({ path: '/blog/', state });
  assert.notEqual(next.sent[0].body.session_id, first.sent[0].body.session_id);
  assert.equal('previous_path' in next.sent[0].body, false);
});

test('automatic unanswered prompt does not steal focus but footer reopening focuses Decline', () => {
  const b = browser();
  assert.ok(b.findButton('Decline'));
  assert.deepEqual(b.focusHistory, []);
  b.findButton('Decline').click();
  assert.deepEqual(b.focusHistory, []);
  b.findButton('Usage preferences').click();
  assert.deepEqual(b.focusHistory, ['Decline']);
});

test('mobile consent panel reserves the measured sticky App Store bar height', () => {
  const b = browser({ mobileBarHeight: 76 });
  const panel = b.elements.find(e => e.className === 'ga-usage-choice');
  assert.equal(panel.style['--ga-usage-bar-height'], '76px');
});
