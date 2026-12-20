/* App controller (Contract 4): state machine, URL hash, stepper, narrative, tabs.
 * Depends on Z5.addr (address.js), Z5.sim (sim.js), Z5.diagram (diagram.js), Z5.FACTS (facts.js). */
window.Z5 = window.Z5 || {};

(function () {
  'use strict';

  var EXAMPLE_VA_STR = '0x00007F695875EA48';
  var AUTOPLAY_MS = 3500;
  var CLOCK_GHZ = 5.0;
  var THEME_KEY = 'z5-theme';

  var reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  var S = {
    scenario: 'cold',
    va: null,
    idx: 0,
    deep: false,
    playing: false,
    tab: 'address'
  };
  var result = null;     // Z5.sim.build(...) output
  var timer = null;
  var lastHash = '';
  var diagramOk = false;

  function $(id) { return document.getElementById(id); }

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k) || attrs[k] == null || attrs[k] === false) continue;
        var v = attrs[k];
        if (k === 'cls') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'html') e.innerHTML = v;
        else if (k === 'style') e.setAttribute('style', v);
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : v);
      }
    }
    if (kids != null) {
      if (!Array.isArray(kids)) kids = [kids];
      kids.forEach(function (c) {
        if (c == null || c === false) return;
        e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
      });
    }
    return e;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

  function B(x) { return BigInt(x); }
  function field(big, hi, lo) {
    return (big >> B(lo)) & ((B(1) << B(hi - lo + 1)) - B(1));
  }
  function hexN(n, digits) {
    var s = (typeof n === 'bigint' ? n : B(n)).toString(16).toUpperCase();
    while (s.length < digits) s = '0' + s;
    return '0x' + s;
  }
  function hexA(big, digits) {
    return Z5.addr && Z5.addr.hex ? Z5.addr.hex(big, digits) : hexN(big, digits || 12);
  }
  function fmtNs(ns) {
    if (ns == null || isNaN(ns)) return '—';
    if (ns === 0) return '0';
    if (ns < 10) return (Math.round(ns * 10) / 10).toString();
    return Math.round(ns).toLocaleString('en-US');
  }
  function fmtCyc(c) {
    if (c == null || isNaN(c)) return '—';
    return Math.round(c).toLocaleString('en-US');
  }
  function geom() { return (Z5.addr && Z5.addr.GEOM) || {}; }

  /* ------------------------------------------------------------------ errors */
  function pageError(title, msg) {
    var box = $('page-error');
    if (!box) return;
    clear(box);
    box.appendChild(el('div', { cls: 'error-box', role: 'alert' }, [
      el('h2', { text: title }),
      el('p', { html: msg })
    ]));
    box.hidden = false;
  }

  /* ------------------------------------------------------------------ facts / chips */
  function chip(id) {
    var f = Z5.factById ? Z5.factById(id) : null;
    if (!f) {
      return el('span', { cls: 'chip missing', title: 'Unknown fact id' }, [id]);
    }
    var kindLbl = (Z5.KIND_LABEL && Z5.KIND_LABEL[f.kind]) || f.kind;
    var tip = (f.quote ? '“' + f.quote + '”' : (f.claim || '')) + '\n— ' + kindLbl + ' · click for source';
    return el('a', {
      cls: 'chip k-' + f.kind,
      href: 'evidence.html#fact-' + f.id,
      title: tip
    }, [
      el('span', { text: f.value || f.id }),
      el('span', { cls: 'visually-hidden', text: ' (' + kindLbl + ')' })
    ]);
  }
  function chipList(ids) {
    var wrap = el('span', { cls: 'chips' });
    (ids || []).forEach(function (id) { if (!Z5.factById || Z5.factById(id)) wrap.appendChild(chip(id)); });
    return wrap;
  }

  /* ------------------------------------------------------------------ sim access */
  function steps() { return (result && result.steps) || []; }
  function curStep() { return steps()[S.idx] || null; }
  function chapters() { return (Z5.sim && Z5.sim.CHAPTERS) || []; }
  function chapterById(id) {
    var c = chapters();
    for (var i = 0; i < c.length; i++) if (c[i].id === id) return c[i];
    return null;
  }
  function chapterOrder(id) {
    var c = chapters();
    for (var i = 0; i < c.length; i++) if (c[i].id === id) return i;
    return -1;
  }
  function scenarioById(id) {
    var sc = (Z5.sim && Z5.sim.SCENARIOS) || [];
    for (var i = 0; i < sc.length; i++) if (sc[i].id === id) return sc[i];
    return null;
  }
  function loadVA() {
    if (result && result.loads && result.loads.length) return result.loads[result.loads.length - 1];
    return S.va;
  }

  function rebuild() {
    try {
      result = Z5.sim.build(S.scenario, S.va);
    } catch (e) {
      result = null;
      pageError('The simulator failed', 'Z5.sim.build(“' + S.scenario + '”) threw: <code>' +
        String(e && e.message || e).replace(/</g, '&lt;') + '</code>');
      return false;
    }
    if (!result || !result.steps || !result.steps.length) {
      pageError('No steps', 'The simulator returned no steps for scenario “' + S.scenario + '”.');
      return false;
    }
    S.idx = Math.max(0, Math.min(S.idx, result.steps.length - 1));
    return true;
  }

  /* ------------------------------------------------------------------ URL hash */
  function parseHash() {
    var h = (location.hash || '').replace(/^#/, '');
    var out = {};
    h.split('&').forEach(function (kv) {
      if (!kv) return;
      var p = kv.split('=');
      out[decodeURIComponent(p[0])] = decodeURIComponent(p.slice(1).join('=') || '');
    });
    return out;
  }
  function applyHash(h) {
    var changed = false;
    if (h.s && scenarioById(h.s) && h.s !== S.scenario) { S.scenario = h.s; changed = true; }
    if (h.va) {
      var r = Z5.addr.parseVA(h.va);
      if (r.ok && r.va !== S.va) { S.va = r.va; changed = true; }
    }
    if (h.deep === '1' || h.deep === '0') S.deep = h.deep === '1';
    var n = parseInt(h.step, 10);
    if (!isNaN(n)) S.idx = n - 1;
    return changed;
  }
  function hashString() {
    return 's=' + S.scenario + '&step=' + (S.idx + 1) + '&va=' + hexN(S.va, 16).slice(2) + '&deep=' + (S.deep ? 1 : 0);
  }
  function writeHash() {
    var h = hashString();
    if (h === lastHash) return;
    lastHash = h;
    try { history.replaceState(null, '', '#' + h); } catch (e) {
      try { location.hash = h; } catch (e2) { /* ignore */ }
    }
  }

  /* ------------------------------------------------------------------ header */
  function initHeader() {
    var sel = $('scenario');
    clear(sel);
    (Z5.sim.SCENARIOS || []).forEach(function (sc) {
      sel.appendChild(el('option', { value: sc.id, text: sc.label }));
    });
    sel.addEventListener('change', function () { setScenario(sel.value); });

    $('va-form').addEventListener('submit', function (e) {
      e.preventDefault();
      submitVA($('va-input').value);
    });
    $('va-input').addEventListener('input', function () {
      $('va-input').removeAttribute('aria-invalid');
      $('va-error').textContent = '';
    });
    $('va-reset').addEventListener('click', function () {
      submitVA(EXAMPLE_VA_STR);
    });
    $('deep-toggle').addEventListener('change', function () { setDeep($('deep-toggle').checked); });
    $('deep-hint-btn').addEventListener('click', function () { setDeep(true); });
  }

  function submitVA(str) {
    var r = Z5.addr.parseVA(str);
    var inp = $('va-input');
    if (!r.ok) {
      inp.setAttribute('aria-invalid', 'true');
      $('va-error').textContent = r.err + ' Keeping ' + hexA(S.va, 16) + '.';
      return;
    }
    inp.removeAttribute('aria-invalid');
    $('va-error').textContent = '';
    S.va = r.va;
    stop();
    if (rebuild()) renderAll(false);
  }

  function syncHeader() {
    $('scenario').value = S.scenario;
    if (document.activeElement !== $('va-input') || !$('va-input').value) $('va-input').value = hexA(S.va, 16);
    $('deep-toggle').checked = S.deep;
  }

  function currentTheme() { return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'; }
  function toggleTheme() {
    var t = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* file:// may block */ }
    updateThemeButton();
  }
  function updateThemeButton() {
    var dark = currentTheme() === 'dark';
    $('theme-ico').textContent = dark ? '☀' : '☾';
    $('theme-lbl').textContent = dark ? 'Light' : 'Dark';
    $('theme-toggle').setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  }

  /* ------------------------------------------------------------------ navigation */
  function go(i, opts) {
    var n = steps().length;
    if (!n) return;
    i = Math.max(0, Math.min(n - 1, i));
    var moved = i !== S.idx;
    S.idx = i;
    renderAll(moved && (!opts || opts.animate !== false));
  }
  function next() {
    if (S.idx >= steps().length - 1) { stop(); return; }
    go(S.idx + 1);
  }
  function prev() { stop(); go(S.idx - 1); }

  function setScenario(id) {
    if (!scenarioById(id)) return;
    stop();
    S.scenario = id;
    S.idx = 0;
    if (rebuild()) renderAll(true);
  }
  function setDeep(on) {
    S.deep = !!on;
    if (diagramOk) { try { Z5.diagram.setDeep(S.deep); } catch (e) { console.error(e); } }
    renderAll(false);
  }

  function play() {
    if (reducedMotion) { next(); return; }   // reduced motion: the button steps manually
    if (S.playing) return;
    if (S.idx >= steps().length - 1) S.idx = -1;
    S.playing = true;
    next();
    timer = setInterval(function () {
      if (S.idx >= steps().length - 1) { stop(); return; }
      next();
    }, AUTOPLAY_MS);
    updatePlay();
  }
  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
    S.playing = false;
    updatePlay();
  }
  function togglePlay() { if (S.playing) stop(); else play(); }
  function updatePlay() {
    var b = $('btn-play');
    if (!b) return;
    if (reducedMotion) {
      $('play-ico').textContent = '▶';
      $('play-lbl').textContent = 'Step';
      b.title = 'Autoplay is off (reduced motion) — advances one step (Space)';
      b.removeAttribute('aria-pressed');
      return;
    }
    $('play-ico').textContent = S.playing ? '❚❚' : '▶';
    $('play-lbl').textContent = S.playing ? 'Pause' : 'Play';
    b.setAttribute('aria-pressed', S.playing ? 'true' : 'false');
  }

  function initStepper() {
    $('btn-first').addEventListener('click', function () { stop(); go(0); });
    $('btn-last').addEventListener('click', function () { stop(); go(steps().length - 1); });
    $('btn-prev').addEventListener('click', prev);
    $('btn-next').addEventListener('click', function () { next(); });
    $('btn-play').addEventListener('click', togglePlay);
    $('step-slider').addEventListener('input', function () {
      stop();
      go(parseInt($('step-slider').value, 10) - 1);
    });
    updatePlay();
  }

  function initKeyboard() {
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var t = e.target;
      var tag = t && t.tagName ? t.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;
      if (t && t.getAttribute && t.getAttribute('role') === 'tab' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
      switch (e.key) {
        case 'ArrowRight': e.preventDefault(); next(); break;
        case 'ArrowLeft': e.preventDefault(); prev(); break;
        case 'Home': e.preventDefault(); stop(); go(0); break;
        case 'End': e.preventDefault(); stop(); go(steps().length - 1); break;
        case ' ': case 'Spacebar':
          if (tag === 'BUTTON' || tag === 'A' || (t.getAttribute && t.getAttribute('role') === 'button')) return;
          e.preventDefault(); togglePlay(); break;
        case 'd': case 'D': e.preventDefault(); setDeep(!S.deep); break;
        default: break;
      }
    });
  }

  /* ------------------------------------------------------------------ chapter bar */
  function renderChapters() {
    var bar = $('chapter-bar');
    clear(bar);
    var st = curStep();
    var curOrd = st ? chapterOrder(st.chapter) : -1;
    chapters().forEach(function (c, ci) {
      var first = -1;
      steps().forEach(function (s, i) { if (first < 0 && s.chapter === c.id) first = i; });
      var cls = 'chapter-pill';
      if (ci === curOrd) cls += ' current';
      else if (ci < curOrd && first >= 0) cls += ' done';
      var b = el('button', {
        type: 'button', cls: cls, disabled: first < 0,
        'aria-current': ci === curOrd ? 'step' : null,
        title: first < 0 ? 'No steps in this chapter for this scenario' : 'Jump to chapter ' + c.n + ': ' + c.title,
        onclick: function () { stop(); go(first); }
      }, [el('span', { cls: 'num', text: String(c.n) }), el('span', { cls: 'ttl', text: c.title })]);
      bar.appendChild(b);
    });
  }

  /* ------------------------------------------------------------------ narrative */
  var EVENT_CLASS = {
    'TLB miss': 'ev-miss', 'Cache miss': 'ev-miss',
    'dTLB hit': 'ev-hit', 'L1 hit': 'ev-hit', 'L2 hit': 'ev-hit', 'PWC hit': 'ev-hit',
    'Table walk': 'ev-walk', 'DRAM access': 'ev-dram', 'Fill': 'ev-fill'
  };

  function renderNarrative() {
    var st = curStep();
    if (!st) return;
    var n = steps().length;
    $('step-count').innerHTML = 'Step <b>' + (S.idx + 1) + '</b> / ' + n;
    var ch = chapterById(st.chapter);
    $('chapter-tag').textContent = ch ? 'Chapter ' + ch.n + ' · ' + ch.title : '';
    var badge = $('event-badge');
    if (st.event) {
      badge.hidden = false;
      badge.className = 'badge ' + (EVENT_CLASS[st.event] || '');
      badge.textContent = st.event;
    } else {
      badge.hidden = true;
    }
    $('step-title').textContent = st.title || '';
    $('step-body').innerHTML = st.body || '';

    var deep = $('step-deep');
    var hasDeep = !!(st.deep && String(st.deep).trim());
    if (S.deep && hasDeep) {
      deep.innerHTML = '<div class="deep-h">Zen 5 deep dive</div>' + st.deep;
      deep.hidden = false;
    } else {
      deep.hidden = true;
      clear(deep);
    }
    $('deep-hint').hidden = !(hasDeep && !S.deep);

    // cost
    var cost = clear($('step-cost'));
    var lat = st.latency || null;
    var ns = lat && typeof lat.ns === 'number' ? lat.ns : null;
    cost.appendChild(el('div', null, [
      el('div', { cls: 'k', text: 'This step' }),
      el('div', { cls: 'v', text: ns == null ? '—' : (ns === 0 ? '+0 ns' : '≈ +' + fmtNs(ns) + ' ns') }),
      el('div', { cls: 's', text: ns == null ? '' : '≈ ' + fmtCyc(ns * CLOCK_GHZ) + ' cycles' + (lat.label ? ' · ' + lat.label : '') })
    ]));
    var cum = st.cum || {};
    cost.appendChild(el('div', null, [
      el('div', { cls: 'k', text: 'Since the load started' }),
      el('div', { cls: 'v', text: '≈ ' + fmtNs(cum.ns) + ' ns' }),
      el('div', { cls: 's', text: '≈ ' + fmtCyc(cum.cycles != null ? cum.cycles : cum.ns * CLOCK_GHZ) + ' cycles @ 5.0 GHz' })
    ]));

    var facts = clear($('step-facts'));
    (st.facts || []).forEach(function (id) { facts.appendChild(chip(id)); });
    if (!(st.facts || []).length) facts.appendChild(el('span', { cls: 'muted', text: '—' }));

    renderWhatIf();
  }

  function renderWhatIf() {
    var box = $('whatif');
    var last = S.idx === steps().length - 1;
    box.hidden = !last;
    if (!last) return;
    var grid = clear($('whatif-grid'));
    var sc = (Z5.sim.SCENARIOS || []);
    var k = 0;
    if (S.scenario === 'cold') {
      $('whatif-h').textContent = 'What if…?';
      box.querySelector('p').textContent = 'The machine now holds this translation and this line. Run a second load and see what gets reused.';
    } else {
      $('whatif-h').textContent = 'Try another follow-up load';
      box.querySelector('p').textContent = 'Each follow-up starts from the state left behind by the cold load.';
    }
    sc.forEach(function (s) {
      if (s.id === S.scenario) return;
      if (s.id !== 'cold') k++;
      grid.appendChild(el('button', {
        type: 'button', cls: 'btn',
        onclick: function () { setScenario(s.id); try { $('narrative').scrollIntoView({ block: 'nearest' }); } catch (e) { /* noop */ } }
      }, [el('span', { cls: 'wi-n', text: s.id === 'cold' ? '↺' : String.fromCharCode(64 + k) }), ' ', s.id === 'cold' ? 'Replay: ' + s.label : s.label]));
    });
  }

  function renderStepperState() {
    var n = steps().length;
    var sl = $('step-slider');
    sl.max = String(n);
    sl.value = String(S.idx + 1);
    sl.setAttribute('aria-valuetext', 'Step ' + (S.idx + 1) + ' of ' + n + (curStep() ? ': ' + curStep().title : ''));
    $('step-pos').textContent = (S.idx + 1) + ' / ' + n;
    $('btn-prev').disabled = S.idx === 0;
    $('btn-first').disabled = S.idx === 0;
    $('btn-next').disabled = S.idx >= n - 1;
    $('btn-last').disabled = S.idx >= n - 1;
    $('btn-play').disabled = !S.playing && S.idx >= n - 1 && reducedMotion;
  }

  /* ------------------------------------------------------------------ diagram */
  function initDiagram() {
    var host = $('diagram');
    if (!Z5.diagram || typeof Z5.diagram.mount !== 'function') {
      host.appendChild(el('div', { cls: 'error-box', role: 'alert' }, [
        el('h3', { text: 'Diagram unavailable' }),
        el('p', { html: '<code>js/diagram.js</code> is missing or failed to load, so the block diagram cannot be drawn. The narrative and panels still work.' })
      ]));
      return;
    }
    try {
      Z5.diagram.mount(host, { deep: S.deep });
      if (typeof Z5.diagram.onUnitClick === 'function') Z5.diagram.onUnitClick(inspectUnit);
      diagramOk = true;
    } catch (e) {
      console.error(e);
      host.appendChild(el('div', { cls: 'error-box', role: 'alert' }, [
        el('h3', { text: 'Diagram failed to draw' }),
        el('p', { text: String(e && e.message || e) })
      ]));
    }
  }
  function renderDiagram(animate) {
    if (!diagramOk) return;
    var st = curStep();
    if (!st) return;
    try {
      Z5.diagram.render(st, { deep: S.deep, animate: !!animate && !reducedMotion });
    } catch (e) { console.error('diagram.render', e); }
  }

  /* ------------------------------------------------------------------ PA knowledge */
  var POST_XLAT = { tlbhit: 1, miss: 1, dram: 1, fill: 1 };
  function paKnown() {
    var ss = steps();
    for (var i = 0; i <= S.idx && i < ss.length; i++) {
      var s = ss[i];
      if (POST_XLAT[s.chapter]) return true;
      if (s.addr && (s.addr.show === 'pa' || s.addr.show === 'both')) return true;
      if (s.walkRow === 3 && i < S.idx) return true;
    }
    return false;
  }

  /* ------------------------------------------------------------------ Address tab */
  function seg(cls, col, span, bitsTxt, name, val, hl, title) {
    var kids = [];
    if (bitsTxt) kids.push(el('span', { cls: 'bits', text: bitsTxt }));
    if (name) kids.push(el('span', { cls: 'nm', text: name }));
    if (val) kids.push(el('span', { cls: 'val', text: val }));
    return el('div', {
      cls: 'seg ' + cls + (hl ? ' hl' : ''),
      style: 'grid-column:' + col + ' / span ' + span,
      title: title || ((name || '') + (bitsTxt ? ' [' + bitsTxt + ']' : '') + (val ? ' = ' + val : ''))
    }, kids);
  }
  function numVal(n, digits) { return hexN(n, digits) + ' (' + Number(n) + ')'; }

  function renderAddress() {
    var panel = clear($('panel-address'));
    var st = curStep() || {};
    var va = loadVA();
    var addr = st.addr || {};
    var show = addr.show || 'va';
    var hlSet = {};
    (addr.fields || []).forEach(function (f) { hlSet[f] = true; });
    var hlVA = show === 'va' || show === 'both';
    var hlPA = show === 'pa' || show === 'both';
    function vh(f) { return hlVA && hlSet[f]; }
    function ph(f) { return hlPA && hlSet[f]; }

    var w = null;
    try { w = Z5.addr.walk(va); } catch (e) { console.error(e); }
    var known = paKnown() && w;
    var pa = w ? w.pa : null;

    // ---- VA
    var sec = el('div', { cls: 'section' });
    sec.appendChild(el('div', { cls: 'reg-head' }, [
      el('span', { cls: 'reg-name', text: 'Virtual address (rbx)' }),
      el('span', { cls: 'reg-val', text: hexA(va, 16) }),
      el('span', { cls: 'reg-note', text: (S.scenario !== 'cold' && va !== S.va ? 'this follow-up load (first load: ' + hexA(S.va, 16) + ') · ' : '') + '48-bit canonical · 4-level paging, 4 KiB pages' })
    ]));
    var vaBar = el('div', { cls: 'bitbar', role: 'img', 'aria-label': 'Virtual address bit fields' });
    var r1 = el('div', { cls: 'bitrow' });
    r1.appendChild(seg('f-sign', 1, 16, '63:48', 'sign-extension', hexN(field(va, 63, 48), 4), vh('sign')));
    r1.appendChild(seg('f-pml4', 17, 9, '47:39', 'PML4 index', numVal(field(va, 47, 39), 3), vh('pml4')));
    r1.appendChild(seg('f-pdpt', 26, 9, '38:30', 'PDPT index', numVal(field(va, 38, 30), 3), vh('pdpt')));
    r1.appendChild(seg('f-pd', 35, 9, '29:21', 'PD index', numVal(field(va, 29, 21), 3), vh('pd')));
    r1.appendChild(seg('f-pt', 44, 9, '20:12', 'PT index', numVal(field(va, 20, 12), 3), vh('pt')));
    r1.appendChild(seg('f-off', 53, 12, '11:0', 'page offset', hexN(field(va, 11, 0), 3), vh('off')));
    var r2 = el('div', { cls: 'bitrow' });
    r2.appendChild(el('div', { cls: 'seg-note', style: 'grid-column:17 / span 36', text: 'VPN = VA[47:12] → looked up in the dTLB; on a miss, the four 9-bit indices drive the table walk' }));
    r2.appendChild(seg('f-l1set overlay', 53, 6, '11:6', 'L1D set', numVal(field(va, 11, 6), 2), vh('l1set')));
    r2.appendChild(seg('f-l1byte overlay', 59, 6, '5:0', 'byte in line', numVal(field(va, 5, 0), 2), vh('l1byte')));
    vaBar.appendChild(r1); vaBar.appendChild(r2);
    sec.appendChild(el('div', { cls: 'bitbar-scroll' }, vaBar));
    panel.appendChild(sec);

    // ---- PA
    var sec2 = el('div', { cls: 'section' });
    sec2.appendChild(el('div', { cls: 'reg-head' }, [
      el('span', { cls: 'reg-name', text: 'Physical address' }),
      el('span', { cls: 'reg-val' + (known ? '' : ' muted'), text: known ? hexA(pa, 12) : 'unknown — needs translation' }),
      el('span', { cls: 'reg-note', text: known ? 'PA = (PFN ≪ 12) | VA[11:0] · 48-bit PA on the 9950X' : 'the PFN comes from the PTE — but bits 11:0 are already known from the VA (VIPT)' })
    ]));
    var paBar = el('div', { cls: 'bitbar', role: 'img', 'aria-label': 'Physical address bit fields' });
    var p1 = el('div', { cls: 'bitrow' });
    p1.appendChild(el('div', { cls: 'seg-note right', style: 'grid-column:1 / span 16', text: '48-bit PA (bits 63:48 don’t exist) · offset copied ↓ unchanged' }));
    if (known) {
      var pf = Z5.addr.paFields(pa);
      p1.appendChild(seg('f-pfn', 17, 36, '47:12', 'PFN = L1D tag', hexA(pf.l1tag, 9), ph('pfn') || ph('l1tag')));
      p1.appendChild(seg('f-l1set', 53, 6, '11:6', 'L1D set', numVal(field(pa, 11, 6), 2), ph('l1set')));
      p1.appendChild(seg('f-l1byte', 59, 6, '5:0', 'byte in line', numVal(field(pa, 5, 0), 2), ph('l1byte') || ph('off')));
    } else {
      p1.appendChild(seg('unknown', 17, 36, '47:12', 'PFN unknown — needs translation', '', false));
      p1.appendChild(seg('f-l1set', 53, 6, '11:6', 'L1D set', numVal(field(va, 11, 6), 2), ph('l1set'), 'Known before translation: equals VA[11:6]'));
      p1.appendChild(seg('f-l1byte', 59, 6, '5:0', 'byte in line', numVal(field(va, 5, 0), 2), ph('l1byte') || ph('off')));
    }
    var p2 = el('div', { cls: 'bitrow' });
    p2.appendChild(el('div', { cls: 'seg-note right', style: 'grid-column:1 / span 16', text: 'L2 view of the same PA →' }));
    if (known) {
      p2.appendChild(seg('f-l2tag overlay', 17, 32, '47:16', 'L2 tag', hexA(pa >> B(16), 8), ph('l2tag')));
      p2.appendChild(seg('f-l2set overlay', 49, 10, '15:6', 'L2 set', numVal(field(pa, 15, 6), 3), ph('l2set')));
    } else {
      p2.appendChild(seg('unknown overlay', 17, 42, '47:6', 'L2 tag & set unknown (set uses PA[15:12])', '', false));
    }
    p2.appendChild(seg('f-l1byte overlay', 59, 6, '5:0', 'byte', '', false, 'byte within the 64 B line'));
    paBar.appendChild(p1); paBar.appendChild(p2);
    sec2.appendChild(el('div', { cls: 'bitbar-scroll' }, paBar));
    sec2.appendChild(el('p', { cls: 'bitbar-legend', text: 'L1D: 64 sets × 12 ways × 64 B → set = bits 11:6, tag = PA[47:12]. L2: 1024 sets × 16 ways → set = PA[15:6], tag = PA[47:16]. Highlighted fields are used in this step.' }));
    panel.appendChild(sec2);

    // ---- walk table
    var sec3 = el('div', { cls: 'section', id: 'walk-table' });
    sec3.appendChild(el('h3', { text: 'Page-table walk' }));
    sec3.appendChild(el('p', { cls: 'sub', html: 'Entry address = table base + index × 8 (each entry is 8 bytes). CR3 holds the PML4 base. Table addresses are illustrative.' }));
    if (w) {
      var served = servedFrom();
      var tbl = el('table', { cls: 'data walk' });
      tbl.appendChild(el('thead', null, el('tr', null, [
        el('th', { text: 'Level' }), el('th', { text: 'Table base' }), el('th', { text: 'Index' }),
        el('th', { text: 'Entry address = base + idx×8' }), el('th', { text: 'Entry value' }), el('th', { text: 'Served from' })
      ])));
      var tb = el('tbody');
      w.levels.forEach(function (L, r) {
        var sv = served[r];
        var row = el('tr', { cls: (st.walkRow === r ? 'current' : '') + (sv.pending ? ' pending' : ''), id: 'walk-row-' + r }, [
          el('td', null, el('span', { cls: 'lvl l' + L.level, text: L.name })),
          el('td', { cls: 'mono', text: (r === 0 ? 'CR3 → ' : '') + hexA(L.tableBase, 12) }),
          el('td', { cls: 'mono', text: numVal(L.index, 3) }),
          el('td', { cls: 'mono', text: hexA(L.entryAddr, 12) }),
          el('td', { cls: 'mono', text: sv.pending ? 'not read yet' : hexA(L.entryVal, 16) }),
          el('td', null, el('span', { cls: 'served ' + sv.cls, text: sv.text }))
        ]);
        tb.appendChild(row);
      });
      tbl.appendChild(tb);
      tbl.appendChild(el('tfoot', null, el('tr', null, [
        el('td', { text: 'PA' }),
        el('td', { colspan: '5', cls: 'mono', text: known ? 'PFN ' + hexA(w.pfn, 9) + ' ≪ 12 | offset ' + hexN(field(va, 11, 0), 3) + ' = ' + hexA(pa, 12) : 'pending — needs the PTE' })
      ])));
      sec3.appendChild(el('div', { cls: 'table-scroll' }, tbl));
      sec3.appendChild(el('p', { cls: 'note' }, ['Entry flags shown: P, R/W, U/S, A = 0x27 (low bits). ', chipList(['a.tables'])]));
    } else {
      sec3.appendChild(el('p', { cls: 'muted', text: 'Walk unavailable.' }));
    }
    panel.appendChild(sec3);
  }

  function servedFrom() {
    var ss = steps();
    var out = [];
    var anyWalk = -1;
    ss.forEach(function (s, i) { if (s.walkRow != null && anyWalk < 0) anyWalk = i; });
    for (var r = 0; r < 4; r++) {
      // prefer the step that performs the read (latency label "walk read…", else the costliest)
      var at = -1, best = -1;
      for (var i = 0; i < ss.length; i++) {
        if (ss[i].walkRow !== r) continue;
        var lab = (ss[i].latency && ss[i].latency.label) || '';
        if (/walk read/i.test(lab)) { at = i; break; }
        var nsI = (ss[i].latency && ss[i].latency.ns) || 0;
        if (at < 0 || nsI > best) { at = i; best = nsI; }
      }
      if (at >= 0) {
        if (at > S.idx) { out.push({ pending: true, cls: 'none', text: 'pending' }); continue; }
        var s = ss[at];
        var txt = [s.event || '', (s.latency && s.latency.label) || '', s.title || ''].join(' ');
        var src;
        if (/\bPDC\b/.test(txt)) src = 'PDC';
        else if (/\bPWC\b/.test(txt) || s.event === 'PWC hit') src = 'PWC';
        else if (s.event === 'L2 hit' || /\bL2 hit\b/i.test(txt)) src = 'L2';
        else if (/\bL3 hit\b/i.test(txt)) src = 'L3';
        else if (/DRAM/i.test(txt) || (s.latency && s.latency.ns >= 40)) src = 'DRAM';
        else src = null;
        out.push(src ? { cls: src === 'DRAM' ? 'dram' : 'cache', text: src } : { cls: 'none', text: '—' });
      } else if (anyWalk >= 0) {
        if (anyWalk > S.idx) out.push({ pending: true, cls: 'none', text: 'pending' });
        else {
          var firstRead = 4;
          for (var q = 0; q < ss.length; q++) if (ss[q].walkRow != null && ss[q].walkRow < firstRead) firstRead = ss[q].walkRow;
          out.push({ cls: 'cache', text: 'skipped — ' + (firstRead <= 1 ? 'PDC' : 'PWC') + ' hit' });
        }
      } else {
        out.push({ cls: 'none', text: 'not walked (dTLB hit)' });
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ Structures tab */
  function scard(id, title, cap, body, opts) {
    var c = el('section', { cls: 'scard' + (opts && opts.wide ? ' wide' : '') + (opts && opts.span2 ? ' span2' : ''), id: 'sc-' + id, tabindex: '-1', 'aria-label': title }, [
      el('div', { cls: 'scard-h' }, [el('h4', { text: title }), cap ? el('span', { cls: 'cap', text: cap }) : null])
    ]);
    (Array.isArray(body) ? body : [body]).forEach(function (b) { if (b) c.appendChild(b); });
    if (c.querySelector('.fresh')) c.classList.add('has-fresh');
    return c;
  }
  function freshTag() { return el('span', { cls: 'fresh-tag', text: 'new' }); }
  function entryList(arr, fmt, emptyTxt) {
    if (!arr || !arr.length) return el('p', { cls: 'empty', text: emptyTxt || 'empty — all entries invalid' });
    var ul = el('ul', { cls: 'entries' });
    arr.forEach(function (e) {
      ul.appendChild(el('li', { cls: e.fresh ? 'fresh' : '' }, [fmt(e), e.fresh ? freshTag() : null]));
    });
    return ul;
  }
  function waysGrid(ways, n) {
    var g = el('div', { cls: 'ways w' + n });
    for (var i = 0; i < n; i++) {
      var w = (ways && ways[i]) || { v: false, st: 'I' };
      var tip = 'way ' + i + ': ' + (w.v ? 'valid, state ' + (w.st || '?') + ', tag ' + w.tag + (w.what ? ' (' + w.what + ')' : '') : 'invalid');
      g.appendChild(el('div', { cls: 'way ' + (w.v ? 'val' : 'inv') + (w.fresh ? ' fresh' : ''), title: tip }, [
        el('span', { cls: 'wn', text: 'w' + i }),
        el('span', { cls: 'st', text: w.v ? (w.st || 'V') : 'I' }),
        el('span', { cls: 'tg', text: w.v ? (w.tag || '') : '—' }),
        w.v && w.what ? el('span', { cls: 'wn', text: w.what }) : null
      ]));
    }
    return g;
  }

  function renderStructures() {
    var panel = clear($('panel-structures'));
    var st = curStep();
    var s = (st && st.state) || {};
    var G = geom();
    panel.appendChild(el('p', { cls: 'sub', html: 'Machine state <b>after</b> this step. Entries that changed in this step are highlighted <span class="fresh-tag">new</span>. Only the structures this load touches are shown.' }));
    var grid = el('div', { cls: 'struct-grid' });

    grid.appendChild(scard('ldq', 'Load queue (LDQ)', (s.ldq || []).length + ' / ' + (G.LDQ || 64),
      entryList(s.ldq, function (e) {
        return el('span', null, ['#' + e.id + ' ' + (e.insn || '') + ' ', el('span', { cls: 'muted', text: e.va || '' }), el('span', { cls: 'status', text: e.status || '' })]);
      }, 'empty')));

    grid.appendChild(scard('rax', 'Register RAX', '', el('p', { cls: s.rax ? 'mono' : 'empty', text: s.rax ? s.rax : 'not written yet — waiting for the load' })));

    grid.appendChild(scard('dtlb1', 'L1 DTLB', (s.dtlb1 || []).length + ' / ' + (G.DTLB1 || 96) + ' entries',
      entryList(s.dtlb1, tlbFmt)));
    grid.appendChild(scard('dtlb2', 'L2 DTLB', (s.dtlb2 || []).length + ' / ' + (G.DTLB2 || 4096) + ' entries',
      entryList(s.dtlb2, tlbFmt)));

    var wk = s.walker || {};
    var nW = wk.of || G.WALKERS || 6;
    var wbox = el('div', { cls: 'walkers' });
    for (var i = 0; i < nW; i++) {
      var busy = !!wk.busy && i === 0;
      wbox.appendChild(el('div', { cls: 'w' + (busy ? ' busy' : '') }, busy ? ('W' + i + ' · L' + (wk.level != null ? wk.level : '?')) : ('W' + i + ' idle')));
    }
    grid.appendChild(scard('walker', 'Page-table walkers', (wk.busy ? 1 : 0) + ' / ' + nW + ' busy', wbox));

    grid.appendChild(scard('pdc', 'Page directory cache (PDC)', (s.pdc || []).length + ' / ' + (G.PDC || 64),
      entryList(s.pdc, function (e) { return e.key + '  ' + (e.val || ''); })));
    grid.appendChild(scard('pwc', 'Page walk cache (PWC)', (s.pwc || []).length + ' entries',
      entryList(s.pwc, function (e) { return (e.kind ? e.kind + ' ' : '') + e.key + '  ' + (e.val || ''); })));

    var l1 = s.l1d || {};
    grid.appendChild(scard('l1d', 'L1D — set ' + (l1.set != null ? l1.set : '?') + ' of ' + ((G.L1D && G.L1D.sets) || 64),
      '12 ways', [waysGrid(l1.ways, 12), el('p', { cls: 'note', text: 'Tag = PA[47:12]. Only the set this load indexes is shown.' })], { span2: true }));

    var l2 = s.l2 || {};
    var l2kids = [waysGrid(l2.ways, 16)];
    l2kids.push(el('p', { cls: 'note', text: 'Lines held anywhere in L2:' }));
    l2kids.push(entryList(l2.lines, function (e) { return (e.line || '') + '  ' + (e.what || ''); }, 'none yet'));
    grid.appendChild(scard('l2', 'L2 — set ' + (l2.set != null ? l2.set : '?') + ' of ' + ((G.L2 && G.L2.sets) || 1024),
      '16 ways', l2kids, { span2: true }));

    var l3 = s.l3 || {};
    grid.appendChild(scard('l3', 'L3 (32 MiB / CCX)', 'victim cache', [
      entryList(l3.lines, function (e) { return typeof e === 'string' ? e : ((e.line || '') + '  ' + (e.what || '')); }, 'empty'),
      l3.note ? el('p', { cls: 'note', text: l3.note }) : null
    ]));

    grid.appendChild(scard('mab', 'Miss address buffer (MAB)', (s.mab || []).length + ' / ' + (G.MAB || 124),
      entryList(s.mab, function (e) { return 'line ' + (e.line || ''); }, 'empty — no outstanding misses')));

    var d = s.dram || {};
    var dl = el('dl', { cls: 'kv' }, [
      el('dt', { text: 'last command' }), el('dd', { text: d.lastCmd || '—' }),
      el('dt', { text: 'bank' }), el('dd', { text: d.bank || '—' }),
      el('dt', { text: 'open row' }), el('dd', { text: d.row || '—' })
    ]);
    grid.appendChild(scard('dram', 'DRAM (UMC view)', 'illustrative mapping', dl));

    panel.appendChild(grid);
  }
  function tlbFmt(e) { return 'VPN ' + e.vpn + ' → PFN ' + e.pfn + (e.size ? '  · ' + e.size : ''); }

  /* ------------------------------------------------------------------ Latency tab */
  function renderLatency() {
    var panel = clear($('panel-latency'));
    var ss = steps();
    var st = curStep() || {};
    var curOrd = chapterOrder(st.chapter);
    var last = ss[ss.length - 1] || {};
    var totalNs = (last.cum && last.cum.ns) || 0;
    var totalCyc = (last.cum && last.cum.cycles != null) ? last.cum.cycles : totalNs * CLOCK_GHZ;
    var curNs = (st.cum && st.cum.ns) || 0;
    var curCyc = (st.cum && st.cum.cycles != null) ? st.cum.cycles : curNs * CLOCK_GHZ;

    var chs = [];
    chapters().forEach(function (c, ci) {
      var mine = [];
      ss.forEach(function (s, i) { if (s.chapter === c.id) mine.push(i); });
      if (!mine.length) return;
      var ns = 0;
      mine.forEach(function (i) { ns += (ss[i].latency && ss[i].latency.ns) || 0; });
      var endStep = ss[mine[mine.length - 1]];
      chs.push({ c: c, ord: ci, ns: ns, n: mine.length, first: mine[0], cumNs: (endStep.cum && endStep.cum.ns) || 0,
                 cumCyc: endStep.cum && endStep.cum.cycles != null ? endStep.cum.cycles : ((endStep.cum && endStep.cum.ns) || 0) * CLOCK_GHZ });
    });

    var sec = el('div', { cls: 'section' });
    sec.appendChild(el('h3', { text: 'Where the time goes' }));
    sec.appendChild(el('p', { cls: 'sub', text: 'Cumulative time of this load, per chapter (≈, model). The yellow marker is the current step.' }));
    var minW = totalNs * 0.045 || 1;
    var weights = chs.map(function (x) { return Math.max(x.ns, minW); });
    var wsum = weights.reduce(function (a, b) { return a + b; }, 0) || 1;
    var tl = el('div', { cls: 'timeline', role: 'img', 'aria-label': 'Timeline: ' + chs.map(function (x) { return x.c.title + ' ≈ ' + fmtNs(x.ns) + ' ns'; }).join(', ') });
    var markerPct = 0, acc = 0;
    chs.forEach(function (x, k) {
      var pct = weights[k] / wsum * 100;
      var cls = 'tl-seg ch-' + x.c.id + (x.ord === curOrd ? ' current' : (x.ord > curOrd ? ' future' : ''));
      tl.appendChild(el('div', { cls: cls, style: 'width:' + pct + '%', title: x.c.n + ' ' + x.c.title + ': ≈ ' + fmtNs(x.ns) + ' ns ≈ ' + fmtCyc(x.ns * CLOCK_GHZ) + ' cycles' }, [
        el('span', { cls: 't', text: x.c.n + ' · ' + x.c.title }),
        el('span', { cls: 'n', text: '≈ ' + fmtNs(x.ns) + ' ns' })
      ]));
      var start = x.cumNs - x.ns;
      if (x.ord < curOrd) markerPct = acc + pct;
      else if (x.ord === curOrd) markerPct = acc + (x.ns > 0 ? Math.max(0, Math.min(1, (curNs - start) / x.ns)) : 1) * pct;
      acc += pct;
    });
    tl.appendChild(el('div', { cls: 'tl-marker', style: 'left:calc(' + markerPct + '% - 1px)' }));
    sec.appendChild(tl);

    var tbl = el('table', { cls: 'data lat-table' });
    tbl.appendChild(el('thead', null, el('tr', null, [
      el('th', { text: 'Chapter' }), el('th', { cls: 'num', text: 'Steps' }), el('th', { cls: 'num', text: '≈ ns' }),
      el('th', { cls: 'num', text: '≈ cycles' }), el('th', { cls: 'num', text: 'cumulative ≈ ns' }), el('th', { cls: 'num', text: 'cumulative ≈ cycles' })
    ])));
    var tb = el('tbody');
    chs.forEach(function (x) {
      tb.appendChild(el('tr', { cls: x.ord === curOrd ? 'current' : (x.ord > curOrd ? 'future' : '') }, [
        el('td', null, el('button', { type: 'button', cls: 'linklike', onclick: function () { stop(); go(x.first); }, text: x.c.n + ' · ' + x.c.title })),
        el('td', { cls: 'num', text: String(x.n) }),
        el('td', { cls: 'num', text: fmtNs(x.ns) }),
        el('td', { cls: 'num', text: fmtCyc(x.ns * CLOCK_GHZ) }),
        el('td', { cls: 'num', text: fmtNs(x.cumNs) }),
        el('td', { cls: 'num', text: fmtCyc(x.cumCyc) })
      ]));
    });
    tbl.appendChild(tb);
    tbl.appendChild(el('tfoot', null, el('tr', null, [
      el('td', { text: 'Total (this load)' }), el('td', { cls: 'num', text: String(ss.length) }), el('td', { cls: 'num', text: '' }), el('td', { cls: 'num', text: '' }),
      el('td', { cls: 'num', text: '≈ ' + fmtNs(totalNs) }), el('td', { cls: 'num', text: '≈ ' + fmtCyc(totalCyc) })
    ])));

    var sec2 = el('div', { cls: 'section' });
    sec2.appendChild(el('h3', { text: 'Compared with cache hits (log scale)' }));
    sec2.appendChild(el('p', { cls: 'sub', text: 'Load-to-use latency in core cycles @ 5.0 GHz. Each grid line is ×10.' }));
    var chart = el('div', { cls: 'logchart' });
    var rows = [
      { lbl: 'L1D hit', sub: 'SOG', c: 4, cls: 'l1' },
      { lbl: 'L2 hit', sub: 'SOG', c: 14, cls: 'l2' },
      { lbl: 'L3 hit', sub: 'SOG, average', c: 46, cls: 'l3' },
      { lbl: 'DRAM access', sub: '≈ 70 ns measured', c: 70 * CLOCK_GHZ, cls: 'dram' },
      { lbl: 'This load — so far', sub: 'step ' + (S.idx + 1) + ' of ' + ss.length, c: curCyc, cls: 'me', me: true },
      { lbl: 'This load — total', sub: scenarioLabel(), c: totalCyc, cls: 'me final', me: true }
    ];
    function pctOf(c) { return Math.max(0, Math.min(100, Math.log(Math.max(c, 1)) / Math.LN10 / 4 * 100)); }
    rows.forEach(function (r) {
      chart.appendChild(el('div', { cls: 'lbl' + (r.me ? ' me' : '') }, [r.lbl, el('small', { text: r.sub })]));
      chart.appendChild(el('div', { cls: 'track' }, el('div', { cls: 'bar ' + r.cls, style: 'width:' + pctOf(r.c) + '%' })));
      chart.appendChild(el('div', { cls: 'num', text: (r.c === 4 || r.c === 14 ? '' : '≈ ') + fmtCyc(r.c) + ' cyc' }));
    });
    chart.appendChild(el('div', { cls: 'spacer-cell' }));
    var axis = el('div', { cls: 'axis' });
    [['1', 0], ['10', 25], ['100', 50], ['1 000', 75], ['10 000', 100]].forEach(function (t) {
      axis.appendChild(el('span', { style: 'left:' + t[1] + '%', text: t[0] }));
    });
    chart.appendChild(axis);
    sec2.appendChild(chart);
    sec2.appendChild(el('p', { cls: 'note' }, [
      'All values ≈. Assumptions: ', chipList(['a.clock', 'a.walklat']),
      ' · sources: ', chipList(['lat.table', 'dram.lat', 'd.cold'])
    ]));

    var two = el('div', { cls: 'two-col' });
    var left = el('div', null, [sec, el('div', { cls: 'table-scroll', style: 'margin-top:14px' }, tbl)]);
    two.appendChild(left);
    sec2.classList.remove('section');
    two.appendChild(sec2);
    panel.appendChild(two);
  }
  function scenarioLabel() {
    var sc = scenarioById(S.scenario);
    return sc ? sc.label : S.scenario;
  }

  /* ------------------------------------------------------------------ tabs */
  var TABS = ['address', 'structures', 'latency'];
  function selectTab(name, focus) {
    S.tab = name;
    TABS.forEach(function (t) {
      var on = t === name;
      var b = $('tab-' + t);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      $('panel-' + t).hidden = !on;
    });
    if (focus) $('tab-' + name).focus();
  }
  function initTabs() {
    TABS.forEach(function (t, i) {
      var b = $('tab-' + t);
      b.addEventListener('click', function () { selectTab(t); });
      b.addEventListener('keydown', function (e) {
        var j = null;
        if (e.key === 'ArrowRight') j = (i + 1) % TABS.length;
        else if (e.key === 'ArrowLeft') j = (i + TABS.length - 1) % TABS.length;
        else if (e.key === 'Home') j = 0;
        else if (e.key === 'End') j = TABS.length - 1;
        if (j != null) { e.preventDefault(); e.stopPropagation(); selectTab(TABS[j], true); }
      });
    });
  }

  /* ------------------------------------------------------------------ unit → inspector */
  var UNIT_CARD = {
    'lsu.dtlb1': 'dtlb1', 'mmu.dtlb2': 'dtlb2', 'mmu.pwc': 'pwc', 'mmu.pdc': 'pdc',
    'mmu.walker': 'walker', 'mmu': 'walker',
    'lsu.utag': 'l1d', 'lsu.l1tag': 'l1d', 'lsu.l1data': 'l1d',
    'l2': 'l2', 'l3': 'l3', 'l3.shadow': 'l3', 'ccx': 'l3', 'ccx.xi': 'l3',
    'lsu.mab': 'mab', 'lsu.ldq': 'ldq', 'lsu.stq': 'ldq', 'lsu': 'ldq', 'lsu.agu': 'ldq',
    'core.int': 'rax',
    'ifop': 'dram', 'iod': 'dram', 'iod.ccm': 'dram', 'iod.cs': 'dram', 'iod.umc': 'dram',
    'dimm': 'dram', 'dram.subA': 'dram', 'dram.subB': 'dram', 'dram.bank': 'dram', 'dram.rowbuf': 'dram'
  };
  var MEM_ROW = { 'mem.pml4': 0, 'mem.pdpt': 1, 'mem.pd': 2, 'mem.pt': 3 };

  function flash(node) {
    if (!node) return;
    node.classList.add('flash');
    try { node.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' }); } catch (e) { node.scrollIntoView(); }
    setTimeout(function () { node.classList.remove('flash'); }, 1800);
  }
  function inspectUnit(id) {
    if (!id) return;
    if (id === 'mem' || id.indexOf('mem.') === 0) {
      selectTab('address');
      var target = MEM_ROW[id] != null ? $('walk-row-' + MEM_ROW[id]) : (id === 'mem.data' ? document.querySelector('#panel-address .section:nth-child(2)') : $('walk-table'));
      if (target && target.tagName === 'TR') {
        target.classList.add('current');
        try { target.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' }); } catch (e) { /* noop */ }
        setTimeout(function () { if (curStep() && curStep().walkRow !== MEM_ROW[id]) target.classList.remove('current'); }, 1800);
      } else {
        flash(target);
      }
      return;
    }
    var card = UNIT_CARD[id];
    if (!card) {
      var p = id.split('.')[0];
      card = UNIT_CARD[p];
    }
    if (!card) return;
    selectTab('structures');
    var node = $('sc-' + card);
    if (node) {
      flash(node);
      try { node.focus({ preventScroll: true }); } catch (e) { node.focus(); }
    }
  }

  /* ------------------------------------------------------------------ render */
  function renderAll(animate) {
    if (!result) return;
    syncHeader();
    renderChapters();
    renderNarrative();
    renderStepperState();
    renderDiagram(animate);
    renderAddress();
    renderStructures();
    renderLatency();
    writeHash();
  }

  /* ------------------------------------------------------------------ boot */
  function boot() {
    $('theme-toggle').addEventListener('click', toggleTheme);
    updateThemeButton();
    var missing = [];
    if (!Z5.FACTS || !Z5.factById) missing.push('js/facts.js');
    if (!Z5.addr || !Z5.addr.parseVA || !Z5.addr.walk) missing.push('js/address.js');
    if (!Z5.sim || typeof Z5.sim.build !== 'function') missing.push('js/sim.js');
    if (typeof BigInt !== 'function') {
      pageError('Browser too old', 'This page needs BigInt support (any current Firefox, Chrome, Safari or Edge).');
      return;
    }
    if (missing.length) {
      pageError('Part of the site failed to load',
        'Missing or broken script(s): <code>' + missing.join('</code>, <code>') + '</code>. ' +
        'The walkthrough cannot run without them. Check that the files exist next to <code>index.html</code>; the ' +
        '<a href="evidence.html">evidence page</a> may still work.');
      $('main').hidden = true;
      document.querySelector('.stepper').hidden = true;
      document.querySelector('.panel-tabs').hidden = true;
      $('step-title').textContent = '';
      return;
    }

    var ex = Z5.addr.parseVA(EXAMPLE_VA_STR);
    S.va = ex.ok ? ex.va : B(EXAMPLE_VA_STR);
    var h = parseHash();
    applyHash(h);

    initHeader();
    initStepper();
    initKeyboard();
    initTabs();
    initDiagram();

    if (!rebuild()) return;
    renderAll(true);

    window.addEventListener('hashchange', function () {
      var raw = (location.hash || '').replace(/^#/, '');
      if (raw === lastHash) return;
      stop();
      var hh = parseHash();
      var prevDeep = S.deep;
      var changed = applyHash(hh);
      if (S.deep !== prevDeep && diagramOk) { try { Z5.diagram.setDeep(S.deep); } catch (e) { /* noop */ } }
      if (changed) { if (!rebuild()) return; } else S.idx = Math.max(0, Math.min(S.idx, steps().length - 1));
      renderAll(true);
    });
  }

  Z5.app = { state: S, go: go, setScenario: setScenario, setDeep: setDeep, inspectUnit: inspectUnit, selectTab: selectTab };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
