/* ========================================================================
   hotkeys.js - Changeable keyboard shortcuts (js/ui/hotkeys.js).

     node tests/hotkeys.js
   ======================================================================== */
'use strict';

const { loadApp, appFiles, makeRunner, assert } = require('./harness');

const { check, report } = makeRunner('hotkeys');

function fresh() {
  const RP = loadApp(appFiles()).RP;
  ['render', 'updateLayerList', 'updateInfoPanel', 'updateInstructions'].forEach(k => { RP[k] = function () {}; });
  RP.setHotkeys(null);
  return RP;
}
const key = (k, mods) => Object.assign({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, mods || {});
const SKETCH = { mode: 'sketch', tool: 'constrain' };

check('key presses read the way they’re written', () => {
  const RP = fresh();
  assert(RP.comboOf(key('d')) === 'D', 'd');
  assert(RP.comboOf(key('D', { shiftKey: true })) === 'Shift+D', 'Shift+D');
  assert(RP.comboOf(key('z', { ctrlKey: true })) === 'Ctrl+Z', 'Ctrl+Z');
  assert(RP.comboOf(key('Z', { metaKey: true, shiftKey: true })) === 'Ctrl+Shift+Z', 'Cmd+Shift+Z');
  assert(RP.comboOf(key('+', { shiftKey: true })) === '+', 'Shift is how you type +');
  assert(RP.comboOf(key('Tab')) === 'Tab' && RP.comboOf(key('Shift')) === '', 'named / lone modifier');
  assert(RP.normalizeCombo('ctrl+shift+z') === 'Ctrl+Shift+Z' && RP.normalizeCombo('Ctrl++') === 'Ctrl++', 'normalised');
});

check('the defaults do what the old hard-coded keys did, where they did', () => {
  const RP = fresh();
  assert(RP.hotkeyAction(key('d'), SKETCH).constraint === 'distance', 'D: dimension');
  assert(RP.hotkeyAction(key('d'), { mode: 'sketch', tool: 'construction' }) === null, 'not while drawing a line');
  assert(RP.hotkeyAction(key('d'), { mode: 'route', tool: 'constrain' }) === null, 'not in Route mode');
  assert(RP.hotkeyAction(key('m'), { mode: 'sketch', tool: 'polyline' }).id === 'polyline.mode', 'M in a polyline');
  assert(RP.hotkeyAction(key('z', { ctrlKey: true }), SKETCH).id === 'undo', 'Ctrl+Z');
  assert(RP.hotkeyAction(key('Z', { ctrlKey: true, shiftKey: true }), SKETCH).id === 'redo', 'Ctrl+Shift+Z: redo too');
  assert(RP.hotkeyAction(key('='), SKETCH).id === 'view.zoomIn', '= zooms in like +');
  assert(RP.hotkeyAction(key('Backspace'), SKETCH).id === 'delete', 'Backspace deletes like Delete');
  assert(RP.hotkeyAction(key('2'), { mode: 'route', tool: 'constrain' }).id === 'mode.route', '2 anywhere');
});

check('a changed key works, and the old one stops', () => {
  const RP = fresh();
  RP.setHotkey('c.distance', 'x');
  assert(RP.hotkeyFor('c.distance') === 'X', 'stored normalised');
  assert(RP.hotkeyAction(key('x'), SKETCH).constraint === 'distance', 'X: dimension');
  assert(RP.hotkeyAction(key('d'), SKETCH) === null, 'D: nothing now');
  RP.setHotkey('c.distance', 'D');
  assert(!('c.distance' in RP.hotkeys), 'back to the default: no override kept');
});

check('a key used twice is shown as a clash; a built-in alternative gives way', () => {
  const RP = fresh();
  RP.setHotkey('c.equal', 'C');
  assert(RP.hotkeyTakenBy('C', 'c.equal').id === 'c.coincident', 'clash found');
  assert(RP.hotkeyTakenBy('9', 'c.equal') === null, 'no clash');
  RP.setHotkey('view.fit', '=');
  assert(RP.hotkeyAction(key('='), SKETCH).id === 'view.fit', '= bound on purpose wins over zoom-in’s alternative');
  RP.setHotkey('undo', '');
  assert(RP.hotkeyAction(key('z', { ctrlKey: true }), SKETCH) === null, 'unbound');
});

check('changed keys are saved with the project, defaults are not', () => {
  const RP = fresh();
  assert(RP.projectData().hotkeys === undefined, 'nothing changed: nothing saved');
  RP.setHotkey('c.distance', 'X');
  assert(JSON.stringify(RP.projectData().hotkeys) === '{"c.distance":"X"}', JSON.stringify(RP.projectData().hotkeys));
  RP.setHotkeys({ 'c.distance': 'D', 'mode.flip': 'Q', 'nonsense': 'Z' });
  assert(JSON.stringify(RP.hotkeys) === '{"mode.flip":"Q"}', 'loading keeps only real changes: ' + JSON.stringify(RP.hotkeys));
});

if (!report()) process.exitCode = 1;
