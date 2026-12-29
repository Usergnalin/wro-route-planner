/* ========================================================================
   bridge.js - The robot bridge client (js/ui/bridge.js) and the line map
   it sends (RP.generateCodeWithMap), against a fake bridge.

     node tests/bridge.js
   ======================================================================== */
'use strict';

const { loadApp, appFiles, makeRunner, assert } = require('./harness');

const { check, report } = makeRunner('robot bridge');
const cases = [];
const test = (name, fn) => cases.push([name, fn]);

function fresh() {
  const ctx = loadApp(appFiles());
  const RP = ctx.RP;
  ['render', 'updateLayerList', 'updateInfoPanel', 'updateInstructions'].forEach(k => { RP[k] = function () {}; });
  RP.calibration = { pixelsPerMm: 2 };
  RP.scale = 1;
  RP.resetSketch();
  RP.undoStack = [];
  RP.redoStack = [];
  return { ctx, RP };
}

// Two joined lines, both in the route
function twoMoves(RP) {
  const a = RP.addConstructionLine(0, 0, 200, 0);
  const b = RP.addConstructionLine(200, 0, 200, 200);
  RP.Sketch.addConstraint(RP.sketch, 'coincident', [a.line.p2, b.line.p1]);
  RP.setEditMode('route');
  const route = RP.getActiveRoute();
  const m1 = RP.addMove(route.id, a.line.id, { move: 'forward' });
  const m2 = RP.addMove(route.id, b.line.id, { move: 'forward' });
  return { route, m1, m2 };
}

// A fake bridge: answers /info, and /estimate from `answer(body)`; each
// reply can be held back until release() to test answers arriving late
function fakeBridge(ctx, answer) {
  const held = [];
  const sent = [];
  ctx.fetch = (url, opts) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    sent.push({ path, body });
    let res;
    if (path === '/info') res = { protocol: 'wro-route-bridge/1', name: 'fake', estimate: true, deploy: true };
    else res = answer(body);
    return new Promise(resolve => {
      const done = () => resolve({ ok: true, status: 200, json: () => Promise.resolve(res) });
      if (path === '/info') done(); else held.push(done);
    });
  };
  return { sent, release: () => { const f = held.shift(); if (f) f(); } };
}

const tick = () => new Promise(r => setTimeout(r, 0));

test('the generated code says which action each line came from', () => {
  const { RP } = fresh();
  const { route, m1, m2 } = twoMoves(RP);
  const g = RP.generateCodeWithMap(route);
  const lines = g.code.split('\n');
  const of = id => g.actions.filter(a => a.id === id).map(a => a.line);
  assert(of(m1.id).length === 1 && of(m2.id).length === 1, 'one line each, got ' + JSON.stringify(g.actions));
  assert(lines[of(m1.id)[0] - 1].indexOf('100') >= 0, 'm1 is the 100 mm line: ' + lines[of(m1.id)[0] - 1]);
  assert(lines[of(m2.id)[0] - 1].indexOf('100') >= 0, 'm2 too (both 100 mm)');
  assert(of(m1.id)[0] < of(m2.id)[0], 'in order');
  assert(RP.generateCode(route) === g.code, 'generateCode is the same code');
});

test('connect, estimate, and the times land on the actions', async () => {
  const { ctx, RP } = fresh();
  const { route, m1, m2 } = twoMoves(RP);
  const fb = fakeBridge(ctx, body => ({
    ok: true, total_ms: 1500,
    actions: body.actions.map(a => ({ id: a.id, ms: a.id === m1.id ? 700 : a.id === m2.id ? 800 : 50, labels: ['x'], flags: [] })),
    skipped: [], warnings: []
  }));
  const info = await RP.setBridgeUrl('localhost:8340');
  assert(info && RP.bridge.status === 'ok', 'connected: ' + RP.bridge.status + ' ' + RP.bridge.error);
  assert(RP.bridge.url === 'http://localhost:8340', 'http:// added');
  const p = RP.bridgeEstimate();
  fb.release();
  const est = await p;
  assert(est && est.ok && est.total === 1500, 'estimate: ' + JSON.stringify(est));
  assert(est.byId[m1.id].ms === 700 && est.byId[m2.id].ms === 800, 'per action');
  assert(RP.bridgeFresh(), 'fresh');
  assert(/1\.50 s/.test(RP.routeTimeText()), 'total in the status: ' + RP.routeTimeText());
  const sentEst = fb.sent.filter(s => s.path === '/estimate');
  assert(sentEst.length === 1 && sentEst[0].body.code === RP.generateCode(route), 'sent the route code');
});

