/* Chiaki for Samsung TV — PS5-style controls for the video settings.
  * They sit on top of the hidden native <select> elements (which remain the source of
  * truth that saveSettings in app.js reads) and add spatial navigation
  * for the TV remote/gamepad. */
(function() {
  'use strict';

  var UP = 38, DOWN = 40, LEFT = 37, RIGHT = 39;

  var PRESETS = [
    { id: 'fast', label: 'Rápido', v: { res: '3', fps: '30', local: '8000', remote: '5000', codec: 'h264' } },
    { id: 'balanced', label: 'Equilibrado', v: { res: '4', fps: '60', local: '15000', remote: '10000', codec: 'h265' } },
    { id: 'max', label: 'Máxima calidad', v: { res: '4', fps: '60', local: '35000', remote: '20000', codec: 'h265' } }
  ];

  var SELECTS = {
    res: 'setting-resolution',
    fps: 'setting-fps',
    local: 'setting-bitrate-local',
    remote: 'setting-bitrate-remote',
    codec: 'setting-codec'
  };

  var built = false;
  var presetDesc = null;
  var ps4Note = null;
  var PRESET_HELP = 'Elige un punto de partida y afina los detalles si quieres.';
  var PRESET_CUSTOM = 'Personalizado: has cambiado algún detalle.';
  var root = null;
  var profRow = null, profSeg = null, profClear = null, profSig = '';
  function profTarget() { return window.ChiakiProfiles ? window.ChiakiProfiles.target() : ''; }
  function renderProfiles() {
    var P = window.ChiakiProfiles;
    if (!P || !profSeg) return;
    var list = P.consoles();
    // Shown when the quality being edited can reach a PS4.
    if (ps4Note) ps4Note.style.display = list.some(function(c) {
      return !c.ps5 && (!profTarget() || c.host === profTarget());
    }) ? '' : 'none';
    profRow.style.display = list.length ? '' : 'none';
    var sig = profTarget() + '|' + list.map(function(c) { return c.host + (c.has ? '*' : ''); }).join(',');
    if (sig === profSig) return;
    profSig = sig;
    while (profSeg.firstChild) profSeg.removeChild(profSeg.firstChild);
    var items = [{ host: '', name: 'Todas', has: false }].concat(list);
    items.forEach(function(c) {
      var b = el('button', c.host === profTarget() ? 'on' : null, c.name + (c.has ? ' ●' : ''));
      b.type = 'button';
      b.setAttribute('data-nav', '');
      b.addEventListener('click', function() { P.setTarget(c.host); profSig = ''; refresh(); });
      profSeg.appendChild(b);
    });
    var cur = list.filter(function(c) { return c.host === profTarget(); })[0];
    if (cur && cur.has) profSeg.appendChild(profClear);
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function sel(key) { return document.getElementById(SELECTS[key]); }

  function row(title, desc) {
    var r = el('div', 'ps5-row');
    var t = el('div', 'ps5-row-text');
    t.appendChild(el('h4', null, title));
    if (desc) t.appendChild(el('p', null, desc));
    r.appendChild(t);
    return r;
  }

  function setValue(key, value) {
    var s = sel(key);
    if (!s) return;
    s.value = value;
    refresh();
  }

  function buildSegment(key) {
    var s = sel(key);
    var seg = el('div', 'ps5-seg');
    seg.dataset.key = key;
    Array.prototype.forEach.call(s.options, function(opt) {
      var b = el('button', null, opt.text);
      b.type = 'button';
      b.setAttribute('data-nav', '');
      b.dataset.value = opt.value;
      b.addEventListener('click', function() { setValue(key, opt.value); });
      seg.appendChild(b);
    });
    return seg;
  }

  function buildSlider(key) {
    var box = el('div', 'ps5-slider');
    box.tabIndex = 0;
    box.setAttribute('data-nav', '');
    box.setAttribute('role', 'slider');
    box.dataset.key = key;
    var track = el('div', 'ps5-slider-track');
    track.appendChild(el('div', 'ps5-slider-fill'));
    track.appendChild(el('div', 'ps5-slider-thumb'));
    box.appendChild(track);
    box.appendChild(el('span', 'ps5-slider-val', ''));
    return box;
  }

  function build() {
    var page = document.getElementById('settings-page-video');
    if (!page || !sel('res') || !sel('local').options.length) return false;
    root = el('div', 'ps5-video');
    root.id = 'ps5-video-ui';
    // General and Mando hold the settings that are not video; they apply as soon as they are changed.
    var rootGeneral = el('div', 'ps5-video'), rootPad = el('div', 'ps5-video');
    var videoRoot = root;
    root = rootGeneral;

    var lr = row('Idioma', null);
    var lseg = el('div', 'ps5-seg');
    ((window.I18N && window.I18N.langs) || [['es', 'Español'], ['en', 'English']]).forEach(function(l) {
      var b = el('button', l[0] === (window.I18N ? window.I18N.lang : 'es') ? 'on' : null, l[1]);
      b.type = 'button';
      b.setAttribute('data-nav', '');
      b.addEventListener('click', function() {
        if (window.I18N && window.I18N.lang !== l[0]) window.I18N.set(l[0]);
      });
      lseg.appendChild(b);
    });
    lr.appendChild(lseg);
    root.appendChild(lr);

    var ar = row('Conectar al abrir', 'Con una sola consola, se conecta al abrir la app. Cualquier tecla lo cancela.');
    var aseg = el('div', 'ps5-seg');
    var acur = '0';
    try { acur = localStorage.getItem('autoConnect') === '1' ? '1' : '0'; } catch (e) {}
    [['0', 'Apagada'], ['1', 'Activada']].forEach(function(a) {
      var ab = el('button', a[0] === acur ? 'on' : null, a[1]);
      ab.type = 'button';
      ab.setAttribute('data-nav', '');
      ab.addEventListener('click', function() {
        try { localStorage.setItem('autoConnect', a[0]); } catch (e) {}
        Array.prototype.forEach.call(aseg.children, function(x) { x.classList.toggle('on', x === ab); });
        if (window.schedulePersistentBackup) { try { window.schedulePersistentBackup(); } catch (e) {} }
      });
      aseg.appendChild(ab);
    });
    ar.appendChild(aseg);
    root.appendChild(ar);

    // Simple one-of-N setting stored in localStorage and applied at once.
    function choiceRow(title, hint, key, def, options) {
      var r = row(title, hint), sg = el('div', 'ps5-seg'), cur = def;
      try { cur = localStorage.getItem(key) || def; } catch (e) {}
      options.forEach(function(o) {
        var b = el('button', o[0] === cur ? 'on' : null, o[1]);
        b.type = 'button';
        b.setAttribute('data-nav', '');
        b.addEventListener('click', function() {
          try { localStorage.setItem(key, o[0]); } catch (e) {}
          Array.prototype.forEach.call(sg.children, function(x) { x.classList.toggle('on', x === b); });
          if (window.schedulePersistentBackup) { try { window.schedulePersistentBackup(); } catch (e) {} }
        });
        sg.appendChild(b);
      });
      r.appendChild(sg);
      return r;
    }
    root.appendChild(choiceRow('Estadísticas en pantalla', 'Muestra los fps y los Mbps en una esquina mientras juegas.', 'showStats', '0',
      [['0', 'Apagadas'], ['1', 'Activadas']]));
    root.appendChild(choiceRow('Atajo del menú de la partida', 'Cómo abrir el menú con el mando. El botón amarillo de la tele siempre funciona.', 'menuShortcut', 'normal',
      [['normal', 'L1 + R1 + L3 + R3'], ['sticks', 'L3 + R3'], ['off', 'Solo amarillo']]));
    try { var rm = localStorage.getItem('retryMax'); if (rm !== null && rm !== '0' && rm !== '4') localStorage.setItem('retryMax', '4'); } catch (e) {}
    root.appendChild(choiceRow('Reconectar si se corta', 'Si se corta la conexión, la app vuelve a conectar sola con menos calidad.', 'retryMax', '4',
      [['4', 'Sí'], ['0', 'No']]));
    // TV Game Mode: only offered when the optional DualSense bridge answers on this TV.
    var gmRow = choiceRow('Modo juego de la tele', 'Reduce el retraso de la imagen. Se activa solo durante la partida y se apaga al salir. Necesita el puente del DualSense.', 'gameMode', '1',
      [['1', 'Sí'], ['0', 'No']]);
    gmRow.style.display = 'none';
    root.appendChild(gmRow);
    try {
      var gx = new XMLHttpRequest();
      gx.open('GET', 'http://127.0.0.1:8196/state', true);
      gx.timeout = 1500;
      gx.onreadystatechange = function() {
        if (gx.readyState !== 4 || gx.status !== 200) return;
        try { if (JSON.parse(gx.responseText).gameMode === 'unavailable') return; } catch (e) { return; }
        gmRow.style.display = '';
      };
      gx.send();
    } catch (e) {}
    root = rootPad;

    var hr = row('Vibración del mando', 'Intensidad de la vibración, en el juego y en los menús.');
    var hseg = el('div', 'ps5-seg');
    var hcur = 'soft';
    try { hcur = localStorage.getItem('hapticsLevel') || 'soft'; } catch (e) {}
    [['off', 'Apagada'], ['soft', 'Suave'], ['normal', 'Normal'], ['strong', 'Fuerte']].forEach(function(h) {
      var hb = el('button', h[0] === hcur ? 'on' : null, h[1]);
      hb.type = 'button';
      hb.setAttribute('data-nav', '');
      hb.addEventListener('click', function() {
        try { localStorage.setItem('hapticsLevel', h[0]); } catch (e) {}
        Array.prototype.forEach.call(hseg.children, function(x) { x.classList.toggle('on', x === hb); });
        if (window.schedulePersistentBackup) { try { window.schedulePersistentBackup(); } catch (e) {} }
      });
      hseg.appendChild(hb);
    });
    hr.appendChild(hseg);
    root.appendChild(hr);

    var tr = row('Panel táctil del mando', 'Con «Solo al pulsar», rozar el panel no hace nada. Requiere el complemento DualSense.');
    var tseg = el('div', 'ps5-seg');
    var tcur = '0';
    try { tcur = localStorage.getItem('touchClickOnly') === '1' ? '1' : '0'; } catch (e) {}
    [['0', 'Normal'], ['1', 'Solo al pulsar']].forEach(function(o) {
      var tb = el('button', o[0] === tcur ? 'on' : null, o[1]);
      tb.type = 'button';
      tb.setAttribute('data-nav', '');
      tb.addEventListener('click', function() {
        try { localStorage.setItem('touchClickOnly', o[0]); } catch (e) {}
        Array.prototype.forEach.call(tseg.children, function(x) { x.classList.toggle('on', x === tb); });
        if (window.schedulePersistentBackup) { try { window.schedulePersistentBackup(); } catch (e) {} }
      });
      tseg.appendChild(tb);
    });
    tr.appendChild(tseg);
    root.appendChild(tr);

    root.appendChild(choiceRow('Zona muerta de los palos', 'Ignora los movimientos pequeños de los palos. Úsala si el mando se mueve solo.', 'padDeadzone', 'off',
      [['off', 'Apagada'], ['low', 'Baja'], ['mid', 'Media'], ['high', 'Alta']]));
    root.appendChild(choiceRow('Disposición de los botones', 'Cambia qué botón hace qué en la partida. No afecta a los menús ni al móvil como mando.', 'padMap', 'normal',
      [['normal', 'Normal'], ['swapxo', '✕ y ○ cambiados'], ['swapbump', 'L1/R1 y L2/R2 cambiados']]));
    root = videoRoot;

    profRow = row('Ajustes para', 'Cada consola puede tener su propia calidad. Guarda para aplicar los cambios.');
    profSeg = el('div', 'ps5-seg');
    profRow.appendChild(profSeg);
    profClear = el('button', null, 'Usar los generales');
    profClear.type = 'button';
    profClear.setAttribute('data-nav', '');
    profClear.addEventListener('click', function() {
      if (window.ChiakiProfiles && profTarget()) window.ChiakiProfiles.clear(profTarget());
      if (window.ChiakiProfiles) window.ChiakiProfiles.setTarget('');
      profSig = ''; refresh();
    });
    root.appendChild(profRow);

    root.appendChild(el('div', 'ps5-preset-title', 'Calidad de vídeo'));
    root.appendChild(netRow());

    var qr = row('Calidad automática', 'Baja la calidad de la siguiente sesión si la conexión falló y la recupera tras dos sesiones estables.');
    var qseg = el('div', 'ps5-seg');
    var qcur = '0';
    try { qcur = localStorage.getItem('autoQuality') === '1' ? '1' : '0'; } catch (e) {}
    [['0', 'Apagada'], ['1', 'Activada']].forEach(function(o) {
      var qb = el('button', o[0] === qcur ? 'on' : null, o[1]);
      qb.type = 'button';
      qb.setAttribute('data-nav', '');
      qb.addEventListener('click', function() {
        try { localStorage.setItem('autoQuality', o[0]); } catch (e) {}
        Array.prototype.forEach.call(qseg.children, function(x) { x.classList.toggle('on', x === qb); });
        if (window.schedulePersistentBackup) { try { window.schedulePersistentBackup(); } catch (e) {} }
      });
      qseg.appendChild(qb);
    });
    qr.appendChild(qseg);
    root.appendChild(qr);
    var pr = row('Preajuste', 'Elige un punto de partida y afina los detalles si quieres.');
    var pseg = el('div', 'ps5-seg');
    presetDesc = pr.querySelector('p');
    PRESETS.forEach(function(p) {
      var b = el('button', null, p.label);
      b.type = 'button';
      b.setAttribute('data-nav', '');
      b.dataset.preset = p.id;
      b.addEventListener('click', function() {
        Object.keys(p.v).forEach(function(k) { sel(k).value = p.v[k]; });
        refresh();
      });
      pseg.appendChild(b);
    });
    pr.appendChild(pseg);
    root.appendChild(pr);

    var r1 = row('Resolución', 'Más resolución da una imagen más nítida y necesita más ancho de banda.');
    ps4Note = el('p', 'ps4-note', 'La PS4 y la PS4 Slim llegan como máximo a 720p.');
    ps4Note.style.display = 'none';
    r1.querySelector('.ps5-row-text').appendChild(ps4Note);
    r1.appendChild(buildSegment('res'));
    root.appendChild(r1);

    var r2 = row('Fluidez', '60 fps se nota más en juegos de acción.');
    r2.appendChild(buildSegment('fps'));
    root.appendChild(r2);

    var r3 = row('Calidad en casa (Wi-Fi / cable)', 'En Auto, la consola elige la calidad.');
    r3.appendChild(buildSlider('local'));
    root.appendChild(r3);

    var r4 = row('Calidad por internet', 'Un valor más bajo evita cortes fuera de casa.');
    r4.appendChild(buildSlider('remote'));
    root.appendChild(r4);

    var r5 = row('Códec de vídeo', 'H.265 comprime mejor. HDR10 añade rango dinámico si tu tele es compatible.');
    r5.appendChild(buildSegment('codec'));
    root.appendChild(r5);

    root.appendChild(el('div', 'ps5-preset-title', 'Avanzado'));
    var vr = row('Modo de vídeo compatible', 'En Automático se activa en teles de 2025 en adelante. Actívalo si la imagen sale negra o congelada.');
    var vseg = el('div', 'ps5-seg');
    var vcur = 'auto';
    try { vcur = localStorage.getItem('videoCompat') || 'auto'; } catch (e) {}
    [['auto', 'Automático'], ['1', 'Activada'], ['0', 'Apagada']].forEach(function(v) {
      var vb = el('button', v[0] === vcur ? 'on' : null, v[1]);
      vb.type = 'button';
      vb.setAttribute('data-nav', '');
      vb.addEventListener('click', function() {
        try { localStorage.setItem('videoCompat', v[0]); } catch (e) {}
        Array.prototype.forEach.call(vseg.children, function(x) { x.classList.toggle('on', x === vb); });
        if (window.schedulePersistentBackup) { try { window.schedulePersistentBackup(); } catch (e) {} }
      });
      vseg.appendChild(vb);
    });
    vr.appendChild(vseg);
    root.appendChild(vr);

    page.insertBefore(root, page.firstChild);
    var pgGeneral = document.getElementById('settings-page-general'), pgPad = document.getElementById('settings-page-pad');
    if (pgGeneral) pgGeneral.appendChild(rootGeneral);
    if (pgPad) pgPad.appendChild(rootPad);
    built = true;
    return true;
  }

  function sliderIndex(s) {
    return Math.max(0, s.selectedIndex);
  }

  // Optional network test. The two buttons are kept (only their text changes) so
  // the remote does not lose its place.
  var NET_HELP = 'Comprueba la conexión con tu consola y recomienda una calidad.';
  var NET_RESULT = {
    max: ['good', 'Red buena: estable y sin pérdidas. Recomendado: Máxima calidad.'],
    balanced: ['fair', 'Red normal: algún altibajo. Recomendado: Equilibrado.'],
    fast: ['weak', 'Red débil: se pierden datos o va a tirones. Recomendado: Rápido.'],
    none: ['weak', 'La consola no responde. Enciéndela o ponla en reposo y repite.'],
    // In rest mode the console answers at an uneven pace, so only losses count.
    restLost: ['fair', 'Se pierde algún dato. Recomendado: Equilibrado.'],
    restOk: ['good', 'No se pierde nada. Para recomendarte calidad, enciende la consola y repite.']
  };
  function netRow() {
    var r = row('Prueba de red', NET_HELP);
    r.className += ' ps5-net';
    var desc = r.querySelector('p');
    var seg = el('div', 'ps5-seg');
    var main = el('button', null, 'Probar'), again = el('button', 'hidden', 'Repetir');
    var running = false, advice = '', timer = 0;
    [main, again].forEach(function(b) { b.type = 'button'; b.setAttribute('data-nav', ''); seg.appendChild(b); });
    r.appendChild(seg);

    function say(text, dot, extra) {
      desc.textContent = '';
      desc.classList.toggle('net-result', !(text === NET_HELP && !dot));
      if (dot) desc.appendChild(el('span', 'ps5-net-dot ' + dot));
      desc.appendChild(el('span', null, text));
      if (extra) desc.appendChild(el('span', null, ' ' + extra));
    }
    function idle(text, dot) {
      clearTimeout(timer);
      running = false; advice = '';
      say(text || NET_HELP, dot);
      main.textContent = 'Probar';
      again.classList.add('hidden');
    }
    function start() {
      if (window.ChiakiNet) window.ChiakiNet.onEvent = onEvent;
      if (!window.ChiakiNet || !window.ChiakiNet.start()) { idle('Añade antes una consola.'); return; }
      running = true; advice = '';
      say('Midiendo…');
      main.textContent = 'Cancelar';
      again.classList.add('hidden');
      clearTimeout(timer);
      timer = setTimeout(function() { window.ChiakiNet.stop(); idle(); }, 40000);
    }
    function onEvent(ev) {
      if (!running) return;
      if (!ev.done) { say('Midiendo…', '', ev.percent + ' %'); return; }
      clearTimeout(timer);
      running = false;
      var lost = ev.sent ? 1 - ev.replies / ev.sent : 1;
      var id = !ev.replies ? 'none'
        : ev.standby ? (lost > 0.04 ? 'fast' : lost > 0 ? 'restLost' : 'restOk')
        : (lost === 0 && ev.spread <= 15) ? 'max' : (lost <= 0.04 && ev.spread <= 40) ? 'balanced' : 'fast';
      say(NET_RESULT[id][1], NET_RESULT[id][0]);
      if (id === 'none' || id === 'restOk') { main.textContent = 'Probar'; return; }
      advice = id === 'restLost' ? 'balanced' : id;
      main.textContent = 'Usar';
      again.classList.remove('hidden');
    }
    main.addEventListener('click', function() {
      if (running) { window.ChiakiNet.stop(); idle(); return; }
      if (!advice) { start(); return; }
      var p = PRESETS.filter(function(x) { return x.id === advice; })[0];
      Object.keys(p.v).forEach(function(k) { sel(k).value = p.v[k]; });
      idle('Hecho. Pulsa Guardar para aplicarlo.', 'good');
      refresh();
    });
    again.addEventListener('click', function() { main.focus(); start(); });
    return r;
  }

  function refresh() {
    if (!built && !build()) return;
    renderProfiles();
    Array.prototype.forEach.call(root.querySelectorAll('.ps5-seg[data-key]'), function(seg) {
      var s = sel(seg.dataset.key);
      Array.prototype.forEach.call(seg.children, function(b) {
        b.classList.toggle('on', b.dataset.value === s.value);
      });
    });
    Array.prototype.forEach.call(root.querySelectorAll('.ps5-slider'), function(box) {
      var s = sel(box.dataset.key);
      var max = s.options.length - 1;
      var i = sliderIndex(s);
      var pct = max > 0 ? (i / max) * 100 : 0;
      box.querySelector('.ps5-slider-fill').style.width = pct + '%';
      box.querySelector('.ps5-slider-thumb').style.left = pct + '%';
      var opt = s.options[i];
      box.querySelector('.ps5-slider-val').textContent = opt ? opt.text : '';
      box.setAttribute('aria-valuenow', String(i));
      box.setAttribute('aria-valuetext', opt ? opt.text : '');
    });
    var current = {};
    Object.keys(SELECTS).forEach(function(k) { current[k] = sel(k).value; });
    Array.prototype.forEach.call(root.querySelectorAll('[data-preset]'), function(b) {
      var p = PRESETS.filter(function(x) { return x.id === b.dataset.preset; })[0];
      var match = Object.keys(p.v).every(function(k) { return p.v[k] === current[k]; });
      b.classList.toggle('on', match);
    });
    if (presetDesc) {
      var any = Array.prototype.some.call(root.querySelectorAll('[data-preset]'), function(b) { return b.classList.contains('on'); });
      var want = any ? PRESET_HELP : PRESET_CUSTOM;
      if (presetDesc.dataset.src !== want) { presetDesc.dataset.src = want; presetDesc.textContent = want; }
    }
  }

  function adjustSlider(box, delta) {
    var s = sel(box.dataset.key);
    var i = Math.min(s.options.length - 1, Math.max(0, sliderIndex(s) + delta));
    s.selectedIndex = i;
    refresh();
  }

  // ---- spatial navigation in Settings -------------------------------------
  function visible(e) { return e.offsetParent !== null; }

  // Up / Down inside the settings lists move from row to row (to the button of the next row that is
  // nearest horizontally), so a row whose buttons sit far to the side is not skipped.
  function rowStep(code) {
    if (code !== UP && code !== DOWN) return undefined;
    var cur = document.activeElement;
    var page = document.querySelector('.settings-page.active');
    if (!cur || !page || !page.contains(cur)) return undefined;
    var blocks = Array.prototype.filter.call(page.querySelectorAll('.ps5-row, .pad-hero'), function(b) {
      return visible(b) && b.querySelector('[data-nav]');
    });
    var block = cur.closest ? cur.closest('.ps5-row, .pad-hero') : null;
    var i = blocks.indexOf(block);
    if (i < 0) return undefined;
    var target = blocks[i + (code === DOWN ? 1 : -1)];
    if (!target) return code === UP ? (document.querySelector('.settings-tab.active') || undefined) : undefined;
    var r = cur.getBoundingClientRect(), cx = r.left + r.width / 2;
    var best = null, bestD = Infinity;
    Array.prototype.forEach.call(target.querySelectorAll('[data-nav]'), function(e) {
      if (!visible(e)) return;
      var b = e.getBoundingClientRect();
      var d = Math.abs(b.left + b.width / 2 - cx);
      if (d < bestD) { bestD = d; best = e; }
    });
    return best || undefined;
  }

  function spatial(code) {
    var viaRow = rowStep(code);
    if (viaRow) return viaRow;
    var cur = document.activeElement;
    var scr = document.querySelector('.screen.active');
    var list = Array.prototype.filter.call(
      scr.querySelectorAll('[data-nav], .console-card, .console-user-row'), visible);
    if (!cur || list.indexOf(cur) < 0) return list[0] || null;
    var a = cur.getBoundingClientRect();
    var ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    var best = null, bestScore = Infinity;
    list.forEach(function(e) {
      if (e === cur) return;
      var b = e.getBoundingClientRect();
      var bx = b.left + b.width / 2, by = b.top + b.height / 2;
      var dx = bx - ax, dy = by - ay, primary, perp, overlap;
      if (code === LEFT) { if (b.right > a.left + 4 && dx >= 0) return; primary = a.left - b.right; perp = Math.abs(dy); overlap = b.top < a.bottom && b.bottom > a.top; }
      else if (code === RIGHT) { if (b.left < a.right - 4 && dx <= 0) return; primary = b.left - a.right; perp = Math.abs(dy); overlap = b.top < a.bottom && b.bottom > a.top; }
      else if (code === UP) { if (b.bottom > a.top + 4 && dy >= 0) return; primary = a.top - b.bottom; perp = Math.abs(dx); overlap = b.left < a.right && b.right > a.left; }
      else { if (b.top < a.bottom - 4 && dy <= 0) return; primary = b.top - a.bottom; perp = Math.abs(dx); overlap = b.left < a.right && b.right > a.left; }
      if (primary < -4) return;
      var score = Math.max(0, primary) + (overlap ? 0 : 3) * perp + (overlap ? perp * 0.3 : 0);
      if (score < bestScore) { bestScore = score; best = e; }
    });
    return best;
  }

  window.addEventListener('keydown', function(e) {
    var code = e.keyCode;
    if (code !== UP && code !== DOWN && code !== LEFT && code !== RIGHT) return;
    var screen = document.querySelector('.screen.active');
    if (!screen || screen.id === 'screen-stream') return;
    var cur = document.activeElement;
    if (!cur) return;
    if (cur.closest && cur.closest('.tv-select-menu')) return;
    if (cur.classList.contains('cc-del') || cur.classList.contains('cc-btn')) return;
    var onCard = cur.classList.contains('console-card') || cur.classList.contains('console-user-row');
    if (onCard && (code === LEFT || code === RIGHT)) return;
    var isText = cur.tagName === 'INPUT' || cur.tagName === 'TEXTAREA';
    if (isText && (code === LEFT || code === RIGHT)) return;

    if (cur.classList.contains('ps5-slider') && (code === LEFT || code === RIGHT)) {
      e.preventDefault(); e.stopImmediatePropagation();
      adjustSlider(cur, code === LEFT ? -1 : 1);
      return;
    }
    e.preventDefault(); e.stopImmediatePropagation();
    var next = spatial(code);
    if (next) next.focus();
  }, true);

  // ---- arranque -------------------------------------------------------------
  function watch() {
    var screen = document.getElementById('screen-settings');
    if (!screen) return;
    new MutationObserver(function() {
      if (screen.classList.contains('active')) refresh();
    }).observe(screen, { attributes: true, attributeFilter: ['class'] });
    screen.addEventListener('focusin', function() { if (built) refresh(); });
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', watch);
  else watch();
  // Description bar: shows the description of the focused setting (the rows themselves only show their name).
  function descBar() {
    var bar = document.getElementById('settings-desc');
    var panel = document.querySelector('.settings-panel');
    if (!bar || !panel) return;
    var page = panel.querySelector('.settings-page.active');
    var useBar = !!(page && /^settings-page-(general|pad|video)$/.test(page.id));
    bar.classList.toggle('hidden', !useBar);
    if (!useBar) return;
    var text = '';
    var f = document.activeElement;
    var r = f && f.closest ? f.closest('.ps5-video .ps5-row') : null;
    var p = r && r.querySelector('.ps5-row-text p:not(.ps4-note):not(.net-result)');
    if (p) text = p.textContent;
    if (bar.textContent !== text) bar.textContent = text;
  }
  var descTimer = 0;
  function scheduleDescBar() { if (!descTimer) descTimer = setTimeout(function() { descTimer = 0; descBar(); }, 30); }
  function watchDesc() {
    var panel = document.querySelector('.settings-panel');
    if (!panel) return;
    document.addEventListener('focusin', scheduleDescBar);
    new MutationObserver(scheduleDescBar).observe(panel, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
    descBar();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchDesc);
  else watchDesc();
  window.PS5Video = { refresh: function() { if (built) refresh(); } };
})();

/* DualSense in the menus + navigation sounds. */
(function() {
  'use strict';

  function inStream() {
    var st = document.getElementById('screen-stream'), tp = document.getElementById('screen-padtest');
    return !!((st && st.classList.contains('active')) || (tp && tp.classList.contains('active')));
  }

  // ---- DualSense navigates the menus -------------------------------------------
  function fire(code) {
    var ev = document.createEvent('Event');
    ev.initEvent('keydown', true, true);
    ev.keyCode = code; ev.which = code;
    try {
      Object.defineProperty(ev, 'keyCode', { get: function() { return code; } });
      Object.defineProperty(ev, 'which', { get: function() { return code; } });
    } catch (e) {}
    (document.activeElement || document.body).dispatchEvent(ev);
    return ev;
  }
  function activate() {
    var ev = fire(13);
    var a = document.activeElement;
    if (!ev.defaultPrevented && a && a !== document.body && a.tagName !== 'INPUT' &&
        a.tagName !== 'TEXTAREA' && a.click) a.click();
  }

  var MAP = [
    { id: 'up', code: 38, repeat: true, test: function(p) { return btn(p, 12) || p.axes[1] < -0.6; } },
    { id: 'down', code: 40, repeat: true, test: function(p) { return btn(p, 13) || p.axes[1] > 0.6; } },
    { id: 'left', code: 37, repeat: true, test: function(p) { return btn(p, 14) || p.axes[0] < -0.6; } },
    { id: 'right', code: 39, repeat: true, test: function(p) { return btn(p, 15) || p.axes[0] > 0.6; } },
    { id: 'ok', code: 13, test: function(p) { return btn(p, 0); }, run: activate },
    { id: 'l1', code: 33, test: function(p) { return btn(p, 4); } },
    { id: 'r1', code: 34, test: function(p) { return btn(p, 5); } },
    { id: 'back', code: 10009, test: function(p) { return btn(p, 1); } },
    { id: 'wake', code: 404, test: function(p) { return btn(p, 3); } },
    { id: 'pair', code: 405, test: function(p) { return btn(p, 2); } }
  ];
  function btn(p, i) { return p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.6); }

  var held = {};
  window.addEventListener('keydown', function(e) {
    if (e.isTrusted !== false) document.body.classList.remove('input-pad');
  }, true);
  function poll() {
    if (!inStream()) {
      var pads = navigator.getGamepads ? navigator.getGamepads() : [];
      var p = null;
      for (var i = 0; i < pads.length; i++) if (pads[i] && pads[i].connected) { p = pads[i]; break; }
      if (!p && window.ChiakiPhonePad) p = window.ChiakiPhonePad();
      if (p) {
        var now = Date.now();
        MAP.forEach(function(m) {
          var down = !!m.test(p);
          if (down) document.body.classList.add('input-pad');
          var h = held[m.id];
          if (down && !h) {
            held[m.id] = { next: now + 380 };
            if (m.run) m.run(); else fire(m.code);
          } else if (down && h && m.repeat && now >= h.next) {
            h.next = now + 110;
            fire(m.code);
          } else if (!down && h) {
            delete held[m.id];
          }
        });
      }
    } else {
      held = {};
    }
    setTimeout(poll, 33);
  }
  setTimeout(poll, 500);
})();

(function() {
  var st = document.getElementById('screen-stream');
  if (!st) return;
  function sync() {
    var on = st.classList.contains('active');
    document.body.classList.toggle('in-stream', on);
    document.documentElement.classList.toggle('in-stream', on);
  }
  new MutationObserver(sync).observe(st, { attributes: true, attributeFilter: ['class'] });
  sync();
})();
