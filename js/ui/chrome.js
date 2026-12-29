/* ========================================================================
   chrome.js - Menus, dialog tabs and the resizable bottom dock.

   Pure presentation: nothing here reads or writes planner state, so it
   can be loaded anywhere after icons.js.

   Menus open on CLICK, not hover. The old hover dropdowns opened whenever
   the pointer crossed the top bar on its way to the canvas, and could not
   be opened at all on a touch screen. Once one menu is open, hovering a
   neighbouring trigger switches to it, the way a desktop menu bar does.
   ======================================================================== */
var RP = window.RP || {};

(function() {
  var openMenu = null;

  function setOpen(menu, open) {
    menu.classList.toggle('open', open);
    var trig = menu.querySelector('.menu-trigger');
    if (trig) trig.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  RP.closeMenus = function() {
    if (openMenu) setOpen(openMenu, false);
    openMenu = null;
  };

  function openOne(menu) {
    if (openMenu === menu) return;
    RP.closeMenus();
    setOpen(menu, true);
    openMenu = menu;
  }

  var menus = document.querySelectorAll('.menu');
  for (var i = 0; i < menus.length; i++) {
    (function(menu) {
      var trig = menu.querySelector('.menu-trigger');
      if (!trig) return;
      trig.addEventListener('click', function(e) {
        e.stopPropagation();
        if (openMenu === menu) RP.closeMenus(); else openOne(menu);
      });
      trig.addEventListener('mouseenter', function() {
        if (openMenu && openMenu !== menu) openOne(menu);
      });
      // Choosing an item is the end of the menu's job. The file <input>
      // sits on top of its button, so its click lands here too.
      var pop = menu.querySelector('.menu-pop');
      if (pop) pop.addEventListener('click', function() { RP.closeMenus(); });
    })(menus[i]);
  }

  document.addEventListener('click', function(e) {
    if (openMenu && !openMenu.contains(e.target)) RP.closeMenus();
  });
  // Capture phase, so an open menu swallows Escape before the canvas
  // shortcuts see it — otherwise closing a menu would also drop the
  // current selection.
  window.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && openMenu) {
      RP.closeMenus();
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);

  // ---- choice dialog --------------------------------------------------
  // A question with named answers, for where OK / Cancel would not say what
  // either one does.  opts: { title, text, choices: [{ id, label, hint,
  // primary, danger }] }.  Resolves to the chosen id, or null if cancelled.
  RP.openChoiceDialog = function(opts) {
    return new Promise(function(resolve) {
      var back = document.createElement('div');
      back.id = 'choice-backdrop';
      var dlg = document.createElement('div');
      dlg.id = 'choice-dialog';
      dlg.setAttribute('role', 'dialog');
      dlg.setAttribute('aria-modal', 'true');
      dlg.setAttribute('aria-label', opts.title);
      dlg.innerHTML = '<h3>' + RP.escapeHtml(opts.title) + '</h3>' +
        (opts.text ? '<p>' + RP.escapeHtml(opts.text) + '</p>' : '') +
        opts.choices.map(function(c) {
          return '<button type="button" class="cd-choice' + (c.primary ? ' primary' : '') +
            (c.danger ? ' danger' : '') + '" data-choice="' + c.id + '"><b>' + RP.escapeHtml(c.label) + '</b>' +
            (c.hint ? '<small>' + RP.escapeHtml(c.hint) + '</small>' : '') + '</button>';
        }).join('') +
        '<div class="cd-actions"><button type="button" class="pill-btn" data-choice="">Cancel</button></div>';
      function done(id) {
        window.removeEventListener('keydown', key, true);
        back.remove();
        dlg.remove();
        resolve(id || null);
      }
      // Capture phase: no shortcut may reach the canvas behind the dialog.
      function key(e) {
        if (e.key === 'Escape') { e.preventDefault(); done(null); }
        if (e.key === 'Tab') {
          var bs = [].slice.call(dlg.querySelectorAll('button'));
          var at = bs.indexOf(document.activeElement);
          bs[(at + (e.shiftKey ? -1 : 1) + bs.length) % bs.length].focus();
          e.preventDefault();
        }
        e.stopPropagation();
      }
      [].forEach.call(dlg.querySelectorAll('button'), function(b) {
        b.addEventListener('click', function() { done(b.getAttribute('data-choice')); });
      });
      back.addEventListener('mousedown', function() { done(null); });
      window.addEventListener('keydown', key, true);
      document.body.appendChild(back);
      document.body.appendChild(dlg);
      (dlg.querySelector('.primary') || dlg.querySelector('.cd-actions button')).focus();
    });
  };

  // ---- tabs (the Config dialog) ---------------------------------
  var tabBtns = document.querySelectorAll('[data-tab-target]');
  for (var t = 0; t < tabBtns.length; t++) {
    (function(btn) {
      btn.addEventListener('click', function() {
        var group = btn.closest('[data-tabs]');
        if (!group) return;
        var name = btn.getAttribute('data-tab-target');
        var bs = group.querySelectorAll('[data-tab-target]');
        for (var j = 0; j < bs.length; j++) {
          var on = bs[j] === btn;
          bs[j].classList.toggle('active', on);
          bs[j].setAttribute('aria-selected', on ? 'true' : 'false');
        }
        var panes = group.querySelectorAll('[data-tab-pane]');
        for (var k = 0; k < panes.length; k++) {
          panes[k].classList.toggle('hidden', panes[k].getAttribute('data-tab-pane') !== name);
        }
      });
    })(tabBtns[t]);
  }

  // ---- empty canvas ----------------------------------------------------
  // The same two actions as the File menu, where a first-time user is
  // actually looking. They forward to the real controls rather than
  // duplicating what those do.
  var emptyImg = document.getElementById('empty-open-image');
  if (emptyImg) emptyImg.addEventListener('click', function() {
    var fi = document.getElementById('file-input');
    if (fi) fi.click();
  });
  var emptyProj = document.getElementById('empty-open-project');
  if (emptyProj) emptyProj.addEventListener('click', function() {
    var op = document.getElementById('btn-open-project');
    if (op) op.click();
  });

  // ---- resizable bottom dock ------------------------------------------
  // The generated code is the thing you read most in Route mode, and a
  // fixed 180px showed about eight lines of it. Drag the top edge. (Not
  // remembered between sessions: the app keeps nothing in browser
  // storage — see the localStorage check in tests/boot.js.)
  var DOCK_MIN = 90;
  var handle = document.getElementById('dock-resize');
  var dock = document.getElementById('side-panels');
  function setDockHeight(px) {
    var max = Math.max(DOCK_MIN, window.innerHeight - 260);
    px = Math.max(DOCK_MIN, Math.min(max, px));
    dock.style.setProperty('--dock-h', px + 'px');
    return px;
  }
  if (handle && dock && dock.style && dock.style.setProperty) {
    handle.addEventListener('pointerdown', function(e) {
      e.preventDefault();
      var startY = e.clientY;
      // --dock-h is the panel BODY height; the dock itself is taller by
      // its headers and padding. The default is a clamp() expression, so
      // read the height a body actually rendered at rather than the var.
      var body = dock.querySelector('.side-panel:not(.collapsed) .side-panel-body');
      var startH = body ? body.getBoundingClientRect().height : 190;
      handle.classList.add('dragging');
      function move(ev) { setDockHeight(startH + (startY - ev.clientY)); }
      function up() {
        handle.classList.remove('dragging');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      }
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  // ---- version (File menu) --------------------------------------------
  // A built copy knows its commit (build.js); the online one is always the
  // latest; the loose sources say so.
  var ver = document.getElementById('menu-version');
  if (ver) {
    var b = window.RP_BUILD;
    ver.textContent = b && b.sha ? 'Version ' + b.sha + ' · ' + b.date
      : (b ? 'Built ' + b.date
      : (typeof location !== 'undefined' && /^https?:/.test(location.protocol) ? 'Online version · always the latest' : 'Running from source'));
    var dl = document.getElementById('link-download-offline');
    if (dl && b) dl.querySelector('span').textContent = 'Download the latest copy';
  }

  // ---- side bars: drag their inner edge to resize --------------------------
  // The widths are the --left-w / --right-w the layout already uses; the
  // canvas follows by itself (main.js watches its size). Double-click resets.
  [['left-split', '--left-w', 1], ['right-split', '--right-w', -1]].forEach(function(cfg) {
    var handle = document.getElementById(cfg[0]);
    var side = document.getElementById(cfg[0] === 'left-split' ? 'left-sidebar' : 'right-sidebar');
    if (!handle || !side) return;
    var root = document.documentElement;
    handle.addEventListener('pointerdown', function(e) {
      e.preventDefault();
      var startX = e.clientX, startW = side.getBoundingClientRect().width;
      handle.classList.add('dragging');
      document.body.classList.add('side-resizing');
      function move(ev) {
        var max = Math.max(200, window.innerWidth * 0.45);
        var w = Math.max(180, Math.min(max, startW + cfg[2] * (ev.clientX - startX)));
        root.style.setProperty(cfg[1], Math.round(w) + 'px');
      }
      function up() {
        handle.classList.remove('dragging');
        document.body.classList.remove('side-resizing');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      }
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    handle.addEventListener('dblclick', function() { root.style.removeProperty(cfg[1]); });
  });

  // ---- geometry | constraints (or code) split ---------------------------
  // Drag the gap between the geometry panel and the one beside it. The
  // geometry panel takes a set width; the other one has the rest.
  var split = document.getElementById('dock-split');
  var geo = document.getElementById('panel-geometry');
  if (split && geo && dock) {
    split.addEventListener('pointerdown', function(e) {
      e.preventDefault();
      var startX = e.clientX, startW = geo.getBoundingClientRect().width;
      var total = dock.getBoundingClientRect().width;
      split.classList.add('dragging');
      function move(ev) {
        var w = Math.max(200, Math.min(total - 220, startW + (ev.clientX - startX)));
        geo.style.width = w + 'px';
        geo.classList.add('sized');
      }
      function up() {
        split.classList.remove('dragging');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      }
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    // Only with a panel beside it to share with; alone, it takes the width
    RP.updateDockSplit = function() {
      var other = ['panel-constraints', 'instr-panel'].some(function(id) {
        var p = document.getElementById(id);
        return p && p.style.display !== 'none';
      });
      split.style.display = other ? '' : 'none';
      geo.classList.toggle('sized', other && !!geo.style.width);
    };
    // Double-click: back to half and half
    split.addEventListener('dblclick', function() {
      geo.style.width = '';
      geo.classList.remove('sized');
    });
  }
})();
