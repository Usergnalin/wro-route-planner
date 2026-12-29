/* ========================================================================
   autosave.js - Saving to a file on disk, and replacing the photo.

   Uses a fake file handle with the parts of the File System Access API the
   app touches, including what makes it awkward: permission can be missing,
   writes can fail, and something else can change the file.

     node tests/autosave.js
   ======================================================================== */
'use strict';

const { loadApp, appFiles, makeRunner, assert } = require('./harness');
const { check, report } = makeRunner('autosave + photo');

const flushTasks = async () => { for (let i = 0; i < 30; i++) await null; };

function fakeFile(name) {
  const f = {
    name, text: '', mtime: 1, writes: 0, fail: null, permission: 'granted',
    getFile: async () => ({ name, lastModified: f.mtime, text: f.text }),
    requestPermission: async () => f.permission,
    createWritable: async () => {
      if (f.fail) { const e = new Error(f.fail); e.name = f.fail; throw e; }
      let buf = '';
      return { write: async (t) => { buf += t; }, abort: async () => {},
               close: async () => { f.text = buf; f.mtime++; f.writes++; } };
    }
  };
  return f;
}

function fresh(picker = true) {
  const ctx = loadApp(appFiles());
  const RP = ctx.RP;
  ['render', 'resetView', 'updateLayerList', 'updateInfoPanel', 'updateInstructions',
   'updateConstraintPanel', 'updateRouteSelect', 'updateSideRouteList',
   'updateCodeConfigFromUI', 'updateRobotUI', 'updateCodeConfigUI', 'refreshSketchUI']
    .forEach(k => { RP[k] = function () {}; });
  ctx.Image = function () {
    let src;
    Object.defineProperty(this, 'src', { get: () => src, set: (v) => {
      src = v;
      const m = /(\d+)x(\d+)/.exec(v);
      this.naturalWidth = +m[1]; this.naturalHeight = +m[2];
      this.onload();
    } });
  };
  ctx.FileReader = function () {
    this.readAsText = (f) => { this.onload({ target: { result: f.text } }); };
  };
  ctx.alerts = [];
  ctx.alert = (m) => ctx.alerts.push(m);
  if (picker) {
    ctx.disk = fakeFile('mat.json');
    ctx.showSaveFilePicker = async () => ctx.disk;
    ctx.showOpenFilePicker = async () => [ctx.disk];
  }
  // Answers dialogs with ctx.answer and records what was asked.
  ctx.asked = [];
  RP.openChoiceDialog = async (o) => { ctx.asked.push(o); return ctx.answer; };
  RP.loadImageFromDataUrl('photo-2000x1000');
  return { ctx, RP };
}
async function savedProject() {
  const t = fresh();
  t.RP.addConstructionLine(100, 100, 500, 100);
  assert(await t.RP.saveProject(), 'first save');
  return t;
}
const settle = async (RP) => { RP.autosaveTick(); RP.autosaveTick(); await flushTasks(); };
const lineCount = (text) => Object.values(JSON.parse(text).sketch.entities).filter(e => e.type === 'line').length;

// makeRunner is synchronous; run the async bodies first and hand it results.
const cases = [];
const test = (name, fn) => cases.push([name, fn]);

test('a fresh photo is not unsaved work; drawing on it is', async () => {
  const { RP } = fresh();
  assert(!RP.isDirty(), 'photo only');
  RP.addConstructionLine(0, 0, 100, 0);
  assert(RP.isDirty(), 'a line is work');
});

test('nothing is written until a file is chosen', async () => {
  const { ctx, RP } = fresh();
  RP.addConstructionLine(0, 0, 100, 0);
  await settle(RP);
  assert(ctx.disk.writes === 0, 'wrote without being asked');
  assert(RP.saveStatus().text === 'Not saved', 'says so');
});

test('after one save, edits go to the same file by themselves', async () => {
  const { ctx, RP } = await savedProject();
  assert(lineCount(ctx.disk.text) === 1 && !RP.isDirty(), 'saved');
  RP.addConstructionLine(100, 300, 500, 300);
  await settle(RP);
  assert(ctx.disk.writes === 2 && lineCount(ctx.disk.text) === 2, 'autosaved');
  assert(RP.saveStatus().text === 'Saved', RP.saveStatus().text);
  await settle(RP);
  assert(ctx.disk.writes === 2, 'no change, no write');
});

