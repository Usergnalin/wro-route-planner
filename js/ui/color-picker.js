/* ========================================================================
   color-picker.js - A colour picker: a hue / saturation wheel, a value
   (brightness) slider, a swatch, the hex code, and R G B / H S V fields.

     RP.pickColor({ value: '#87d7ff', title: 'Colour', anchor: el,
                    onInput: function(hex) { ... },   // live, while choosing
                    clearable: true })                // a "None" button
       -> Promise: '#rrggbb', null (cancelled) or '' (None)

   Everything updates everything else as you go; onInput gets each change,
   so what it colours can follow live (and the caller puts it back on
   cancel). Enter or the tick keeps it, Esc or the cross doesn't.
   ======================================================================== */
var RP = window.RP || {};

(function() {
  var WHEEL = 200, SLIDER_W = 16;

  // ---- colour maths ---------------------------------------------------------
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  RP.hsvToRgb = function(h, s, v) {
    h = ((h % 360) + 360) % 360;
    var c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c, r, g, b;
    if (h < 60) { r = c; g = x; b = 0; } else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; } else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; } else { r = c; g = 0; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  };
  RP.rgbToHsv = function(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
    if (d) {
      if (mx === r) h = 60 * (((g - b) / d) % 6);
      else if (mx === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
    }
    return [(h + 360) % 360, mx ? d / mx : 0, mx];
  };
  RP.rgbToHex = function(r, g, b) {
    return '#' + [r, g, b].map(function(v) { return ('0' + clamp(Math.round(v), 0, 255).toString(16)).slice(-2); }).join('');
  };
  RP.hexToRgb = function(hex) {
    var h = RP.parseHex(hex);
    if (!h) return null;
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  };

  // The wheel at full brightness, drawn once
  var wheelImage = null;
  function wheelPixels(ctx) {
    if (wheelImage) return wheelImage;
    var img = ctx.createImageData(WHEEL, WHEEL), R = WHEEL / 2;
    for (var y = 0; y < WHEEL; y++) for (var x = 0; x < WHEEL; x++) {
      var dx = x + 0.5 - R, dy = y + 0.5 - R, d = Math.hypot(dx, dy), i = (y * WHEEL + x) * 4;
      if (d > R) { img.data[i + 3] = 0; continue; }
      var rgb = RP.hsvToRgb(Math.atan2(dy, dx) * 180 / Math.PI, Math.min(1, d / R), 1);
      img.data[i] = rgb[0]; img.data[i + 1] = rgb[1]; img.data[i + 2] = rgb[2];
      img.data[i + 3] = d > R - 1 ? Math.round(255 * (R - d)) : 255;   // a soft edge
    }
    return (wheelImage = img);
  }

  RP.pickColor = function(opts) {
    opts = opts || {};
    if (typeof document === 'undefined' || !document.createElement || !document.body) {
      return Promise.resolve(null);
    }
    var start = RP.hexToRgb(opts.value) || [255, 255, 255];
    var hsv = RP.rgbToHsv(start[0], start[1], start[2]);
    var H = hsv[0], S = hsv[1], V = hsv[2];

    var back = document.createElement('div');
    back.className = 'cp-backdrop';
    var box = document.createElement('div');
    box.className = 'cp';
    box.setAttribute('role', 'dialog');
    box.innerHTML =
      '<div class="cp-top">' +
        '<div class="cp-title">' + RP.escapeHtml(opts.title || 'Colour') + '</div>' +
        '<div class="cp-pick">' +
          '<div class="cp-wheel-wrap"><canvas class="cp-wheel" width="' + WHEEL + '" height="' + WHEEL + '"></canvas><i class="cp-dot"></i></div>' +
          '<div class="cp-slider-wrap"><canvas class="cp-slider" width="' + SLIDER_W + '" height="' + WHEEL + '"></canvas><i class="cp-knob"></i></div>' +
        '</div>' +
        '<div class="cp-bar">' +
          '<i class="cp-swatch"></i>' +
          '<button class="cp-ok" title="Keep (Enter)">' + RP.icon('check') + '</button>' +
          '<button class="cp-cancel" title="Cancel (Esc)">' + RP.icon('close') + '</button>' +
          (opts.clearable ? '<button class="cp-none" title="No colour of its own">None</button>' : '') +
          '<input class="cp-hex" spellcheck="false" maxlength="7">' +
        '</div>' +
      '</div>' +
      '<div class="cp-fields">' +
        ['R', 'G', 'B', 'H', 'S', 'V'].map(function(k) {
          return '<label><span>' + k + '</span><input data-k="' + k + '" inputmode="decimal"></label>';
        }).join('') +
      '</div>';
    back.appendChild(box);
    document.body.appendChild(back);

    // Next to what opened it, on screen; centred without one
    if (opts.anchor && opts.anchor.getBoundingClientRect) {
      var ar = opts.anchor.getBoundingClientRect(), bw = box.offsetWidth || 300, bh = box.offsetHeight || 380;
      var left = clamp(ar.left, 8, window.innerWidth - bw - 8);
      var top = ar.bottom + 6 + bh > window.innerHeight ? ar.top - bh - 6 : ar.bottom + 6;
      box.style.position = 'fixed';
      box.style.left = left + 'px';
      box.style.top = clamp(top, 8, window.innerHeight - bh - 8) + 'px';
      back.classList.add('anchored');
    }

    var wheel = box.querySelector('.cp-wheel'), wctx = wheel.getContext('2d');
    var slider = box.querySelector('.cp-slider'), sctx = slider.getContext('2d');
    var dot = box.querySelector('.cp-dot'), knob = box.querySelector('.cp-knob');
    var swatch = box.querySelector('.cp-swatch'), hexIn = box.querySelector('.cp-hex');
    var fields = {};
    Array.prototype.forEach.call(box.querySelectorAll('.cp-fields input'), function(f) { fields[f.getAttribute('data-k')] = f; });

    function hex() { var c = RP.hsvToRgb(H, S, V); return RP.rgbToHex(c[0], c[1], c[2]); }

    // Draw and fill in everything but the field being typed in
    function update(except) {
      var c = RP.hsvToRgb(H, S, V), hx = RP.rgbToHex(c[0], c[1], c[2]);
      wctx.clearRect(0, 0, WHEEL, WHEEL);
      wctx.putImageData(wheelPixels(wctx), 0, 0);
      if (V < 1) {   // darker: the wheel dims with it
        wctx.globalCompositeOperation = 'source-atop';
        wctx.fillStyle = 'rgba(0,0,0,' + (1 - V) + ')';
        wctx.fillRect(0, 0, WHEEL, WHEEL);
        wctx.globalCompositeOperation = 'source-over';
      }
      var top = RP.hsvToRgb(H, S, 1), grad = sctx.createLinearGradient(0, 0, 0, WHEEL);
      grad.addColorStop(0, RP.rgbToHex(top[0], top[1], top[2]));
      grad.addColorStop(1, '#000');
      sctx.fillStyle = grad;
      sctx.fillRect(0, 0, SLIDER_W, WHEEL);
      var a = H * Math.PI / 180, r = S * WHEEL / 2;
      dot.style.left = (WHEEL / 2 + Math.cos(a) * r) + 'px';
      dot.style.top = (WHEEL / 2 + Math.sin(a) * r) + 'px';
      knob.style.top = ((1 - V) * WHEEL) + 'px';
      swatch.style.background = hx;
      if (except !== hexIn) hexIn.value = hx;
      var vals = { R: c[0], G: c[1], B: c[2], H: Math.round(H), S: +S.toFixed(2), V: +V.toFixed(2) };
      Object.keys(vals).forEach(function(k) { if (fields[k] !== except) fields[k].value = vals[k]; });
      if (opts.onInput) opts.onInput(hx);
    }

    function drag(el, at) {
      el.addEventListener('pointerdown', function(e) {
        e.preventDefault();
        try { el.setPointerCapture(e.pointerId); } catch (err) { /* old browsers */ }
        at(e);
        function move(ev) { at(ev); }
        function up() { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); }
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      });
    }
    drag(wheel, function(e) {
      var rc = wheel.getBoundingClientRect();
      var dx = (e.clientX - rc.left) * WHEEL / rc.width - WHEEL / 2, dy = (e.clientY - rc.top) * WHEEL / rc.height - WHEEL / 2;
      H = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
      S = clamp(Math.hypot(dx, dy) / (WHEEL / 2), 0, 1);
      if (V === 0) V = 1;   // picking a hue on black: show it
      update();
    });
    drag(slider, function(e) {
      var rc = slider.getBoundingClientRect();
      V = clamp(1 - (e.clientY - rc.top) / rc.height, 0, 1);
      update();
    });
    hexIn.addEventListener('input', function() {
      var c = RP.hexToRgb(hexIn.value);
      hexIn.classList.toggle('bad', !c);
      if (!c) return;
      var v = RP.rgbToHsv(c[0], c[1], c[2]);
      H = v[0]; S = v[1]; V = v[2];
      update(hexIn);
    });
    Object.keys(fields).forEach(function(k) {
      fields[k].addEventListener('input', function() {
        var n = parseFloat(fields[k].value);
        if (!isFinite(n)) return;
        if (k === 'R' || k === 'G' || k === 'B') {
          var c = RP.hsvToRgb(H, S, V);
          c['RGB'.indexOf(k)] = clamp(Math.round(n), 0, 255);
          var v = RP.rgbToHsv(c[0], c[1], c[2]);
          H = v[1] ? v[0] : H; S = v[1]; V = v[2];   // grey: keep the hue
        } else if (k === 'H') H = ((n % 360) + 360) % 360;
        else if (k === 'S') S = clamp(n, 0, 1);
        else V = clamp(n, 0, 1);
        update(fields[k]);
      });
    });

    return new Promise(function(resolve) {
      function close(result) {
        document.removeEventListener('keydown', onKey, true);
        if (back.parentNode) back.parentNode.removeChild(back);
        resolve(result);
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(null); }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); close(hex()); }
      }
      document.addEventListener('keydown', onKey, true);
      box.querySelector('.cp-ok').onclick = function() { close(hex()); };
      box.querySelector('.cp-cancel').onclick = function() { close(null); };
      var none = box.querySelector('.cp-none');
      if (none) none.onclick = function() { close(''); };
      back.addEventListener('pointerdown', function(e) { if (e.target === back) close(null); });
      update();
      hexIn.focus();
      hexIn.select();
    });
  };
})();
