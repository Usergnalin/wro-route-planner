/* ========================================================================
   progress.js - The thin bar under the top bar for work that takes a while
   (detecting mat lines, opening a project, reading a photo, saving).

     var job = RP.startJob('Opening project');
     job.stage(0, 0.4, 1500);   // this part: 0-40% of the bar, ~1.5 s
     job.set(0.25);             // or real progress, where it is known
     job.done();                // fills, then fades

   Most of this work can't say how far along it is, so a stage creeps
   towards its end over about the time it is expected to take - fast at
   first, slower as it nears the end, never reaching it - and real progress
   (set) moves it on whenever there is some. It is feedback that something
   is happening and roughly how far, not a promise.

   A job only shows once it has run ~250 ms, so quick ones don't flash it.
   Several at once share the bar: it shows the one furthest behind. The
   label is the bar's tooltip.
   ======================================================================== */
var RP = window.RP || {};

(function() {
  var SHOW_AFTER = 250;
  var jobs = [], raf = 0, shownAt = 0;

  function now() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }

  function el() {
    if (typeof document === 'undefined' || !document.getElementById) return null;
    var b = document.getElementById('progress-bar');
    if (!b && document.body && document.createElement) {
      b = document.createElement('div');
      b.id = 'progress-bar';
      b.setAttribute('role', 'progressbar');
      b.setAttribute('aria-valuemin', '0');
      b.setAttribute('aria-valuemax', '100');
      b.innerHTML = '<div class="pb-fill"></div>';
      document.body.appendChild(b);
    }
    return b;
  }

  // Where a job is, 0..1
  function valueOf(j) {
    if (j.finished) return 1;
    var v = j.value;
    if (j.st) {
      var t = (now() - j.st.at) / Math.max(1, j.st.ms);
      var creep = j.st.from + (j.st.to - j.st.from) * 0.95 * (1 - Math.exp(-2.2 * t));
      v = Math.max(v, creep);
    }
    return Math.min(0.99, v);
  }

  function frame() {
    raf = 0;
    var b = el();
    var t = now();
    var live = jobs.filter(function(j) { return !j.finished; });
    var visible = live.filter(function(j) { return t - j.started >= SHOW_AFTER; });
    if (!b) { if (live.length) tick(); return; }
    if (visible.length) {
      // the one furthest behind (each read once: they move with time)
      var slowest = visible[0], v = valueOf(slowest);
      for (var k = 1; k < visible.length; k++) { var vk = valueOf(visible[k]); if (vk < v) { v = vk; slowest = visible[k]; } }
      if (!b.classList.contains('active')) { b.classList.add('active'); shownAt = t; }
      b.classList.remove('finishing');
      b.firstChild.style.width = (v * 100).toFixed(1) + '%';
      b.title = slowest.label + '…';
      b.setAttribute('aria-valuenow', Math.round(v * 100));
      b.setAttribute('aria-label', slowest.label);
    } else if (b.classList.contains('active') && !live.length) {
      // all done: fill, then fade
      b.classList.add('finishing');
      b.firstChild.style.width = '100%';
      b.classList.remove('active');
      setTimeout(function() { if (!b.classList.contains('active')) { b.classList.remove('finishing'); b.firstChild.style.width = '0%'; } }, 450);
    }
    jobs = live;
    if (live.length) tick();
  }
  function tick() {
    if (raf) return;
    if (typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(frame);
    else raf = setTimeout(frame, 50);
  }

  // opts.immediate: show at once, for work that is about to block the page
  // (it can't paint the bar while it runs, so it must already be up)
  RP.startJob = function(label, opts) {
    var j = {
      label: label || 'Working', started: now() - (opts && opts.immediate ? SHOW_AFTER : 0), value: 0, st: null, finished: false,
      // This part of the job runs from `from` to `to` of the bar, for about ms
      stage: function(from, to, ms) {
        j.value = Math.max(j.value, from);
        j.st = { from: from, to: to, ms: ms || 1000, at: now() };
        tick();
        return j;
      },
      // Real progress, 0..1 of the whole job
      set: function(v) { if (isFinite(v)) j.value = Math.max(j.value, Math.min(1, v)); tick(); return j; },
      done: function() { if (!j.finished) { j.finished = true; tick(); } return j; }
    };
    jobs.push(j);
    tick();
    return j;
  };

  // Run fn once the page has painted (the bar up) - before work that blocks
  RP.afterPaint = function(fn) {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(function() { setTimeout(fn, 0); });
    else setTimeout(fn, 0);
  };

  // Is anything running? (tests, and anything that wants to wait)
  RP.jobsRunning = function() { return jobs.filter(function(j) { return !j.finished; }).length; };
  RP._jobValue = valueOf;
})();
