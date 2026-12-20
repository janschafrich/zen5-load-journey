/* Z5.diagram — inline SVG block diagram of the Zen 5 load path (Contract 3 in SPEC.md).
 * Classic script, no dependencies. Colours come only from CSS classes + CSS variables;
 * an injected <style> inside the SVG provides fallbacks (var(--x, fallback)).
 * Every number printed on a unit label is taken from js/facts.js.
 */
(function () {
  'use strict';
  var Z5 = window.Z5 = window.Z5 || {};
  var NS = 'http://www.w3.org/2000/svg';
  var VBW = 1200, VBH = 700;
  var KINDS = ['xlat', 'req', 'data', 'fill', 'ctrl'];

  /* ---------------------------------------------------------------- units */
  var UNITS = [
    { id: 'core.int', label: 'Integer core', parent: null, deep: false,
      desc: 'The execution core with the integer register file. The load writes its 8-byte result into RAX here when it completes.' },
    { id: 'lsu', label: 'Load/store unit (LSU)', parent: null, deep: false,
      desc: 'Handles every memory access of the core: computes addresses, translates them and reads the L1 data cache.' },
    { id: 'lsu.agu', label: 'AGU', parent: 'lsu', deep: false,
      desc: 'Address generation unit: computes the virtual address from the instruction operands, here simply VA = rbx.' },
    { id: 'lsu.ldq', label: 'Load queue (LDQ)', parent: 'lsu', deep: false,
      desc: 'Tracks every load that has not completed yet (64 entries). A load waits here during a TLB or cache miss.' },
    { id: 'lsu.stq', label: 'Store queue (STQ)', parent: 'lsu', deep: false,
      desc: 'Holds older stores (104 entries). A load checks it so it can receive data from a not-yet-written store (store-to-load forwarding).' },
    { id: 'lsu.dtlb1', label: 'L1 DTLB', parent: 'lsu', deep: false,
      desc: 'First-level data TLB: 96 recently used VA→PA translations, fully associative, looked up on every load.' },
    { id: 'lsu.utag', label: 'µtag way predictor', parent: 'lsu', deep: true,
      desc: 'A small virtually tagged predictor that guesses which L1D way holds the line, so only that way needs to be read.' },
    { id: 'lsu.l1tag', label: 'L1D tag array', parent: 'lsu', deep: false,
      desc: 'Holds the physical tag PA[47:12] of every line in the L1 data cache: 64 sets × 12 ways. A hit needs a matching, valid tag.' },
    { id: 'lsu.l1data', label: 'L1D data array', parent: 'lsu', deep: false,
      desc: 'The 48 KiB, 12-way L1 data cache storage, organised in 64-byte lines. Fastest level: about 4 cycles on a hit.' },
    { id: 'lsu.mab', label: 'Miss address buffer (MAB)', parent: 'lsu', deep: false,
      desc: 'Tracks L1D misses that are waiting for their line from L2 or beyond (up to 124 in flight).' },
    { id: 'mmu', label: 'MMU', parent: null, deep: false,
      desc: 'Memory management unit: the second-level TLB and the hardware page-table walkers that turn a virtual into a physical address.' },
    { id: 'mmu.dtlb2', label: 'L2 DTLB', parent: 'mmu', deep: false,
      desc: 'Second-level data TLB with 4096 entries (16-way). Checked when the L1 DTLB misses; a miss here starts a page walk.' },
    { id: 'mmu.walker', label: 'Page-table walkers', parent: 'mmu', deep: false,
      desc: 'Hardware state machines (6 of them) that read the four page-table levels from memory to find the physical page.' },
    { id: 'mmu.pwc', label: 'Page walk cache (PWC)', parent: 'mmu', deep: true,
      desc: 'Caches upper-level page-table entries (PDPE/PDE) so a later walk in the same region can skip levels.' },
    { id: 'mmu.pdc', label: 'Page directory cache (PDC)', parent: 'mmu', deep: true,
      desc: 'A 64-entry cache of upper-level page-table entries used by the walker to shorten walks.' },
    { id: 'l2', label: 'L2 cache', parent: null, deep: false,
      desc: 'Private 1 MiB, 16-way L2 cache of this core; inclusive of the L1D. About 14 cycles on a hit.' },
    { id: 'ccx', label: 'CCX (core complex)', parent: null, deep: false,
      desc: 'The group of 8 cores that share one L3 cache.' },
    { id: 'l3', label: 'L3 cache', parent: 'ccx', deep: false,
      desc: '32 MiB, 16-way L3 shared by the 8 cores of the CCX. It is a victim cache: filled with lines evicted from L2, not by DRAM fills.' },
    { id: 'l3.shadow', label: 'Shadow tags', parent: 'ccx', deep: true,
      desc: 'Copies of every L2 tag in the CCX, so the L3 can tell whether another core already holds the line.' },
    { id: 'ccx.xi', label: 'XI (eXternal Interface)', parent: 'ccx', deep: true,
      desc: 'The exit of the CCX towards the Infinity Fabric; requests that miss in L3 leave the core complex here.' },
    { id: 'ifop', label: 'Infinity Fabric link (IFOP)', parent: null, deep: false,
      desc: 'The die-to-die link between the CCD and the I/O die: 32 bytes per fabric clock for reads, 16 for writes.' },
    { id: 'iod', label: 'I/O die (IOD)', parent: null, deep: false,
      desc: 'The separate chip that holds the data fabric and the DDR5 memory controllers.' },
    { id: 'iod.ccm', label: 'CCM', parent: 'iod', deep: true,
      desc: 'Cache-coherent master: the fabric port where requests from a CCD enter the I/O die.' },
    { id: 'iod.cs', label: 'CS', parent: 'iod', deep: true,
      desc: 'Coherent station: makes sure no other cache holds a newer copy, then forwards the request to the right memory controller.' },
    { id: 'iod.umc', label: 'UMC (memory controller)', parent: 'iod', deep: false,
      desc: 'Unified memory controller: maps the physical address to a DRAM bank/row/column and issues the DDR5 commands (ACT, RD).' },
    { id: 'dimm', label: 'DDR5 DIMM', parent: null, deep: false,
      desc: 'The DDR5 memory module. Each DIMM has two independent 32-bit sub-channels.' },
    { id: 'dram.subA', label: 'Sub-channel A', parent: 'dimm', deep: false,
      desc: 'One 32-bit DDR5 sub-channel. A burst of 16 transfers (BL16) moves exactly one 64-byte cache line.' },
    { id: 'dram.subB', label: 'Sub-channel B', parent: 'dimm', deep: true,
      desc: 'The second, independent 32-bit sub-channel of the DIMM; not used by this load.' },
    { id: 'dram.bank', label: 'DRAM bank', parent: 'dimm', deep: true,
      desc: 'One of 32 banks (in 8 bank groups): a 2-D array of cells. A row must be opened (ACT) before columns can be read.' },
    { id: 'dram.rowbuf', label: 'Row buffer', parent: 'dram.bank', deep: true,
      desc: 'Sense amplifiers holding the currently open row; the RD command picks the 64-byte burst out of it.' },
    { id: 'mem', label: 'Physical memory contents', parent: null, deep: false,
      desc: 'What is stored in DRAM for this example: the four page-table pages the walker reads and the data page (addresses are illustrative).' },
    { id: 'mem.pml4', label: 'PML4 table', parent: 'mem', deep: false,
      desc: 'Top-level page table (4 KiB, 512 × 8-byte entries). CR3 points to it; VA[47:39] selects the entry.' },
    { id: 'mem.pdpt', label: 'PDPT table', parent: 'mem', deep: false,
      desc: 'Page-directory-pointer table; VA[38:30] selects the PDPE that points to the page directory.' },
    { id: 'mem.pd', label: 'PD table', parent: 'mem', deep: false,
      desc: 'Page directory; VA[29:21] selects the PDE that points to the page table.' },
    { id: 'mem.pt', label: 'PT table', parent: 'mem', deep: false,
      desc: 'Page table; VA[20:12] selects the PTE holding the physical frame number of the data page.' },
    { id: 'mem.data', label: 'Data page', parent: 'mem', deep: false,
      desc: 'The 4 KiB physical page that holds the 8 bytes being loaded; VA[11:0] is the offset inside it.' }
  ];

  /* text drawn in the boxes (numbers only from facts.js) */
  var TEXT = {
    'core.int': ['Integer core', 'register file · RAX'],
    'lsu': ['LSU · load/store unit'],
    'lsu.agu': ['AGU', '4 LS pipes'],
    'lsu.ldq': ['LDQ', '64 loads'],
    'lsu.stq': ['STQ', '104 stores'],
    'lsu.dtlb1': ['L1 DTLB', '96 · fully assoc.'],
    'lsu.utag': ['µtag', 'way predictor'],
    'lsu.l1tag': ['L1D tags', '64 sets × 12 ways'],
    'lsu.l1data': ['L1D data', '48 KiB · 12-way'],
    'lsu.mab': ['MAB', '124 misses'],
    'mmu': ['MMU'],
    'mmu.dtlb2': ['L2 DTLB', '4096 · 16-way'],
    'mmu.walker': ['Table walkers', '6 walkers'],
    'mmu.pwc': ['PWC', 'PDPE / PDE'],
    'mmu.pdc': ['PDC', '64 entries'],
    'l2': ['L2 cache', '1 MiB', '16-way', 'inclusive', 'private'],
    'ccx': ['CCX'],
    'l3': ['L3 cache', '32 MiB', '16-way', 'victim', 'shared'],
    'l3.shadow': ['Shadow', 'tags', 'L2 copies'],
    'ccx.xi': ['XI', 'exit'],
    'ifop': ['Infinity Fabric (IFOP)', '32 B/FCLK rd · 16 B/FCLK wr'],
    'iod': ['I/O die'],
    'iod.ccm': ['CCM', 'coherent master'],
    'iod.cs': ['CS', 'coherent station'],
    'iod.umc': ['UMC', 'memory controller', 'ACT · RD'],
    'dimm': ['DDR5 DIMM · DDR5-5600'],
    'dram.subA': ['Sub-ch. A', '32-bit · BL16'],
    'dram.subB': ['Sub-ch. B', '32-bit · BL16'],
    'dram.bank': ['Bank', '1 of 32 · 8 BG'],
    'dram.rowbuf': ['Row buffer', 'open row'],
    'mem': ['Physical memory contents (in DRAM, illustrative)'],
    'mem.pml4': ['PML4', '512 × 8 B'],
    'mem.pdpt': ['PDPT', '512 × 8 B'],
    'mem.pd': ['PD', '512 × 8 B'],
    'mem.pt': ['PT', '512 × 8 B'],
    'mem.data': ['Data page', '4 KiB']
  };
  var GROUPS = { lsu: 1, mmu: 1, ccx: 1, iod: 1, dimm: 1, mem: 1 };

  var BY_ID = {};
  UNITS.forEach(function (u) { BY_ID[u.id] = u; });

  /* ---------------------------------------------------------------- state */
  var S = {
    container: null, svg: null, deep: false, clickFn: null,
    els: {}, rects: {}, layers: {}, lastStep: null, animGen: 0
  };

  /* ---------------------------------------------------------------- helpers */
  function el(tag, attrs, parent, text) {
    var e = document.createElementNS(NS, tag);
    if (attrs) for (var k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function isVisible(id) {
    var u = BY_ID[id];
    while (u) {
      if (u.deep && !S.deep) return false;
      u = u.parent ? BY_ID[u.parent] : null;
    }
    return true;
  }
  function mapVisible(id) {
    var u = BY_ID[id];
    if (!u) return null;
    while (u && !isVisible(u.id)) u = u.parent ? BY_ID[u.parent] : null;
    return u ? u.id : null;
  }
  function ancestors(id) {
    var out = [], u = BY_ID[id];
    while (u && u.parent) { out.push(u.parent); u = BY_ID[u.parent]; }
    return out;
  }
  function isAncestor(a, b) { return ancestors(b).indexOf(a) >= 0; } // a is ancestor of b
  function hasVisibleChild(id) {
    for (var i = 0; i < UNITS.length; i++) if (UNITS[i].parent === id && isVisible(UNITS[i].id)) return true;
    return false;
  }
  function clamp(v, lo, hi) { return lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)); }
  function textW(s, size) { return String(s).length * size * 0.56; }
  function reducedMotion() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
    catch (e) { return false; }
  }

  /* ---------------------------------------------------------------- layout */
  var FRAMES = {
    ccd: { x: 10, y: 40, w: 680, h: 452, label: 'CCD (1 of 2) · 8 cores · 32 MB L3' },
    core: { x: 20, y: 64, w: 556, h: 420, label: 'Zen 5 core (1 of 8)' }
  };

  function layout() {
    var R = {};
    function put(id, x, y, w, h) { if (isVisible(id)) R[id] = { x: x, y: y, w: w, h: h }; }
    function vis(list) { return list.filter(isVisible); }
    function grid(ids, x, y, w, h, cols, gap) {
      var rows = Math.ceil(ids.length / cols);
      var cw = (w - gap * (cols - 1)) / cols, rh = (h - gap * (rows - 1)) / rows;
      ids.forEach(function (id, i) {
        var r = Math.floor(i / cols), c = i % cols;
        var span = (r === rows - 1 && ids.length % cols === 1 && i === ids.length - 1);
        put(id, x + c * (cw + gap), y + r * (rh + gap), span ? w : cw, rh);
      });
    }
    function stack(ids, x, y, w, h, gap, weights, maxH) {
      var tw = 0;
      ids.forEach(function (id) { tw += (weights && weights[id]) || 1; });
      var avail = h - gap * (ids.length - 1);
      var unit = avail / tw;
      var total = 0;
      var hs = ids.map(function (id) {
        var hh = unit * ((weights && weights[id]) || 1);
        if (maxH) hh = Math.min(hh, maxH);
        total += hh; return hh;
      });
      total += gap * (ids.length - 1);
      var cy = y + (h - total) / 2;
      ids.forEach(function (id, i) { put(id, x, cy, w, hs[i]); cy += hs[i] + gap; });
    }

    put('core.int', 30, 90, 270, 50);
    put('lsu', 30, 150, 270, 326);
    grid(vis(['lsu.agu', 'lsu.ldq', 'lsu.stq', 'lsu.dtlb1', 'lsu.l1tag', 'lsu.l1data', 'lsu.mab', 'lsu.utag']),
      38, 176, 254, 292, 2, 14);
    put('mmu', 310, 90, 156, 386);
    stack(vis(['mmu.dtlb2', 'mmu.walker', 'mmu.pwc', 'mmu.pdc']), 318, 116, 140, 352, 14,
      { 'mmu.walker': 1.25 }, S.deep ? 0 : 110);
    put('l2', 476, 90, 90, 386);
    put('ccx', 586, 64, 96, 420);
    stack(vis(['l3', 'l3.shadow', 'ccx.xi']), 594, 90, 80, 386, 10, { l3: 3.2, 'l3.shadow': 1.3 });
    put('ifop', 700, 64, 46, 420);
    put('iod', 756, 40, 162, 452);
    stack(vis(['iod.ccm', 'iod.cs', 'iod.umc']), 766, 74, 142, 408, 30, null, 120);
    put('dimm', 930, 40, 260, 452);
    if (S.deep) {
      put('dram.subA', 940, 74, 116, 92);
      put('dram.subB', 1064, 74, 116, 92);
      put('dram.bank', 940, 196, 240, 286);
      put('dram.rowbuf', 954, 420, 212, 48);
    } else {
      put('dram.subA', 940, 74, 240, 120);
    }
    put('mem', 440, 512, 750, 178);
    var ids = ['mem.pml4', 'mem.pdpt', 'mem.pd', 'mem.pt', 'mem.data'];
    var px = 500, gap = 24, pw = (1178 - px - gap * 4) / 5;
    ids.forEach(function (id, i) { put(id, px + i * (pw + gap), 540, pw, 138); });
    return R;
  }

  /* ---------------------------------------------------------------- style */
  var CSS = [
    '.z5-diagram{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
    '.z5-diagram .frame{fill:none;stroke:var(--c-unit-stroke,#46658c);stroke-width:1.2;opacity:.75}',
    '.z5-diagram .frame-ccd{stroke-width:2}',
    '.z5-diagram text.frame-label{fill:var(--c-muted,#5b6b80);font-size:12px;font-weight:700;letter-spacing:.04em}',
    '.z5-diagram .unit>.box{fill:var(--c-unit-bg,#ffffff);stroke:var(--c-unit-stroke,#46658c);stroke-width:1.5}',
    '.z5-diagram .unit.group>.box{fill:var(--c-group-bg,rgba(70,101,140,.06));stroke-dasharray:6 4}',
    '.z5-diagram .unit.container>.box{fill:var(--c-group-bg,rgba(70,101,140,.06))}',
    '.z5-diagram .unit.deep>.box{stroke-dasharray:3 3}',
    '.z5-diagram .unit{cursor:pointer;transition:opacity .25s}',
    '.z5-diagram .unit:focus{outline:none}',
    '.z5-diagram .unit:hover>.box{stroke-width:2.4}',
    '.z5-diagram .unit:focus-visible>.box{stroke:var(--c-focus,#0b8fb3);stroke-width:3.5;stroke-dasharray:4 2}',
    '.z5-diagram .unit.focus>.box{stroke:var(--c-focus,#0b8fb3);stroke-width:3.5;stroke-dasharray:none;filter:url(#z5d-glow)}',
    '.z5-diagram .unit.dim{opacity:.45}',
    '.z5-diagram.no-deep .unit.deep{display:none}',
    '.z5-diagram .unit text.label{fill:var(--c-text,#14233a);font-size:13px;font-weight:700}',
    '.z5-diagram .unit text.sub{fill:var(--c-muted,#5b6b80);font-size:11px;font-weight:400}',
    '.z5-diagram .unit text.glabel{fill:var(--c-text,#14233a);font-size:12px;font-weight:700;letter-spacing:.03em}',
    '.z5-diagram .unit .deep-flag{fill:var(--c-muted,#5b6b80);opacity:.7}',
    '.z5-diagram .unit.focus .deep-flag{fill:var(--c-focus,#0b8fb3);opacity:1}',
    '.z5-diagram .deco .slot{fill:none;stroke:var(--c-unit-stroke,#46658c);stroke-width:1}',
    '.z5-diagram .deco .slot.busy{fill:var(--c-xlat,#8e44ad);stroke:var(--c-xlat,#8e44ad)}',
    '.z5-diagram .deco .cells{stroke:var(--c-unit-stroke,#46658c);stroke-width:.7;opacity:.45;fill:none}',
    '.z5-diagram .deco .entry{stroke:var(--c-unit-stroke,#46658c);stroke-width:.8;opacity:.5}',
    '.z5-diagram .unit.focus .deco .entry{stroke:var(--c-focus,#0b8fb3);opacity:.8}',
    '.z5-diagram .wire{fill:none;stroke:var(--c-unit-stroke,#46658c);stroke-width:1.6;opacity:.45}',
    '.z5-diagram .ptr{fill:none;stroke:var(--c-muted,#5b6b80);stroke-width:1.3;stroke-dasharray:3 2;opacity:.8}',
    '.z5-diagram .mk-wire path{fill:var(--c-unit-stroke,#46658c)}',
    '.z5-diagram .mk-ptr path{fill:var(--c-muted,#5b6b80)}',
    '.z5-diagram text.hint{fill:var(--c-muted,#5b6b80);font-size:11px;font-style:italic}',
    '.z5-diagram text.wlabel{fill:var(--c-muted,#5b6b80);font-size:10px}',
    '.z5-diagram .glow-flood{flood-color:var(--c-focus,#0b8fb3);flood-opacity:.75}',
    /* packets */
    '.z5-diagram .pkt-xlat{color:var(--c-xlat,#8e44ad)}',
    '.z5-diagram .pkt-req{color:var(--c-req,#1f6fd1)}',
    '.z5-diagram .pkt-data,.z5-diagram .pkt-fill{color:var(--c-data,#d9730d)}',
    '.z5-diagram .pkt-ctrl{color:var(--c-ctrl,#6b7686)}',
    '.z5-diagram .pkt{stroke-dasharray:none;stroke:none}',
    '.z5-diagram .pkt path.pkt-line{fill:none;stroke:currentColor;stroke-width:2.4;stroke-linejoin:round}',
    '.z5-diagram .pkt-xlat path.pkt-line{stroke-dasharray:8 5}',
    '.z5-diagram .pkt-req path.pkt-line{stroke-dasharray:none}',
    '.z5-diagram .pkt-data path.pkt-line{stroke-width:4;stroke-dasharray:none}',
    '.z5-diagram .pkt-fill path.pkt-line{stroke-width:4;stroke-dasharray:14 4}',
    '.z5-diagram .pkt-ctrl path.pkt-line{stroke-dasharray:1.5 5;stroke-linecap:round;stroke-width:2.6}',
    '.z5-diagram .pkt.done path.pkt-line{opacity:.8}',
    '.z5-diagram .pkt .token{fill:currentColor;stroke:var(--c-unit-bg,#fff);stroke-width:1.5;stroke-dasharray:none}',
    '.z5-diagram .pkt rect.plabel-bg{fill:var(--c-unit-bg,#fff);stroke:currentColor;stroke-width:1.3;stroke-dasharray:none;opacity:.95}',
    '.z5-diagram .pkt text.plabel{fill:var(--c-text,#14233a);stroke:none;font-size:11px;font-weight:600;paint-order:normal}',
    '.z5-diagram .pkt .pulse{fill:none;stroke:currentColor;stroke-width:2.5;stroke-dasharray:none}',
    '.z5-diagram .pkt .loop{fill:none;stroke:currentColor;stroke-width:2.2}',
    '.z5-diagram .mk path{fill:currentColor;stroke:none}',
    '.z5-diagram .mk path.open{fill:none;stroke:currentColor;stroke-width:1.8;stroke-dasharray:none}',
    /* legend */
    '.z5-diagram .legend>rect.lg-box{fill:var(--c-group-bg,rgba(70,101,140,.06));stroke:var(--c-unit-stroke,#46658c);stroke-width:1;stroke-dasharray:6 4}',
    '.z5-diagram .legend text{fill:var(--c-text,#14233a);font-size:11px}',
    '.z5-diagram .legend text.lg-title{font-weight:700;font-size:12px}',
    '.z5-diagram .legend rect.lg-focus{fill:var(--c-unit-bg,#fff);stroke:var(--c-focus,#0b8fb3);stroke-width:3}',
    '.z5-diagram .legend rect.lg-deep{fill:var(--c-unit-bg,#fff);stroke:var(--c-unit-stroke,#46658c);stroke-width:1.5;stroke-dasharray:3 3}'
  ].join('\n');

  /* ---------------------------------------------------------------- build */
  function build() {
    var svg = S.svg;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    S.els = {}; S.animGen++;
    svg.setAttribute('class', 'z5-diagram ' + (S.deep ? 'deep-on' : 'no-deep'));
    el('style', null, svg, CSS);
    el('title', null, svg, 'Zen 5 memory hierarchy: core, LSU, MMU, L2, L3, Infinity Fabric, I/O die, DDR5 DIMM, physical memory');
    buildDefs(svg);

    S.rects = layout();
    var R = S.rects;
    S.layers.frames = el('g', { 'class': 'frames' }, svg);
    S.layers.wires = el('g', { 'class': 'wires' }, svg);
    S.layers.units = el('g', { 'class': 'units' }, svg);
    S.layers.legend = el('g', { 'class': 'legend' }, svg);
    S.layers.pkts = el('g', { 'class': 'pkts' }, svg);

    S.headers = [];
    ['ccd', 'core'].forEach(function (k) {
      var f = FRAMES[k];
      S.headers.push({ id: 'frame-' + k, x: f.x + 6, y: f.y + 3, w: textW(f.label, 12) + 10, h: 19 });
      el('rect', { 'class': 'frame frame-' + k, x: f.x, y: f.y, width: f.w, height: f.h, rx: k === 'ccd' ? 10 : 7 }, S.layers.frames);
      el('text', { 'class': 'frame-label', x: f.x + 10, y: f.y + 17 }, S.layers.frames, f.label);
    });

    UNITS.forEach(function (u) { if (R[u.id]) buildUnit(u, R[u.id]); });
    buildWires();
    buildLegend();
  }

  function buildDefs(svg) {
    var defs = el('defs', null, svg);
    var f = el('filter', { id: 'z5d-glow', x: '-25%', y: '-25%', width: '150%', height: '150%' }, defs);
    el('feFlood', { 'class': 'glow-flood', result: 'c' }, f);
    el('feComposite', { 'in': 'c', in2: 'SourceAlpha', operator: 'in', result: 's' }, f);
    el('feGaussianBlur', { 'in': 's', stdDeviation: 4, result: 'b' }, f);
    var m = el('feMerge', null, f);
    el('feMergeNode', { 'in': 'b' }, m);
    el('feMergeNode', { 'in': 'SourceGraphic' }, m);

    function marker(id, cls, w, h, refX, d, open) {
      var mk = el('marker', { id: id, 'class': cls, markerWidth: w, markerHeight: h, refX: refX, refY: h / 2,
        orient: 'auto', markerUnits: 'userSpaceOnUse', viewBox: '0 0 ' + w + ' ' + h }, defs);
      el('path', { d: d, 'class': open ? 'open' : null }, mk);
    }
    marker('z5d-mk-xlat', 'mk pkt-xlat', 14, 14, 11, 'M2,2 L12,7 L2,12', true);
    marker('z5d-mk-req', 'mk pkt-req', 12, 12, 10, 'M0,0 L12,6 L0,12 Z');
    marker('z5d-mk-data', 'mk pkt-data', 16, 16, 13, 'M0,1 L16,8 L0,15 L4,8 Z');
    marker('z5d-mk-fill', 'mk pkt-fill', 18, 16, 15, 'M0,1 L3,1 L3,15 L0,15 Z M5,1 L18,8 L5,15 Z');
    marker('z5d-mk-ctrl', 'mk pkt-ctrl', 10, 10, 6, 'M1,5 A4,4 0 1,0 9,5 A4,4 0 1,0 1,5 Z');
    marker('z5d-mk-wire', 'mk-wire', 8, 8, 7, 'M0,0 L8,4 L0,8 Z');
    marker('z5d-mk-ptr', 'mk-ptr', 8, 8, 7, 'M0,0 L8,4 L0,8 Z');
  }

  function buildUnit(u, r) {
    var isGroup = !!GROUPS[u.id];
    var container = !isGroup && hasVisibleChild(u.id);
    var cls = 'unit u-' + u.id.replace(/\./g, '-') + (isGroup ? ' group' : '') + (container ? ' container' : '') + (u.deep ? ' deep' : '');
    var g = el('g', { 'class': cls, 'data-unit': u.id, role: 'button', tabindex: 0,
      'aria-label': u.label + ' — ' + u.desc }, S.layers.units);
    el('title', null, g, u.label + ': ' + u.desc);
    var isPage = u.parent === 'mem';
    if (isPage) {
      var c = 12;
      el('path', { 'class': 'box', d: 'M' + r.x + ',' + r.y + ' H' + (r.x + r.w - c) + ' L' + (r.x + r.w) + ',' + (r.y + c) +
        ' V' + (r.y + r.h) + ' H' + r.x + ' Z' }, g);
    } else {
      el('rect', { 'class': 'box', x: r.x, y: r.y, width: r.w, height: r.h, rx: isGroup ? 8 : 5 }, g);
    }
    var lines = TEXT[u.id] || [u.label];
    var deco = el('g', { 'class': 'deco' }, g);

    if (isGroup || container) {
      el('text', { 'class': isGroup ? 'glabel' : 'label', x: r.x + 10, y: r.y + 17 }, g, lines[0]);
      var hw = textW(lines[0], 13) + 14;
      if (lines[1]) {
        el('text', { 'class': 'sub', x: r.x + 10 + textW(lines[0], 13) + 8, y: r.y + 17 }, g, lines[1]);
        hw += textW(lines[1], 11) + 8;
      }
      S.headers.push({ id: u.id, x: r.x + 4, y: r.y + 3, w: hw, h: 19 });
    } else if (u.id === 'ifop') {
      var cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      var t = el('g', { transform: 'rotate(-90 ' + cx + ' ' + cy + ')' }, g);
      el('text', { 'class': 'label', x: cx, y: cy - 2, 'text-anchor': 'middle' }, t, lines[0]);
      el('text', { 'class': 'sub', x: cx, y: cy + 14, 'text-anchor': 'middle' }, t, lines[1]);
    } else {
      var extra = 0;
      if (u.id === 'mmu.walker') extra = 18;
      if (isPage) extra = 46;
      var n = lines.length, lh = 14;
      var total = 15 + lh * (n - 1);
      var y0 = r.y + (r.h - extra - total) / 2 + 12;
      if (isPage) y0 = r.y + 22;
      lines.forEach(function (s, i) {
        el('text', { 'class': i === 0 ? 'label' : 'sub', x: r.x + r.w / 2, y: y0 + (i === 0 ? 0 : 2 + i * lh), 'text-anchor': 'middle' }, g, s);
      });
    }

    if (u.id === 'mmu.walker') {
      var sw = (r.w - 24 - 5 * 5) / 6;
      for (var i = 0; i < 6; i++) {
        el('rect', { 'class': 'slot slot-' + i, x: r.x + 12 + i * (sw + 5), y: r.y + r.h - 22, width: sw, height: 10, rx: 2 }, deco);
      }
    }
    if (isPage) {
      for (var k = 0; k < 6; k++) {
        var yy = r.y + r.h - 54 + k * 8;
        el('line', { 'class': 'entry', x1: r.x + 10, x2: r.x + r.w - 10, y1: yy, y2: yy }, deco);
      }
    }
    if (u.id === 'dram.bank') {
      var top = r.y + 30, bot = S.rects['dram.rowbuf'] ? S.rects['dram.rowbuf'].y - 10 : r.y + r.h - 10;
      var d = '';
      for (var yy2 = top; yy2 <= bot; yy2 += 12) d += 'M' + (r.x + 14) + ',' + yy2 + 'H' + (r.x + r.w - 14);
      for (var xx = r.x + 14; xx <= r.x + r.w - 14; xx += 16) d += 'M' + xx + ',' + top + 'V' + bot;
      el('path', { 'class': 'cells', d: d }, deco);
      el('text', { 'class': 'sub', x: r.x + r.w / 2, y: (top + bot) / 2 + 4, 'text-anchor': 'middle' }, deco, 'rows × columns of cells');
    }
    if (u.deep) {
      el('path', { 'class': 'deep-flag', d: 'M' + (r.x + r.w - 12) + ',' + (r.y + 1.5) + ' H' + (r.x + r.w - 1.5) + ' V' + (r.y + 12) + ' Z' }, g);
    }

    function fire(ev) {
      ev.stopPropagation();
      if (S.clickFn) { try { S.clickFn(u.id); } catch (e) { console.error(e); } }
    }
    g.addEventListener('click', fire);
    g.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') { ev.preventDefault(); fire(ev); }
    });
    S.els[u.id] = g;
  }

  function buildWires() {
    var R = S.rects, L = S.layers.wires;
    function wire(pts, arrow) {
      var d = 'M' + pts.map(function (p) { return p[0] + ',' + p[1]; }).join(' L');
      el('path', { 'class': 'wire', d: d, 'marker-end': arrow ? 'url(#z5d-mk-wire)' : null }, L);
    }
    var l3 = R.l3, l2 = R.l2;
    var y = clamp(l3.y + l3.h / 2, l2.y + 10, l2.y + l2.h - 10);
    wire([[l2.x + l2.w, y], [l3.x, y]]);
    var src = R['ccx.xi'] || R.l3;
    var ys = src.y + src.h / 2;
    wire([[src.x + src.w, ys], [R.ifop.x, ys]]);
    var iodKids = ['iod.ccm', 'iod.cs', 'iod.umc'].filter(function (id) { return R[id]; });
    var first = R[iodKids[0]];
    wire([[R.ifop.x + R.ifop.w, first.y + first.h / 2], [first.x, first.y + first.h / 2]]);
    for (var i = 1; i < iodKids.length; i++) {
      var a = R[iodKids[i - 1]], b = R[iodKids[i]];
      wire([[a.x + a.w / 2, a.y + a.h], [b.x + b.w / 2, b.y - 1]], true);
    }
    var umc = R['iod.umc'], sa = R['dram.subA'];
    var uy = umc.y + umc.h / 2, sy = sa.y + sa.h / 2;
    wire([[umc.x + umc.w, uy], [924, uy], [924, sy], [sa.x, sy]]);
    // pointer chain between page-table pages
    var pages = ['mem.pml4', 'mem.pdpt', 'mem.pd', 'mem.pt', 'mem.data'];
    var p0 = R[pages[0]];
    var py = p0.y + 70;
    el('text', { 'class': 'wlabel', x: R.mem.x + 14, y: py + 4 }, L, 'CR3');
    el('path', { 'class': 'ptr', d: 'M' + (R.mem.x + 36) + ',' + py + ' H' + (p0.x - 2), 'marker-end': 'url(#z5d-mk-ptr)' }, L);
    for (var j = 1; j < pages.length; j++) {
      var pa = R[pages[j - 1]], pb = R[pages[j]];
      el('path', { 'class': 'ptr', d: 'M' + (pa.x + pa.w) + ',' + py + ' H' + (pb.x - 2), 'marker-end': 'url(#z5d-mk-ptr)' }, L);
    }
    if (!S.deep) {
      el('text', { 'class': 'hint', x: 1060, y: 300, 'text-anchor': 'middle' }, L, 'banks & row buffer:');
      el('text', { 'class': 'hint', x: 1060, y: 315, 'text-anchor': 'middle' }, L, 'turn on Zen 5 deep dive');
      el('text', { 'class': 'hint', x: 837, y: 470, 'text-anchor': 'middle' }, L, 'CCM → CS → UMC in deep dive');
    }
  }

  function buildLegend() {
    var L = S.layers.legend;
    var x = 10, y = 512, w = 420, h = 178;
    el('rect', { 'class': 'lg-box', x: x, y: y, width: w, height: h, rx: 8 }, L);
    el('text', { 'class': 'lg-title', x: x + 10, y: y + 18 }, L, 'Legend');
    var items = [
      ['xlat', 'translation (TLB / page walk)'],
      ['req', 'request (address)'],
      ['data', 'data (64 B line / value)'],
      ['fill', 'fill (line written into a cache)'],
      ['ctrl', 'control (command / ack)']
    ];
    items.forEach(function (it, i) {
      var yy = y + 40 + i * 25;
      var g = el('g', { 'class': 'pkt pkt-' + it[0] + ' done' }, L);
      el('path', { 'class': 'pkt-line', d: 'M' + (x + 14) + ',' + yy + ' H' + (x + 74), 'marker-end': 'url(#z5d-mk-' + it[0] + ')' }, g);
      el('text', { x: x + 86, y: yy + 4 }, L, it[1]);
    });
    var lx = x + 270;
    el('rect', { 'class': 'lg-focus', x: lx, y: y + 30, width: 28, height: 18, rx: 4 }, L);
    el('text', { x: lx + 36, y: y + 43 }, L, 'focused unit');
    el('rect', { 'class': 'lg-deep', x: lx, y: y + 58, width: 28, height: 18, rx: 4 }, L);
    el('text', { x: lx + 36, y: y + 71 }, L, 'Zen 5 detail');
    el('text', { x: lx, y: y + 100 }, L, 'Click a unit to');
    el('text', { x: lx, y: y + 115 }, L, 'inspect it.');
  }

  /* ---------------------------------------------------------------- routing */
  function sideDir(s) { return s === 'L' ? [-1, 0] : s === 'R' ? [1, 0] : s === 'T' ? [0, -1] : [0, 1]; }

  function portsOf(r, other, off) {
    var oc = { x: other.x + other.w / 2, y: other.y + other.h / 2 };
    var cx = r.x + r.w / 2, cy = r.y + r.h / 2, out = [], seen = {};
    function add(x, y, s) { var k = s + Math.round(x) + ',' + Math.round(y); if (!seen[k]) { seen[k] = 1; out.push({ x: x, y: y, s: s }); } }
    [cy, oc.y].forEach(function (yy) {
      var y = clamp(yy + off, r.y + 6, r.y + r.h - 6);
      add(r.x, y, 'L'); add(r.x + r.w, y, 'R');
    });
    [cx, oc.x].forEach(function (xx) {
      var x = clamp(xx + off, r.x + 6, r.x + r.w - 6);
      add(x, r.y, 'T'); add(x, r.y + r.h, 'B');
    });
    return out;
  }

  function channels() {
    var xsE = [], ysE = [];
    function addR(r) { xsE.push(r.x, r.x + r.w); ysE.push(r.y, r.y + r.h); }
    for (var id in S.rects) addR(S.rects[id]);
    addR(FRAMES.ccd); addR(FRAMES.core); addR({ x: 10, y: 512, w: 420, h: 178 });
    function mids(arr, extra) {
      arr.sort(function (a, b) { return a - b; });
      var out = extra.slice();
      for (var i = 1; i < arr.length; i++) if (arr[i] - arr[i - 1] >= 5) out.push((arr[i] + arr[i - 1]) / 2);
      return out;
    }
    return { xs: mids(xsE, [4, VBW - 4]), ys: mids(ysE, [24, VBH - 4]) };
  }

  function simplify(pts) {
    var out = [pts[0]];
    for (var i = 1; i < pts.length; i++) {
      var p = pts[i], q = out[out.length - 1];
      if (Math.abs(p.x - q.x) < 0.5 && Math.abs(p.y - q.y) < 0.5) continue;
      if (out.length >= 2) {
        var o = out[out.length - 2];
        if ((Math.abs(o.x - q.x) < 0.5 && Math.abs(q.x - p.x) < 0.5) || (Math.abs(o.y - q.y) < 0.5 && Math.abs(q.y - p.y) < 0.5)) {
          out[out.length - 1] = p; continue;
        }
      }
      out.push(p);
    }
    return out;
  }

  function segHits(a, b, r, pad) {
    var x0 = r.x - pad, x1 = r.x + r.w + pad, y0 = r.y - pad, y1 = r.y + r.h + pad;
    if (Math.abs(a.y - b.y) < 0.5) {
      return a.y > y0 && a.y < y1 && Math.max(a.x, b.x) > x0 && Math.min(a.x, b.x) < x1;
    }
    return a.x > x0 && a.x < x1 && Math.max(a.y, b.y) > y0 && Math.min(a.y, b.y) < y1;
  }

  function route(aId, bId, off, prevSegs) {
    var A = S.rects[aId], B = S.rects[bId];
    var ch = channels();
    var excl = {}; [aId, bId].concat(ancestors(aId), ancestors(bId)).forEach(function (i) { excl[i] = 1; });
    var leaves = [], groups = [];
    for (var id in S.rects) {
      if (excl[id] || id === 'ifop') continue; // the IFOP is a link: packets may pass through it
      if (isAncestor(aId, id) || isAncestor(bId, id)) continue;
      (hasVisibleChild(id) ? groups : leaves).push(S.rects[id]);
    }
    leaves.push({ x: 10, y: 512, w: 420, h: 178 }); // legend
    var heads = S.headers.filter(function (h) { return h.id !== aId && h.id !== bId; });

    var cands = [];
    function push(pts) { cands.push(pts); }
    function near(list, v, dir, n) {
      return list.filter(function (c) { return (c - v) * dir > 5; })
        .sort(function (p, q) { return Math.abs(p - v) - Math.abs(q - v); }).slice(0, n)
        .map(function (c) { return c + off; });
    }
    var PA = portsOf(A, B, off), PB = portsOf(B, A, off);
    PA.forEach(function (pa) {
      PB.forEach(function (pb) {
        var ha = pa.s === 'L' || pa.s === 'R', hb = pb.s === 'L' || pb.s === 'R';
        var da = sideDir(pa.s), db = sideDir(pb.s);
        if (ha && hb) {
          if (Math.abs(pa.y - pb.y) < 0.5) push([pa, pb]);
          ch.xs.concat([(pa.x + pb.x) / 2 - off]).forEach(function (mx) {
            mx += off; push([pa, { x: mx, y: pa.y }, { x: mx, y: pb.y }, pb]);
          });
          near(ch.xs, pa.x, da[0], 3).forEach(function (x1) {
            near(ch.xs, pb.x, db[0], 3).forEach(function (x2) {
              ch.ys.forEach(function (ly) {
                ly += off;
                push([pa, { x: x1, y: pa.y }, { x: x1, y: ly }, { x: x2, y: ly }, { x: x2, y: pb.y }, pb]);
              });
            });
          });
        } else if (!ha && !hb) {
          if (Math.abs(pa.x - pb.x) < 0.5) push([pa, pb]);
          ch.ys.concat([(pa.y + pb.y) / 2 - off]).forEach(function (my) {
            my += off; push([pa, { x: pa.x, y: my }, { x: pb.x, y: my }, pb]);
          });
          near(ch.ys, pa.y, da[1], 3).forEach(function (y1) {
            near(ch.ys, pb.y, db[1], 3).forEach(function (y2) {
              ch.xs.forEach(function (lx) {
                lx += off;
                push([pa, { x: pa.x, y: y1 }, { x: lx, y: y1 }, { x: lx, y: y2 }, { x: pb.x, y: y2 }, pb]);
              });
            });
          });
        } else if (ha && !hb) {
          push([pa, { x: pb.x, y: pa.y }, pb]);
          near(ch.xs, pa.x, da[0], 4).forEach(function (mx) {
            near(ch.ys, pb.y, db[1], 4).forEach(function (my) {
              push([pa, { x: mx, y: pa.y }, { x: mx, y: my }, { x: pb.x, y: my }, pb]);
            });
          });
        } else {
          push([pa, { x: pa.x, y: pb.y }, pb]);
          near(ch.ys, pa.y, da[1], 4).forEach(function (my) {
            near(ch.xs, pb.x, db[0], 4).forEach(function (mx) {
              push([pa, { x: pa.x, y: my }, { x: mx, y: my }, { x: mx, y: pb.y }, pb]);
            });
          });
        }
      });
    });

    var scored = [];
    cands.forEach(function (raw) {
      var pts = simplify(raw);
      if (pts.length < 2) return;
      var pa = raw[0], pb = raw[raw.length - 1];
      var da = sideDir(pa.s), db = sideDir(pb.s);
      var f = pts[1], l = pts[pts.length - 2];
      var outA = (f.x - pts[0].x) * da[0] + (f.y - pts[0].y) * da[1];
      var inB = (pb.x - l.x) * db[0] + (pb.y - l.y) * db[1];
      if (outA < 4 || -inB < 6) return;
      var len = 0;
      for (var i = 1; i < pts.length; i++) len += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
      scored.push({ pts: pts, base: len + (pts.length - 2) * 60 });
    });
    scored.sort(function (p, q) { return p.base - q.base; });

    var best = null;
    for (var c = 0; c < scored.length; c++) {
      var s = scored[c];
      if (best && s.base >= best.cost) break;
      var cost = s.base, pts = s.pts;
      for (var k = 1; k < pts.length && (!best || cost < best.cost); k++) {
        var p = pts[k - 1], q = pts[k];
        for (var j = 0; j < leaves.length; j++) if (segHits(p, q, leaves[j], 3)) cost += 1000;
        for (var m = 0; m < groups.length; m++) if (segHits(p, q, groups[m], -2)) cost += 150;
        for (var hh = 0; hh < heads.length; hh++) if (segHits(p, q, heads[hh], 1)) cost += 120;
        if (k > 1 && segHits(p, q, A, -1)) cost += 1000;
        if (k < pts.length - 1 && segHits(p, q, B, -1)) cost += 1000;
        for (var n = 0; n < prevSegs.length; n++) cost += overlap(p, q, prevSegs[n][0], prevSegs[n][1]) * 2;
      }
      if (!best || cost < best.cost) best = { pts: pts, cost: cost };
    }
    return best ? best.pts : null;
  }

  function overlap(a, b, c, d) {
    var ha = Math.abs(a.y - b.y) < 0.5, hc = Math.abs(c.y - d.y) < 0.5;
    if (ha !== hc) return 0;
    if (ha) {
      if (Math.abs(a.y - c.y) > 4) return 0;
      return Math.max(0, Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) - Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)));
    }
    if (Math.abs(a.x - c.x) > 4) return 0;
    return Math.max(0, Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) - Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)));
  }

  /* ---------------------------------------------------------------- labels */
  function rectOverlap(a, b) {
    var w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    var h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
  }

  function placeLabel(text, pts, taken, ownId) {
    var w = textW(text, 11) + 12, h = 17;
    var best = null;
    var leaves = [];
    for (var id in S.rects) if (!hasVisibleChild(id) && id !== ownId) leaves.push(S.rects[id]);
    for (var i = 1; i < pts.length; i++) {
      var p = pts[i - 1], q = pts[i];
      var segLen = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
      var horiz = Math.abs(p.y - q.y) < 0.5;
      [0.5, 0.3, 0.7, 0.15, 0.85].forEach(function (f) {
        var cx = p.x + (q.x - p.x) * f, cy = p.y + (q.y - p.y) * f;
        var offs = horiz ? [[0, 0], [0, -13], [0, 13], [0, -22], [0, 22]] : [[0, 0], [w / 2 + 4, 0], [-w / 2 - 4, 0]];
        offs.forEach(function (o) {
          var r = { x: cx + o[0] - w / 2, y: cy + o[1] - h / 2, w: w, h: h };
          if (r.x < 2 || r.x + r.w > VBW - 2 || r.y < 2 || r.y + r.h > VBH - 2) return;
          var cost = (horiz ? 0 : 40) - Math.min(segLen, 300) * 0.3 + Math.abs(f - 0.5) * 30 + (o[0] || o[1] ? 10 : 0);
          taken.forEach(function (t) { cost += rectOverlap(r, t) * 20; });
          [pts[0], pts[pts.length - 1]].forEach(function (e) {
            cost += rectOverlap(r, { x: e.x - 9, y: e.y - 9, w: 18, h: 18 }) * 8;
          });
          leaves.forEach(function (lr) { cost += rectOverlap(r, lr) * 0.4; });
          S.headers.forEach(function (hr) { cost += rectOverlap(r, hr) * 2; });
          if (!best || cost < best.cost) best = { r: r, cost: cost };
        });
      });
    }
    if (!best) best = { r: { x: pts[0].x, y: pts[0].y - h, w: w, h: h } };
    taken.push(best.r);
    return best.r;
  }

  function drawLabel(g, r, text) {
    var lg = el('g', { 'class': 'plabel-g' }, g);
    el('rect', { 'class': 'plabel-bg', x: r.x, y: r.y, width: r.w, height: r.h, rx: 4 }, lg);
    el('text', { 'class': 'plabel', x: r.x + r.w / 2, y: r.y + r.h / 2 + 4, 'text-anchor': 'middle' }, lg, text);
    return lg;
  }

  /* ---------------------------------------------------------------- packets */
  function tokenShape(kind, g) {
    if (kind === 'xlat') return el('path', { 'class': 'token', d: 'M0,-8 L8,0 L0,8 L-8,0 Z' }, g);
    if (kind === 'data' || kind === 'fill') return el('rect', { 'class': 'token', x: -7, y: -7, width: 14, height: 14, rx: kind === 'fill' ? 0 : 2 }, g);
    if (kind === 'ctrl') return el('circle', { 'class': 'token', r: 5 }, g);
    return el('circle', { 'class': 'token', r: 7 }, g);
  }

  function polyD(pts) { return 'M' + pts.map(function (p) { return p.x.toFixed(1) + ',' + p.y.toFixed(1); }).join(' L'); }

  function partial(pts, t) {
    var lens = [], tot = 0;
    for (var i = 1; i < pts.length; i++) { var l = Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y); lens.push(l); tot += l; }
    var want = tot * t, out = [pts[0]];
    for (var j = 0; j < lens.length; j++) {
      if (want >= lens[j]) { out.push(pts[j + 1]); want -= lens[j]; continue; }
      var f = lens[j] ? want / lens[j] : 0;
      out.push({ x: pts[j].x + (pts[j + 1].x - pts[j].x) * f, y: pts[j].y + (pts[j + 1].y - pts[j].y) * f });
      break;
    }
    return out;
  }

  function drawPacket(p, idx, total, taken, prevSegs, animate) {
    var kind = KINDS.indexOf(p.kind) >= 0 ? p.kind : 'req';
    var label = p.label == null ? '' : String(p.label);
    var from = mapVisible(p.from), to = mapVisible(p.to);
    if (!from || !to) return;
    var g = el('g', { 'class': 'pkt pkt-' + kind }, S.layers.pkts);
    var delay = idx * 250, dur = 700, gen = S.animGen;

    if (from === to || isAncestor(from, to) || isAncestor(to, from)) {
      var id = isAncestor(from, to) ? to : from;
      var r = S.rects[id];
      var cx = r.x + r.w - 4, cy = r.y + 4;
      var loop = el('path', { 'class': 'loop', d: 'M' + (cx - 8) + ',' + cy + ' A8,8 0 1,1 ' + cx + ',' + (cy + 8),
        'marker-end': 'url(#z5d-mk-' + kind + ')' }, g);
      var lr = placeLabel(label, [{ x: r.x + 6, y: r.y + 12 }, { x: r.x + r.w - 20, y: r.y + 12 },
        { x: r.x + r.w - 20, y: r.y + r.h - 10 }, { x: r.x + 6, y: r.y + r.h - 10 }], taken, id);
      var lab = label ? drawLabel(g, lr, label) : null;
      if (!animate) { g.setAttribute('class', g.getAttribute('class') + ' done'); return; }
      var pulse = el('rect', { 'class': 'pulse', x: r.x, y: r.y, width: r.w, height: r.h, rx: 6, opacity: 0 }, g);
      loop.setAttribute('opacity', 0); if (lab) lab.setAttribute('opacity', 0);
      var t0 = null;
      var step = function (ts) {
        if (gen !== S.animGen) return;
        if (t0 === null) t0 = ts;
        var t = (ts - t0 - delay) / dur;
        if (t < 0) { requestAnimationFrame(step); return; }
        if (t >= 1) {
          if (pulse.parentNode) pulse.parentNode.removeChild(pulse);
          loop.removeAttribute('opacity'); if (lab) lab.removeAttribute('opacity');
          g.setAttribute('class', g.getAttribute('class') + ' done');
          return;
        }
        var grow = 3 + t * 10;
        pulse.setAttribute('x', r.x - grow); pulse.setAttribute('y', r.y - grow);
        pulse.setAttribute('width', r.w + 2 * grow); pulse.setAttribute('height', r.h + 2 * grow);
        pulse.setAttribute('opacity', (1 - t).toFixed(2));
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
      return;
    }

    var key = from < to ? from + '|' + to : to + '|' + from;
    S.pairSeen[key] = (S.pairSeen[key] || 0) + 1;
    var off = (S.pairSeen[key] - 1) * 8;
    var pts = route(from, to, off, prevSegs);
    if (!pts) return;
    for (var i = 1; i < pts.length; i++) prevSegs.push([pts[i - 1], pts[i]]);
    var path = el('path', { 'class': 'pkt-line', d: polyD(pts), 'marker-end': 'url(#z5d-mk-' + kind + ')' }, g);
    var lr2 = label ? placeLabel(label, pts, taken) : null;
    var lab2 = lr2 ? drawLabel(g, lr2, label) : null;
    el('title', null, g, kind + ': ' + label + ' (' + from + ' → ' + to + ')');
    if (!animate) { g.setAttribute('class', g.getAttribute('class') + ' done'); return; }

    path.setAttribute('d', polyD([pts[0], pts[0]]));
    path.setAttribute('opacity', 0);
    if (lab2) lab2.setAttribute('opacity', 0);
    var tok = el('g', { 'class': 'tok', opacity: 0 }, g);
    tokenShape(kind, tok);
    var tw = label ? textW(label, 11) + 10 : 0;
    if (label) {
      el('rect', { 'class': 'plabel-bg', x: 11, y: -20, width: tw, height: 16, rx: 4 }, tok);
      el('text', { 'class': 'plabel', x: 11 + tw / 2, y: -8, 'text-anchor': 'middle' }, tok, label);
    }
    var start = null;
    var frame = function (ts) {
      if (gen !== S.animGen) return;
      if (start === null) start = ts;
      var t = (ts - start - delay) / dur;
      if (t < 0) { requestAnimationFrame(frame); return; }
      if (t >= 1) {
        path.setAttribute('d', polyD(pts));
        path.removeAttribute('opacity');
        if (tok.parentNode) tok.parentNode.removeChild(tok);
        if (lab2) lab2.removeAttribute('opacity');
        g.setAttribute('class', g.getAttribute('class') + ' done');
        return;
      }
      var e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      var part = partial(pts, e);
      var head = part[part.length - 1];
      path.setAttribute('opacity', 1);
      path.setAttribute('d', polyD(part));
      tok.setAttribute('opacity', 1);
      tok.setAttribute('transform', 'translate(' + head.x.toFixed(1) + ' ' + head.y.toFixed(1) + ')');
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /* ---------------------------------------------------------------- render */
  function clearDynamic() {
    S.animGen++;
    var L = S.layers.pkts;
    if (L) while (L.firstChild) L.removeChild(L.firstChild);
    for (var id in S.els) {
      var g = S.els[id];
      g.classList.remove('focus', 'dim', 'focus-anc');
      g.removeAttribute('aria-current');
    }
    if (S.svg) {
      S.svg.classList.remove('has-focus');
      var slots = S.svg.querySelectorAll('.slot.busy');
      for (var i = 0; i < slots.length; i++) slots[i].classList.remove('busy');
    }
  }

  function knownId(id, what) {
    if (BY_ID[id]) return true;
    console.warn('Z5.diagram: unknown unit id in ' + what + ':', id);
    return false;
  }

  function render(step, opts) {
    opts = opts || {};
    if (!S.svg) { console.warn('Z5.diagram.render called before mount'); return; }
    if (typeof opts.deep === 'boolean' && opts.deep !== S.deep) { S.deep = opts.deep; build(); }
    S.lastStep = step || null;
    clearDynamic();
    if (!step) return;
    var animate = opts.animate !== false && !reducedMotion();

    var focus = {};
    (step.focus || []).forEach(function (id) {
      if (!knownId(id, 'focus')) return;
      var v = mapVisible(id);
      if (v) focus[v] = 1;
    });
    var fids = Object.keys(focus);
    if (fids.length) {
      S.svg.classList.add('has-focus');
      var keep = {};
      fids.forEach(function (id) {
        keep[id] = 1;
        ancestors(id).forEach(function (a) { keep[a] = 1; });
        UNITS.forEach(function (u) { if (isAncestor(id, u.id)) keep[u.id] = 1; });
      });
      for (var id in S.els) {
        if (focus[id]) { S.els[id].classList.add('focus'); S.els[id].setAttribute('aria-current', 'true'); }
        else if (keep[id]) S.els[id].classList.add('focus-anc');
        else S.els[id].classList.add('dim');
      }
    }

    var st = step.state;
    if (st && st.walker && st.walker.busy && S.els['mmu.walker']) {
      var s0 = S.els['mmu.walker'].querySelector('.slot-0');
      if (s0) s0.classList.add('busy');
    }

    var pk = (step.packets || []).filter(function (p) {
      return p && knownId(p.from, 'packet.from') && knownId(p.to, 'packet.to');
    });
    var taken = [], prevSegs = [];
    S.pairSeen = {};
    pk.forEach(function (p, i) { drawPacket(p, i, pk.length, taken, prevSegs, animate); });
  }

  /* ---------------------------------------------------------------- API */
  function mount(container, opts) {
    if (!container) { console.warn('Z5.diagram.mount: no container'); return; }
    opts = opts || {};
    if (S.svg && S.svg.parentNode) S.svg.parentNode.removeChild(S.svg);
    S.container = container;
    S.deep = !!opts.deep;
    S.svg = el('svg', { viewBox: '0 0 ' + VBW + ' ' + VBH, preserveAspectRatio: 'xMidYMid meet',
      width: '100%', role: 'group', 'aria-label': 'Block diagram of the Zen 5 memory hierarchy',
      style: 'display:block;width:100%;height:auto' });
    container.appendChild(S.svg);
    build();
  }

  function setDeep(on) {
    on = !!on;
    if (on === S.deep || !S.svg) { S.deep = on; return; }
    S.deep = on;
    build();
    if (S.lastStep) render(S.lastStep, { animate: false });
  }

  Z5.diagram = {
    mount: mount,
    render: render,
    setDeep: setDeep,
    onUnitClick: function (fn) { S.clickFn = typeof fn === 'function' ? fn : null; },
    UNITS: UNITS,
    mapVisible: mapVisible,
    isVisible: isVisible
  };
})();