test('edits that make no undo step are caught too', async () => {
  const { ctx, RP } = await savedProject();
  RP.display.badges = 'always';
  RP.robotConfig.driftPerMm = 0.02;
  await settle(RP);
  const d = JSON.parse(ctx.disk.text);
  assert(d.display.badges === 'always' && d.robotConfig.driftPerMm === 0.02, 'not saved');
});

test('undoing back to the saved state is not a change', async () => {
  const { RP } = await savedProject();
  RP.pushHistory('x');
  RP.addConstructionLine(100, 300, 500, 300);
  assert(RP.isDirty(), 'changed');
  RP.undo();
  assert(!RP.isDirty(), 'back to what is on disk');
});

test('a saved file opens as the same project, and keeps autosaving', async () => {
  const { ctx, RP } = await savedProject();
  const before = JSON.stringify(RP.projectData());
  const t = fresh();
  t.ctx.disk = ctx.disk;
  t.ctx.showOpenFilePicker = async () => [ctx.disk];
  await t.RP.pickProject();
  assert(JSON.stringify(t.RP.projectData()) === before, 'round trip');
  t.RP.addConstructionLine(100, 300, 500, 300);
  await settle(t.RP);
  assert(lineCount(ctx.disk.text) === 2, 'autosaves to the opened file');
});

test('a file changed elsewhere is not overwritten', async () => {
  const { ctx, RP } = await savedProject();
  ctx.disk.text = 'other tab'; ctx.disk.mtime = 99;
  RP.addConstructionLine(100, 300, 500, 300);
  await settle(RP);
  await settle(RP);
  assert(ctx.disk.text === 'other tab', 'overwrote it');
  assert(RP.saveStatus().text === 'File changed elsewhere', RP.saveStatus().text);
  ctx.answer = 'over';
  assert(await RP.saveProject() && lineCount(ctx.disk.text) === 2, 'overwrites when told to');
});

test('a failed write stays unsaved, says so, and a later save recovers', async () => {
  const { ctx, RP } = await savedProject();
  ctx.disk.fail = 'NotFoundError';
  RP.addConstructionLine(100, 300, 500, 300);
  await settle(RP);
  assert(RP.isDirty() && RP.saveStatus().text === 'Save failed', RP.saveStatus().text);
  ctx.disk.fail = null;
  assert(await RP.saveProject() && !RP.isDirty(), 'recovers');
});

test('without write permission it asks for a click', async () => {
  const { ctx, RP } = await savedProject();
  ctx.disk.fail = 'NotAllowedError';
  RP.addConstructionLine(100, 300, 500, 300);
  await settle(RP);
  assert(RP.saveStatus().text === 'Allow autosave', RP.saveStatus().text);
});

test('switched off, only an explicit save writes', async () => {
  const { ctx, RP } = await savedProject();
  RP.setAutosave(false);
  RP.addConstructionLine(100, 300, 500, 300);
  await settle(RP);
  assert(ctx.disk.writes === 1 && RP.saveStatus().text === 'Unsaved changes', 'autosaved anyway');

  // Leaving the project must ask rather than write behind the user's back.
  ctx.answer = null;
  await RP.pickProject();
  assert(ctx.disk.writes === 1 && ctx.asked.length === 1, 'opening another project');
  await RP.openImage('other-800x600');
  assert(/unsaved/.test(ctx.asked[1].choices[1].hint), 'new project should warn');

  assert(await RP.saveProject() && lineCount(ctx.disk.text) === 2, 'Ctrl+S still saves');
  const t = fresh();
  await t.RP.openProject({ text: ctx.disk.text });
  assert(t.RP.autosaveOn === false, 'the setting travels with the project');
  t.RP.loadImageFromDataUrl('other-800x600');
  assert(t.RP.autosaveOn, 'a new project starts with it on');

  RP.setAutosave(true);
  await settle(RP);
  assert(JSON.parse(ctx.disk.text).autosave === true, 'back on');
});

