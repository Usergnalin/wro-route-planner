/* ========================================================================
   dialogs.js - The app's own message, confirm and text dialogs, in place
   of the browser's alert(), confirm() and prompt(). Same look and keys as
   the constraint value dialog (RP.openValueDialog, which they share the
   #value-dialog styling and slot with): Enter for OK, Escape to cancel,
   nothing reaching the canvas shortcuts behind.

     RP.showMessage(text, { title })                     -> Promise
     RP.askConfirm({ title, text, ok, danger })           -> Promise<bool>
     RP.askText({ title, label, value, ok, required, placeholder })
                                                          -> Promise<string|null>

   Without a page to draw on (the headless tests) they fall back to the
   browser's own, so the same code runs there.
   ======================================================================== */
var RP = window.RP || {};

(function() {
  function hasPage() {
    return typeof document !== 'undefined' && document.body && document.createElement &&
           document.body.appendChild;
  }
  function esc(s) { return RP.escapeHtml ? RP.escapeHtml(String(s)) : String(s); }
  // Line breaks in a message become paragraphs
  function paras(text) {
    return String(text || '').split(/\n\s*\n|\n/).filter(Boolean)
      .map(function(p) { return '<p class="vd-text">' + esc(p) + '</p>'; }).join('');
  }

  // Build the dialog and wire its keys. onOk returns false to keep it open.
  function open(html, onOk, onCancel, focusSel) {
    RP.closeValueDialog();
    var back = document.createElement('div');
    back.id = 'value-backdrop';
    var dlg = document.createElement('div');
    dlg.id = 'value-dialog';
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.innerHTML = html;
    document.body.appendChild(back);
    document.body.appendChild(dlg);
    function ok() { if (onOk() !== false) RP.closeValueDialog(); }
    function cancel() { RP.closeValueDialog(); onCancel(); }
    var okBtn = dlg.querySelector('.vd-ok'), cancelBtn = dlg.querySelector('.vd-cancel');
    if (okBtn) okBtn.addEventListener('click', ok);
    if (cancelBtn) cancelBtn.addEventListener('click', cancel);
    back.addEventListener('mousedown', cancel);
    dlg.addEventListener('keydown', function(e) {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); ok(); }
      else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    });
    var f = dlg.querySelector(focusSel || '.vd-ok');
    if (f) { f.focus(); if (f.select) f.select(); }
    return dlg;
  }
  function actions(okLabel, cancel, danger) {
    return '<div class="vd-actions">' +
      (cancel ? '<button type="button" class="pill-btn vd-cancel">Cancel</button>' : '') +
      '<button type="button" class="pill-btn ' + (danger ? 'danger' : 'primary') + ' vd-ok">' + esc(okLabel || 'OK') + '</button></div>';
  }

  RP.showMessage = function(text, opts) {
    opts = opts || {};
    if (!hasPage()) { if (typeof alert === 'function') alert(text); return Promise.resolve(); }
    return new Promise(function(resolve) {
      open((opts.title ? '<h3>' + esc(opts.title) + '</h3>' : '') + paras(text) + actions('OK', false),
           function() { resolve(); }, function() { resolve(); });
    });
  };

  RP.askConfirm = function(opts) {
    opts = opts || {};
    if (!hasPage()) {
      return Promise.resolve(typeof confirm === 'function' ? !!confirm((opts.title ? opts.title + '\n\n' : '') + (opts.text || '')) : true);
    }
    return new Promise(function(resolve) {
      open('<h3>' + esc(opts.title || 'Are you sure?') + '</h3>' + paras(opts.text) + actions(opts.ok || 'OK', true, opts.danger),
           function() { resolve(true); }, function() { resolve(false); });
    });
  };

  RP.askText = function(opts) {
    opts = opts || {};
    if (!hasPage()) {
      var v = typeof prompt === 'function' ? prompt(opts.label || opts.title || '', opts.value || '') : null;
      return Promise.resolve(v == null ? null : String(v));
    }
    return new Promise(function(resolve) {
      var dlg = open('<h3>' + esc(opts.title || 'Name') + '</h3>' + (opts.text ? paras(opts.text) : '') +
        '<label class="vd-textrow"><span>' + esc(opts.label || 'Name') + '</span>' +
        '<input type="text" id="vd-text" spellcheck="false" placeholder="' + esc(opts.placeholder || '') + '"></label>' +
        '<div class="vd-msg" role="alert"></div>' + actions(opts.ok || 'OK', true),
        function() {
          var v = dlg.querySelector('#vd-text').value.trim();
          if (opts.required && !v) { dlg.querySelector('.vd-msg').textContent = (opts.label || 'Name') + ' can’t be empty'; return false; }
          resolve(v);
        },
        function() { resolve(null); }, '#vd-text');
      var input = dlg.querySelector('#vd-text');
      input.value = opts.value || '';
      input.select();
    });
  };
})();