test('an answer for code that has since changed is dropped', async () => {
  const { ctx, RP } = fresh();
  const { route, m1 } = twoMoves(RP);
  let n = 0;
  const fb = fakeBridge(ctx, body => ({ ok: true, total_ms: ++n * 1000, actions: [], skipped: [] }));
  await RP.setBridgeUrl('localhost:8340');
  const first = RP.bridgeEstimate();
  RP.setMoveProps(route.id, m1.id, { reverse: true });   // the code changes meanwhile
  const second = RP.bridgeEstimate();
  fb.release();                                           // the first answer, late
  await first;
  await tick();
  assert(!RP.bridge.est, 'the stale answer is not shown');
  fb.release();
  await second;
  assert(RP.bridge.est && RP.bridge.est.total === 2000, 'the newer one is: ' + JSON.stringify(RP.bridge.est));
});

test('no bridge or a wrong one: nothing is sent, and it says why', async () => {
  const { ctx, RP } = fresh();
  twoMoves(RP);
  ctx.fetch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ hello: 1 }) });
  await RP.setBridgeUrl('localhost:9');
  assert(RP.bridge.status === 'error' && /not a route planner bridge/.test(RP.bridge.error), RP.bridge.error);
  let calls = 0;
  ctx.fetch = () => { calls++; return Promise.reject(new Error('x')); };
  RP.bridgeSchedule(true);
  await tick();
  assert(calls === 0, 'not connected: no estimate asked');
  await RP.setBridgeUrl('');
  assert(RP.bridge.status === 'off' && RP.routeTimeText() === '', 'off');
});

test('skipped lines and warnings reach the list and the status', async () => {
  const { ctx, RP } = fresh();
  const { m1, m2 } = twoMoves(RP);
  const fb = fakeBridge(ctx, body => ({
    ok: true, total_ms: 800,
    actions: [{ id: m2.id, ms: 800, labels: ['curve 90'], flags: ['unchecked'] }],
    skipped: [{ line: body.actions[0].line, id: m1.id, error: 'nope' }],
    warnings: ['The program returns with 1 move not done yet']
  }));
  await RP.setBridgeUrl('localhost:8340');
  const p = RP.bridgeEstimate();
  fb.release();
  await p;
  assert(RP.bridge.est.skipped[m1.id] === 'nope', 'skipped by action');
  assert(/1 line left out/.test(RP.routeTimeText()) && /⚠/.test(RP.routeTimeText()), RP.routeTimeText());
  assert(/not done yet/.test(RP.routeTimeTitle()), 'warning in the tooltip');
  assert(/not yet checked/.test(RP.bridgeFlagText(['unchecked'])), 'flag in words');
});

test('the bridge address is saved with the project', async () => {
  const { ctx, RP } = fresh();
  fakeBridge(ctx, () => ({ ok: true, actions: [] }));
  await RP.setBridgeUrl('localhost:8340');
  RP.setBridgeLive(false);
  const d = RP.projectData();
  assert(d.bridge && d.bridge.url === 'http://localhost:8340' && d.bridge.live === false, JSON.stringify(d.bridge));
});

(async () => {
  for (const [name, fn] of cases) {
    let err = null;
    try { await fn(); } catch (e) { err = e; }
    check(name, () => { if (err) throw err; });
  }
  if (!report()) process.exitCode = 1;
})();