test('a new project never touches the old one\'s file', async () => {
  const { ctx, RP } = await savedProject();
  RP.addConstructionLine(100, 300, 500, 300);      // not autosaved yet
  ctx.answer = 'new';
  await RP.openImage('other-800x600');
  assert(lineCount(ctx.disk.text) === 2, 'last edits were saved first');
  const kept = ctx.disk.text;
  RP.addConstructionLine(0, 0, 50, 0);
  await settle(RP);
  assert(ctx.disk.text === kept, 'the old file was written to');
});

test('replacing the photo keeps the project and lines up by width', async () => {
  const { ctx, RP } = await savedProject();
  const before = JSON.stringify([RP.projectData().sketch, RP.calibration]);
  ctx.answer = 'replace';
  await RP.openImage('better-4000x2000');
  assert(JSON.stringify([RP.projectData().sketch, RP.calibration]) === before, 'project changed');
  assert(RP.imgDataUrl === 'better-4000x2000' && RP.imgNaturalW === 2000 && RP.imgNaturalH === 1000, 'scaled');
  await settle(RP);
  const t = fresh();
  await t.RP.openProject({ text: ctx.disk.text });
  assert(t.RP.imgNaturalW === 2000 && t.RP.imgNaturalH === 1000, 'size survives save and open');
  RP.undo();
  assert(RP.imgDataUrl === 'photo-2000x1000', 'undo brings the old photo back');
  RP.redo();
  assert(RP.imgDataUrl === 'better-4000x2000', 'and redo the new one');
});

test('cancelling the photo question changes nothing', async () => {
  const { ctx, RP } = await savedProject();
  ctx.answer = null;
  await RP.openImage('other-800x600');
  assert(RP.imgDataUrl === 'photo-2000x1000' && !RP.isDirty(), 'changed');
});

test('opening over unsaved work asks first', async () => {
  const { ctx, RP } = fresh();
  RP.addConstructionLine(0, 0, 100, 0);
  let picked = false;
  ctx.showOpenFilePicker = async () => { picked = true; return [ctx.disk]; };
  ctx.answer = null;
  await RP.pickProject();
  assert(ctx.asked.length === 1 && !picked && RP.isDirty(), 'should have stopped');
});

test('a file without imageSize (older saves) uses the photo\'s own size', async () => {
  const { ctx } = await savedProject();
  const d = JSON.parse(ctx.disk.text);
  delete d.imageSize;
  const t = fresh();
  await t.RP.openProject({ text: JSON.stringify(d) });
  assert(t.RP.imgNaturalW === 2000 && t.RP.imgNaturalH === 1000, 'size');
});

test('an older save\'s start marker is dropped: the route\'s first move is the start', async () => {
  const { ctx } = await savedProject();
  const d = JSON.parse(ctx.disk.text);
  d.robotConfig = { driftPerMm: 0.01, startPos: { x: 5, y: 5 }, startHeading: 90 };
  const t = fresh();
  await t.RP.openProject({ text: JSON.stringify(d) });
  assert(!('startPos' in t.RP.robotConfig) && !('startHeading' in t.RP.robotConfig), 'marker gone');
  assert(t.RP.robotConfig.driftPerMm === 0.01, 'the rest kept');
});

test('browsers without file access still download, and know it', async () => {
  const { ctx, RP } = fresh(false);
  RP.addConstructionLine(0, 0, 100, 0);
  assert(RP.saveStatus().text === 'Unsaved changes', RP.saveStatus().text);
  RP.askText = async () => 'My mat';   // the name, asked in an app dialog
  assert(await RP.saveProject() && !RP.isDirty(), 'downloaded');
  assert(RP.saveStatus().text === 'Saved', RP.saveStatus().text);
});

test('without file access the setting shows manual, but the project keeps its own', async () => {
  const { ctx, RP } = fresh(false);
  const select = { value: 'on' };
  ctx.document.getElementById = (id) => id === 'autosave-mode' ? select : null;
  RP.setAutosave(true);
  assert(select.value === 'off', 'should show what really happens');
  assert(RP.projectData().autosave === true, 'the saved setting must not change');
});

(async () => {
  const warn = console.warn;
  console.warn = () => {};             // failures here are on purpose
  for (const [name, fn] of cases) {
    let err = null;
    try { await fn(); } catch (e) { err = e; }
    check(name, () => { if (err) throw err; });
  }
  console.warn = warn;
  if (!report()) process.exitCode = 1;
})();
