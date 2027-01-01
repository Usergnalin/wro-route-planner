/* ========================================================================
   bridge.js - A robot bridge: a small program next to the robot's own code
   that the planner can ask how long the route takes, and send the code to.
   The protocol is in docs/bridge/protocol.md (the documentation site's
   Robot bridge section); any team can write one for their robot.

     GET  {url}/info      { protocol, name, estimate, deploy, upload, notes }
     POST {url}/estimate  { code, actions: [{ line, id }] }
                          -> { ok, total_ms, actions: [{ id, ms, flags }],
                               skipped: [{ line, id, error }], ... }
     POST {url}/deploy    { code } -> { ok, message, log }

   Config > General > Robot bridge sets the address (saved with the
   project). With one connected, the route's generated code is sent for an
   estimate shortly after each change; the times go next to the actions in
   the route list and the total under the route. Only ever the latest code
   counts: an answer for older code is dropped.
   ======================================================================== */
var RP = window.RP || {};

RP.BRIDGE_PROTOCOL = 'wro-route-bridge/1';
RP.BRIDGE_DEBOUNCE_MS = 500;

RP.bridge = {
  url: '',            // '' = none
  live: true,         // estimate after each change
  status: 'off',      // off | connecting | ok | error
  info: null,
  error: null,
  est: null,          // the latest estimate: { code, total, byId, skipped, ... }
  pending: false,     // an estimate is on its way
  sentCode: null,     // the code of the request in flight / last answered
  seenCode: null,     // the code last seen, to tell a change from a redraw
  timer: 0,
  abort: null
};

function bridgeFetch(path, body, ms) {
  var b = RP.bridge;
  if (typeof fetch !== 'function') return Promise.reject(new Error('this browser can’t make requests'));
  var ctl = typeof AbortController === 'function' ? new AbortController() : null;
  var t = ctl && ms ? setTimeout(function() { ctl.abort(); }, ms) : 0;
  var opts = { method: body ? 'POST' : 'GET', signal: ctl ? ctl.signal : undefined };
  if (body) { opts.headers = { 'Content-Type': 'application/json' }; opts.body = JSON.stringify(body); }
  var p = fetch(b.url.replace(/\/+$/, '') + path, opts).then(function(r) {
    if (t) clearTimeout(t);
    if (!r.ok) throw new Error('the bridge answered ' + r.status);
    return r.json();
  }, function(e) {
    if (t) clearTimeout(t);
    throw e;
  });
  p.ctl = ctl;
  return p;
}

