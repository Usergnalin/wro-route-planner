/* ========================================================================
   run.js - Run every test suite.

     node tests/run.js
   ======================================================================== */
'use strict';

const { execFileSync } = require('child_process');
const path = require('path');

const SUITES = ['boot.js', 'sketch.js', 'construction.js', 'sketch-ui.js',
                'route.js', 'documents.js', 'sim.js', 'action.js', 'route-ui.js', 'field.js', 'curve.js', 'smooth.js', 'ranges.js', 'polyline.js', 'sparse.js', 'reference.js', 'line-detect.js', 'start-area.js', 'autosave.js', 'bridge.js', 'colors.js', 'hotkeys.js', 'golden.js', 'build.js'];
let failed = 0;

for (const suite of SUITES) {
  try {
    const out = execFileSync(process.execPath, [path.join(__dirname, suite)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    process.stdout.write(out);
    // A suite that exits without its PASS line never got to the end (an
    // await that never settled, say): that is a failure, not a pass
    if (!/^PASS\b/m.test(out)) { failed++; console.log('FAIL  ' + suite + ': exited without reporting'); }
  } catch (e) {
    failed++;
    if (e.stdout) process.stdout.write(e.stdout);
    if (e.stderr) process.stderr.write(e.stderr);
  }
}

console.log(failed === 0 ? '\nAll suites passed.' : '\n' + failed + ' suite(s) failed.');
if (failed) process.exitCode = 1;
