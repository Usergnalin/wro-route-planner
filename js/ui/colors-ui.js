/* ========================================================================
   colors-ui.js - Config > Appearance > Colours: a hex code per colour
   (RP.COLOR_DEFS in core.js), with a swatch of it. A code that isn't a
   colour is marked and left unapplied; Reset puts every one back.
   ======================================================================== */
var RP = window.RP || {};

RP.renderColorSettings = function() {
  var host = typeof document !== 'undefined' && document.getElementById('color-settings');
  if (!host) return;
  var html = '';
  ['Sketch', 'Route'].forEach(function(group) {
    html += '<h4 class="modal-section">' + group + ' colours</h4><div class="color-grid">';
    RP.COLOR_DEFS.forEach(function(d) {
      if (d.group !== group) return;
      html += '<label class="color-row"><span>' + RP.escapeHtml(d.label) + '</span>' +
              '<input type="text" data-color="' + d.key + '" value="' + RP.colors[d.key] + '" spellcheck="false" maxlength="7">' +
              '<i class="color-swatch" data-swatch="' + d.key + '" style="background:' + RP.colors[d.key] + '"></i></label>';
    });
    html += '</div>';
  });
  html += '<div class="hint">A hex code, like <code>#66ccff</code> or <code>#6cf</code>. Sketch colours are what the solver says about the geometry (Sketch mode); route colours are how a leg is driven (Route mode). Saved with the project.</div>' +
          '<div class="btn-row"><button id="btn-colors-reset" class="pill-btn">Reset colours to defaults</button></div>';
  host.innerHTML = html;

  var inputs = host.querySelectorAll('input[data-color]');
  for (var i = 0; i < inputs.length; i++) {
    inputs[i].addEventListener('input', function() {
      var key = this.getAttribute('data-color'), hex = RP.parseHex(this.value);
      this.classList.toggle('bad', !hex);
      if (!hex) return;
      host.querySelector('[data-swatch="' + key + '"]').style.background = hex;
      RP.setColor(key, hex);
    });
    // Leaving a bad code puts back the colour in use
    inputs[i].addEventListener('change', function() {
      var key = this.getAttribute('data-color');
      if (!RP.parseHex(this.value)) { this.value = RP.colors[key]; this.classList.remove('bad'); }
      else this.value = RP.colors[key];
    });
  }
  var reset = document.getElementById('btn-colors-reset');
  if (reset) reset.addEventListener('click', function() {
    RP.setColors(null);
    RP.colorsChanged();
    RP.renderColorSettings();
  });
};

RP.setColor = function(key, hex) {
  var saved = {};
  RP.COLOR_DEFS.forEach(function(d) { saved[d.key] = RP.colors[d.key]; });
  saved[key] = hex;
  RP.setColors(saved);
  RP.colorsChanged();
};

// Redraw with them (autosave sees the change in the project data)
RP.colorsChanged = function() {
  if (RP.refreshSketchUI && RP.sketch) RP.refreshSketchUI();
  else if (RP.render) RP.render();
};