// Connect to the bridge at url ('' disconnects). Resolves to its info, or null.
RP.setBridgeUrl = function(url) {
  var b = RP.bridge;
  b.url = String(url || '').trim();
  b.info = null; b.est = null; b.error = null; b.sentCode = null;
  if (b.abort) { b.abort.abort(); b.abort = null; }
  if (!b.url) { b.status = 'off'; RP.bridgeChanged(); return Promise.resolve(null); }
  if (!/^https?:\/\//.test(b.url)) b.url = 'http://' + b.url;
  b.status = 'connecting';
  RP.bridgeChanged();
  var asked = b.url;
  return bridgeFetch('/info', null, 3000).then(function(info) {
    if (b.url !== asked) return null;
    if (!info || info.protocol !== RP.BRIDGE_PROTOCOL) throw new Error('not a route planner bridge (' + RP.BRIDGE_PROTOCOL + ')');
    b.info = info;
    b.status = 'ok';
    RP.bridgeChanged();
    RP.bridgeSchedule(true);
    return info;
  }).catch(function(e) {
    if (b.url !== asked) return null;
    b.status = 'error';
    b.error = e && e.name === 'AbortError' ? 'no answer from ' + b.url : (e && e.message) || String(e);
    RP.bridgeChanged();
    return null;
  });
};

RP.setBridgeLive = function(on) {
  RP.bridge.live = !!on;
  RP.bridgeChanged();
  if (on) RP.bridgeSchedule(true);
};

// The code to send, and the line -> action map, for the active route
RP.bridgeCode = function() {
  var route = RP.getActiveRoute && RP.getActiveRoute();
  if (!route || !RP.generateCodeWithMap) return null;
  var g = RP.generateCodeWithMap(route);
  return g.code ? g : null;
};

// Called whenever the generated code may have changed (updateInstructions,
// on every redraw): only a change of code (re)starts the wait. now: skip
// the wait. code: the code, when the caller has it.
RP.bridgeSchedule = function(now, code) {
  var b = RP.bridge;
  if (b.status !== 'ok' || !b.live || !b.info || !b.info.estimate) return;
  if (code === undefined) { var g = RP.bridgeCode(); code = g ? g.code : ''; }
  if (!now && code === b.seenCode) return;
  b.seenCode = code;
  clearTimeout(b.timer);
  b.timer = setTimeout(RP.bridgeEstimate, now ? 0 : RP.BRIDGE_DEBOUNCE_MS);
};

RP.bridgeEstimate = function() {
  var b = RP.bridge;
  if (b.status !== 'ok') return Promise.resolve(null);
  var g = RP.bridgeCode();
  if (!g) { if (b.est) { b.est = null; RP.bridgeChanged(); } return Promise.resolve(null); }
  if (g.code === b.sentCode) return Promise.resolve(b.est);   // asked already
  if (b.abort) b.abort.abort();
  b.sentCode = g.code;
  b.pending = true;
  RP.bridgeChanged();
  var req = bridgeFetch('/estimate', { code: g.code, actions: g.actions }, 120000);
  b.abort = req.ctl;
  return req.then(function(res) {
    if (b.sentCode !== g.code) return null;          // a newer edit is on its way
    b.abort = null;
    b.pending = false;
    if (res && res.superseded) return null;
    var byId = {};
    (res.actions || []).forEach(function(a) { byId[a.id] = a; });
    var skipped = {};
    (res.skipped || []).forEach(function(s) { if (s.id != null) skipped[s.id] = s.error || 'doesn’t compile'; });
    b.est = {
      code: g.code, ok: !!res.ok, total: res.total_ms, byId: byId, skipped: skipped,
      skippedList: res.skipped || [], warnings: res.warnings || [],
      error: res.ok ? null : (res.error || 'the estimate failed')
    };
    RP.bridgeChanged();
    return b.est;
  }).catch(function(e) {
    if (e && e.name === 'AbortError' && b.sentCode !== g.code) return null;   // replaced
    if (b.sentCode !== g.code) return null;
    b.abort = null;
    b.pending = false;
    b.sentCode = null;                                // try again on the next change
    b.est = { code: g.code, ok: false, byId: {}, skipped: {}, skippedList: [],
              error: e && e.name === 'AbortError' ? 'the bridge took too long' : (e && e.message) || String(e) };
    RP.bridgeChanged();
    return null;
  });
};

// Is the estimate for the code as it is now? (Otherwise it's being redone.)
RP.bridgeFresh = function() {
  var b = RP.bridge;
  return !!b.est && !b.pending && b.est.code === b.sentCode;
};

// Seconds, short: 0.93 s, 12.4 s
RP.formatSeconds = function(ms) {
  if (ms == null || !isFinite(ms)) return '';
  var s = ms / 1000;
  return (s < 10 ? s.toFixed(2) : s.toFixed(1)) + ' s';
};

// What a time can be trusted for, in words (the bridge's flags)
RP.bridgeFlagText = function(flags) {
  var t = [];
  (flags || []).forEach(function(f) {
    if (f === 'guess') t.push('a guess (depends on what the sensors see)');
    else if (f === 'unchecked') t.push('not yet checked against the real robot');
    else if (f === 'unfinished') t.push('didn’t finish in the simulation');
    else t.push(f);
  });
  return t.join('; ');
};

// The route list's time for one action, or null (route-ui.js)
RP.actionTimeEl = function(act) {
  var b = RP.bridge;
  if (b.status !== 'ok' || !b.est || typeof document === 'undefined') return null;
  var e = b.est.byId[act.id], skip = b.est.skipped[act.id];
  if (!e && !skip) return null;
  var span = document.createElement('span');
  span.className = 'act-time' + (RP.bridgeFresh() ? '' : ' is-stale');
  if (skip && !e) {
    span.textContent = '—';
    span.title = 'Not timed: this line doesn’t compile for the robot (' + skip + ')';
    return span;
  }
  var flags = e.flags || [];
  span.textContent = e.ms < 1 ? '\u2014'
                   : (flags.indexOf('guess') >= 0 ? '~' : '') + RP.formatSeconds(e.ms);
  if (flags.length) span.classList.add('is-' + flags[0]);
  span.title = (e.labels || []).join(', ') + (flags.length ? ' — ' + RP.bridgeFlagText(flags) : '') +
               (skip ? '; part of it doesn’t compile (' + skip + ')' : '');
  return span;
};

// " · 12.4 s" for the route's status line, or what's going on
RP.routeTimeText = function() {
  var b = RP.bridge;
  if (b.status !== 'ok' || !b.live) return '';
  if (!b.est) return b.pending ? ' · timing…' : '';
  if (!b.est.ok) return ' · no time';
  var n = b.est.skippedList.length;
  return ' · ' + RP.formatSeconds(b.est.total) + (n ? ' (' + n + ' line' + (n === 1 ? '' : 's') + ' left out)' : '') +
         ((b.est.warnings || []).length ? ' \u26a0' : '') + (RP.bridgeFresh() ? '' : ' …');
};
RP.routeTimeTitle = function() {
  var b = RP.bridge;
  if (b.status !== 'ok' || !b.est) return '';
  if (!b.est.ok) return 'No estimate: ' + b.est.error;
  var t = 'Estimated by ' + (b.info.name || 'the robot bridge') + '.';
  (b.est.warnings || []).forEach(function(w) { t += '\n\u26a0 ' + w; });
  b.est.skippedList.forEach(function(sk) { t += '\nLine ' + sk.line + ' left out: ' + sk.error; });
  return t;
};

// Send the route's code to the robot (the bridge builds / uploads it)
RP.bridgeDeploy = function() {
  var b = RP.bridge;
  if (b.status !== 'ok' || !b.info || !b.info.deploy) return Promise.resolve(false);
  var g = RP.bridgeCode();
  if (!g) { RP.showMessage('There’s no code to send yet.'); return Promise.resolve(false); }
  var flashes = !!b.info.upload;
  return RP.askConfirm({
    title: 'Send the route to the robot?',
    text: (b.info.name || 'The bridge') + (flashes
      ? ' puts the code in the robot program, builds it and uploads it to the robot.'
      : ' puts the code in the robot program and builds it (it isn’t set to upload).'),
    ok: flashes ? 'Send and upload' : 'Send'
  }).then(function(ok) {
    if (!ok) return false;
    var job = RP.startJob ? RP.startJob('Sending to the robot', { immediate: true }).stage(0, 0.95, 20000) : null;
    return bridgeFetch('/deploy', { code: g.code }, 600000).then(function(res) {
      if (job) job.done();
      var tail = String(res.log || '').trim().split('\n').slice(-6).join('\n');
      RP.showMessage((res.ok ? (res.message || 'Sent.') : (res.error || 'It didn’t work.')) + (tail ? '\n\n' + tail : ''),
                     { title: res.ok ? 'Sent to the robot' : 'Couldn’t send it' });
      return !!res.ok;
    }, function(e) {
      if (job) job.done();
      RP.showMessage((e && e.message) || String(e), { title: 'Couldn’t send it' });
      return false;
    });
  });
};

// Settings saved with the project
RP.bridgeSettings = function() { return { url: RP.bridge.url, live: RP.bridge.live }; };
RP.applyBridgeSettings = function(s) {
  s = s || {};
  RP.bridge.live = s.live !== false;
  return RP.setBridgeUrl(s.url || '');
};

// Something about the bridge changed: show it
RP.bridgeChanged = function() {
  if (RP.syncBridgeControls) RP.syncBridgeControls();
  if (RP.updateRouteModePanel) RP.updateRouteModePanel();
};

// ---- Config > General > Robot bridge, and the code panel's Send button ----
RP.syncBridgeControls = function() {
  if (typeof document === 'undefined' || !document.getElementById) return;
  var b = RP.bridge;
  var url = document.getElementById('bridge-url');
  if (url && document.activeElement !== url) url.value = b.url;
  var live = document.getElementById('bridge-live');
  if (live) live.checked = b.live;
  var st = document.getElementById('bridge-status');
  if (st) {
    st.textContent = b.status === 'off' ? 'Not connected.'
      : b.status === 'connecting' ? 'Connecting…'
      : b.status === 'ok' ? 'Connected: ' + (b.info.name || 'bridge') + (b.info.notes ? ' — ' + b.info.notes : '')
      : 'Not connected: ' + b.error;
    st.className = 'hint bridge-status is-' + b.status;
  }
  var send = document.getElementById('btn-send-robot');
  if (send) send.style.display = b.status === 'ok' && b.info && b.info.deploy ? '' : 'none';
};

RP.wireBridgeControls = function() {
  var url = document.getElementById('bridge-url');
  var go = document.getElementById('bridge-connect');
  if (go && url) go.addEventListener('click', function() { RP.setBridgeUrl(url.value); });
  if (url) url.addEventListener('keydown', function(e) { if (e.key === 'Enter') RP.setBridgeUrl(url.value); });
  var live = document.getElementById('bridge-live');
  if (live) live.addEventListener('change', function() { RP.setBridgeLive(live.checked); });
  var send = document.getElementById('btn-send-robot');
  if (send) send.addEventListener('click', function(e) { e.stopPropagation(); RP.bridgeDeploy(); });
  RP.syncBridgeControls();
};
