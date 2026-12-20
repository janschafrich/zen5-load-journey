/* Narrated simulator of one (or two) loads through the modeled Zen 5 hierarchy (Contract 2 → Z5.sim).
 * Generic state machine: every hit/miss below comes from an actual lookup in the modeled
 * structures, so a user-entered VA produces correct numbers and outcomes. */
window.Z5 = window.Z5 || {};

(function () {
  'use strict';
  var A = Z5.addr, B = BigInt;
  var H = A.hex;
  var M64 = (B(1) << B(64)) - B(1);
  var INSN = 'mov rax,[rbx]';

  var UNIT_IDS = [
    'core.int',
    'lsu', 'lsu.agu', 'lsu.ldq', 'lsu.stq', 'lsu.dtlb1', 'lsu.utag', 'lsu.l1tag', 'lsu.l1data', 'lsu.mab',
    'mmu', 'mmu.dtlb2', 'mmu.walker', 'mmu.pwc', 'mmu.pdc',
    'l2',
    'ccx', 'l3', 'l3.shadow', 'ccx.xi',
    'ifop',
    'iod', 'iod.ccm', 'iod.cs', 'iod.umc',
    'dimm', 'dram.subA', 'dram.subB', 'dram.bank', 'dram.rowbuf',
    'mem', 'mem.pml4', 'mem.pdpt', 'mem.pd', 'mem.pt', 'mem.data'
  ];

  var SCENARIOS = [
    { id: 'cold', label: 'Cold load (the full journey)' },
    { id: 'sameLine', label: 'Again: same cache line (VA + 8)' },
    { id: 'nextLine', label: 'Next line, same page (VA + 64)' },
    { id: 'nextPage', label: 'Next 4 KiB page, same 2 MiB region (VA + 4 KiB)' },
    { id: 'next2M', label: 'Other 2 MiB region, same 1 GiB (VA + 2 MiB)' }
  ];

  var CHAPTERS = [
    { id: 'tlbmiss', n: 1, title: 'TLB miss' },
    { id: 'walk', n: 2, title: 'Table walk: VA → PA' },
    { id: 'tlbhit', n: 3, title: 'dTLB hit' },
    { id: 'miss', n: 4, title: 'Cache miss' },
    { id: 'dram', n: 5, title: 'Load from DRAM' },
    { id: 'fill', n: 6, title: 'Fill & complete' }
  ];

  /* ---------------- formatting helpers ---------------- */
  function c(s) { return '<code>' + s + '</code>'; }
  function ix(n) { var h = n.toString(16).toUpperCase(); while (h.length < 3) h = '0' + h; return '0x' + h + ' (' + n + ')'; }
  function ixs(n) { var h = n.toString(16).toUpperCase(); while (h.length < 3) h = '0' + h; return '0x' + h; }
  function hx(b, d) { return H(b, d == null ? 12 : d); }
  function pfnH(p) { return H(p, 9); }
  function vpnH(v) { return H(v, 9); }
  function r2(x) { return Math.round(x * 100) / 100; }
  function cyc(n) { return r2(n / A.GEOM.CLOCK_GHZ); }
  function fmtNs(x) { return (Math.round(x * 10) / 10).toString(); }
  var LVNAME = { 4: 'PML4E', 3: 'PDPE', 2: 'PDE', 1: 'PTE' };
  var LVTABLE = { 4: 'PML4', 3: 'PDPT', 2: 'PD', 1: 'PT' };
  var LVMEM = { 4: 'mem.pml4', 3: 'mem.pdpt', 2: 'mem.pd', 1: 'mem.pt' };
  var LVFIELD = { 4: 'pml4', 3: 'pdpt', 2: 'pd', 1: 'pt' };
  var LVBITS = { 4: '47:39', 3: '38:30', 2: '29:21', 1: '20:12' };
  var LVNEXT = { 4: 'PDPT', 3: 'PD', 2: 'PT', 1: 'data page' };
  function rowOf(level) { return 4 - level; }

  function dmap(pa) {   // illustrative DRAM address mapping (a.addrmap)
    var sub = A.bits(pa, 6, 6) ? 'B' : 'A';
    return {
      sub: sub, unit: 'dram.sub' + sub,
      bg: A.bits(pa, 9, 7), bank: A.bits(pa, 11, 10),
      row: H(pa >> B(18), 5), col: A.bits(pa, 17, 12),
      label: 'BG' + A.bits(pa, 9, 7) + '/B' + A.bits(pa, 11, 10)
    };
  }
  function dataValue(pa) {
    var x = (((pa >> B(3)) + B(1)) * B('0x9E3779B97F4A7C15')) & M64;
    x = (x ^ (x >> B(29))) & M64;
    return H(x, 16);
  }

  /* ---------------- machine ---------------- */
  function Machine() {
    this.ldq = []; this.dtlb1 = []; this.dtlb2 = []; this.pdc = []; this.pwc = [];
    this.walker = { busy: false, level: null, of: A.GEOM.WALKERS };
    this.l1 = {}; this.l2 = {}; this.l2order = [];
    this.mab = []; this.dram = { lastCmd: null, row: null, bank: null };
    this.rax = null;
  }
  Machine.prototype.l1set = function (s) {
    if (!this.l1[s]) { var a = []; for (var i = 0; i < A.GEOM.L1D.ways; i++) a.push({ v: false, tag: null, st: 'I', utag: null, fresh: false }); this.l1[s] = a; }
    return this.l1[s];
  };
  Machine.prototype.l2set = function (s) {
    if (!this.l2[s]) { var a = []; for (var i = 0; i < A.GEOM.L2.ways; i++) a.push({ v: false, tag: null, st: 'I', what: null, line: null, origin: null, fresh: false }); this.l2[s] = a; }
    return this.l2[s];
  };
  Machine.prototype.l2find = function (line) {
    var f = A.paFields(line), ways = this.l2set(f.l2set);
    for (var i = 0; i < ways.length; i++) if (ways[i].v && ways[i].tag === f.l2tag) return { set: f.l2set, way: i, e: ways[i] };
    return null;
  };
  function victimWay(ways) {
    for (var i = 0; i < ways.length; i++) if (!ways[i].v) return i;
    return 0;
  }
  Machine.prototype.l2fill = function (line, what, origin) {
    var f = A.paFields(line), ways = this.l2set(f.l2set), w = victimWay(ways);
    ways[w] = { v: true, tag: f.l2tag, st: 'E', what: what, line: line, origin: origin, fresh: true };
    this.l2order.push(line);
    return { set: f.l2set, way: w };
  };
  Machine.prototype.l1find = function (pa) {
    var f = A.paFields(pa), ways = this.l1set(f.l1set);
    for (var i = 0; i < ways.length; i++) if (ways[i].v && ways[i].tag === f.l1tag) return { set: f.l1set, way: i, e: ways[i] };
    return null;
  };
  Machine.prototype.utagLookup = function (va) {
    var s = A.slice(va), ways = this.l1set(s.l1set), u = s.vpn;
    for (var i = 0; i < ways.length; i++) if (ways[i].v && ways[i].utag === u) return i;
    return -1;
  };
  Machine.prototype.clearFresh = function () {
    function cf(a) { for (var i = 0; i < a.length; i++) a[i].fresh = false; }
    cf(this.dtlb1); cf(this.dtlb2); cf(this.pdc); cf(this.pwc); cf(this.mab);
    var k; for (k in this.l1) cf(this.l1[k]); for (k in this.l2) cf(this.l2[k]);
  };
  Machine.prototype.tlbFind = function (list, vpn) {
    for (var i = 0; i < list.length; i++) if (list[i].vpn === vpn) return list[i];
    return null;
  };
  Machine.prototype.validLines = function () {
    var n1 = 0, n2 = 0, k, i;
    for (k in this.l1) for (i = 0; i < this.l1[k].length; i++) if (this.l1[k][i].v) n1++;
    for (k in this.l2) for (i = 0; i < this.l2[k].length; i++) if (this.l2[k][i].v) n2++;
    return { l1: n1, l2: n2 };
  };

  function snapshot(m, l1s, l2s) {
    var self = m;
    function tl(e) { return { vpn: vpnH(e.vpn), pfn: pfnH(e.pfn), size: '4K', fresh: !!e.fresh }; }
    var lines = self.l2order.map(function (ln) {
      var h = self.l2find(ln);
      return h ? { line: hx(ln), what: h.e.what, set: h.set, way: h.way, fresh: !!h.e.fresh } : null;
    }).filter(Boolean);
    return {
      ldq: self.ldq.map(function (e) { return { id: e.id, insn: e.insn, va: e.va, status: e.status }; }),
      dtlb1: self.dtlb1.map(tl),
      dtlb2: self.dtlb2.map(tl),
      pdc: self.pdc.map(function (e) { return { key: 'PML4[' + ixs(e.i4) + ']', val: '→ PDPT @' + hx(e.base), fresh: !!e.fresh }; }),
      pwc: self.pwc.map(function (e) { return { kind: e.kind, key: e.key, val: e.val, fresh: !!e.fresh }; }),
      walker: { busy: self.walker.busy, level: self.walker.level, of: self.walker.of },
      l1d: { set: l1s, ways: self.l1set(l1s).map(function (w) { return { v: w.v, tag: w.tag == null ? null : H(w.tag, 9), st: w.st, utag: w.utag == null ? null : 'h(' + vpnH(w.utag) + ')', fresh: !!w.fresh }; }) },
      l2: { set: l2s, ways: self.l2set(l2s).map(function (w) { return { v: w.v, tag: w.tag == null ? null : H(w.tag, 8), st: w.st, what: w.what, fresh: !!w.fresh }; }), lines: lines },
      l3: { lines: [], note: 'victim cache — stays empty' },
      mab: self.mab.map(function (e) { return { line: hx(e.line), fresh: !!e.fresh }; }),
      dram: { lastCmd: self.dram.lastCmd, row: self.dram.row, bank: self.dram.bank },
      rax: self.rax
    };
  }

  /* ---------------- step emitter ---------------- */
  function Emitter(m, prefix) {
    this.m = m; this.prefix = prefix; this.steps = []; this.ns = 0; this.l1s = 0; this.l2s = 0;
  }
  Emitter.prototype.emit = function (o) {
    var lat = o.latency || { ns: 0, label: '', approx: true };
    this.ns = r2(this.ns + lat.ns);
    var n = this.steps.length + 1;
    this.steps.push({
      id: this.prefix + '-' + (n < 10 ? '0' : '') + n,
      chapter: o.chapter, title: o.title, event: o.event || null,
      body: o.body, deep: o.deep || '',
      facts: o.facts || [], focus: o.focus || [], packets: o.packets || [],
      addr: o.addr || { show: 'va', fields: [] },
      walkRow: o.walkRow == null ? null : o.walkRow,
      latency: { ns: lat.ns, label: lat.label || '', approx: lat.approx !== false },
      cum: { ns: this.ns, cycles: Math.round(this.ns * A.GEOM.CLOCK_GHZ) },
      state: snapshot(this.m, this.l1s, o.l2set != null ? o.l2set : this.l2s)
    });
    this.m.clearFresh();
  };
  function pk(from, to, kind, label) { return { from: from, to: to, kind: kind, label: label }; }

  /* ---------------- one load ---------------- */
  // ctx: { mode:'cold'|'whatif', id, scen, first:{va,s,w,pf} | null, delta:string }
  function runLoad(m, E, va, ctx) {
    var cold = ctx.mode === 'cold';
    var s = A.slice(va), w = A.walk(va), pa = w.pa, pf = A.paFields(pa), L = w.levels;
    var dline = pf.line;
    E.l1s = s.l1set; E.l2s = pf.l2set;
    var stats = { dramTrips: 0, walkReads: 0, l2Hits: 0, tlb: 'hit', l1: 'hit' };
    var ldq = { id: ctx.id, insn: INSN, va: hx(va, 16), status: 'dispatched' };
    m.ldq.push(ldq);
    var vaFieldsList = '<ul>' +
      '<li>PML4 index VA[47:39] = ' + c(ix(s.pml4)) + '</li>' +
      '<li>PDPT index VA[38:30] = ' + c(ix(s.pdpt)) + '</li>' +
      '<li>PD index VA[29:21] = ' + c(ix(s.pd)) + '</li>' +
      '<li>PT index VA[20:12] = ' + c(ix(s.pt)) + '</li>' +
      '<li>page offset VA[11:0] = ' + c(H(s.off, 3)) + ', split into L1D set VA[11:6] = ' + c(s.l1set) + ' and byte-in-line VA[5:0] = ' + c(s.l1byte) + '</li></ul>';

    var t1 = m.tlbFind(m.dtlb1, s.vpn);
    var utagWay = m.utagLookup(va);
    var utagTxt = utagWay >= 0
      ? '<p><b>µtag:</b> the linear-address µtag of set ' + s.l1set + ' matches in way ' + utagWay + ' (modeled hash of VA[47:12]; AMD does not document the hash function), so only that one way is read — a predicted <b>hit</b>.</p>'
      : '<p><b>µtag:</b> Zen 5 tags every L1D line with a hash of the linear address that first brought it in (a <i>µtag</i>, modeled here as a hash of VA[47:12]; AMD does not document the hash). It predicts which of the 12 ways to read before the PA is known, so a load reads one way instead of 12. In set ' + s.l1set + ' no µtag matches → predicted <b>miss</b>.</p>';
    var stlfTxt = '<p><b>Store-to-load forwarding:</b> eligibility against older stores in the STQ is checked with VA[11:0] = ' + c(H(s.off, 3)) + ' — available before translation. There are no older stores, so nothing to forward.</p>';

    /* ---- front end ---- */
    if (cold) {
      E.emit({
        chapter: 'tlbmiss', title: 'Dispatch: the load gets an LDQ entry',
        body: '<p>The instruction is ' + c('mov rax, qword ptr [rbx]') + ': read 8 bytes from the address held in ' + c('rbx') + ' and write them into ' + c('rax') + '. Here ' + c('rbx = ' + hx(va, 16)) + '.</p>' +
          '<p>After decode the load µop is <b>dispatched</b> and receives an entry in the <b>load queue (LDQ)</b>. The LDQ tracks up to 64 uncompleted loads; the entry stays allocated until the data has been delivered to the integer register file.</p>' +
          '<p>Starting state (modeled): paging is on and the page tables are in DRAM, but every TLB, walk cache and data cache entry is <b>invalid</b>. Nothing else is running.</p>',
        deep: '<p>Zen 5 also has a 104-entry store queue (STQ). Every load is checked against older, not-yet-committed stores in the STQ for store-to-load forwarding (STLF). In this walkthrough there are none.</p>' +
          '<p>A literal post-RESET CPU would be in 16-bit real mode with paging off and caches disabled, so there would be no table walk at all. The model instead assumes the OS has already enabled long mode with 4-level paging and then all caches/TLBs were invalidated.</p>',
        facts: ['lsu.ldq', 'lsu.stq', 'a.state', 'apm.reset', 'apm.resetcache', 'a.single'],
        focus: ['core.int', 'lsu.ldq'],
        packets: [pk('core.int', 'lsu.ldq', 'ctrl', 'load µop → LDQ #' + ctx.id)],
        addr: { show: 'va', fields: [] }
      });
      E.emit({
        chapter: 'tlbmiss', title: 'AGU: compute and check the virtual address',
        body: '<p>The address-generation unit (AGU) computes the effective address. ' + c('[rbx]') + ' is the simplest addressing mode (base only, no index, no displacement), so <b>VA = rbx = ' + c(hx(va, 16)) + '</b>.</p>' +
          '<p><b>Canonical check:</b> with 48-bit virtual addresses, bits 63:47 must all equal bit 47. Here bits 63:48 = ' + c(H(s.sign, 4)) + ' and bit 47 = 0 → canonical, user half. A non-canonical address would raise #GP before any lookup.</p>' +
          '<p>From now on the VA is viewed as bit fields:</p>' + vaFieldsList,
        deep: '<p>The LS unit has four largely independent pipelines (up to 4 memory operations per cycle). Simple addressing modes such as ' + c('[base]') + ' can achieve the 4-cycle integer load-to-use latency; the L1D latency is quoted as 4 or 5 cycles depending on the case.</p>',
        facts: ['lsu.agu', 'lsu.pipes', 'l1d.lat', 'apm.canon', 'apm.split', 'pa.48'],
        focus: ['lsu.agu'],
        packets: [pk('core.int', 'lsu.agu', 'ctrl', 'rbx = ' + hx(va))],
        addr: { show: 'va', fields: ['sign', 'pml4', 'pdpt', 'pd', 'pt', 'off'] }
      });
      E.emit({
        chapter: 'tlbmiss', title: 'Parallel lookup: L1 DTLB and L1D set (VIPT)',
        body: '<p>Two lookups start in the same cycle:</p><ul>' +
          '<li>The <b>L1 DTLB</b> (96 entries, fully associative) is searched for the virtual page number VA[47:12] = ' + c(vpnH(s.vpn)) + '.</li>' +
          '<li>The <b>L1D</b> selects set VA[11:6] = ' + c(s.l1set) + ' — <i>before</i> the physical address is known.</li></ul>' +
          '<p><b>Why may the cache be indexed with virtual bits?</b> One L1D way is 48 KiB / 12 = <b>4 KiB = one page</b>. Index (11:6) and line offset (5:0) together are bits 11:0 — exactly the page offset, which translation never changes, so VA[11:6] = PA[11:6]. This is a <b>VIPT</b> cache: <i>virtually indexed, physically tagged</i>. The tag compare still needs the PA.</p>' +
          '<p>Result: ' + (t1 ? 'L1 DTLB hit.' : 'the L1 DTLB holds no valid entry → <b>L1 DTLB miss</b>. Without a physical address the tag compare cannot happen.') + '</p>',
        deep: utagTxt + stlfTxt,
        facts: ['tlb.l1d', 'l1d.index', 'd.l1vipt', 'l1d.utag', 'lsu.stlf'],
        focus: ['lsu.dtlb1', 'lsu.l1tag', 'lsu.utag', 'lsu.stq'],
        packets: [pk('lsu.agu', 'lsu.dtlb1', 'xlat', 'VPN ' + vpnH(s.vpn)), pk('lsu.agu', 'lsu.l1tag', 'req', 'set ' + s.l1set), pk('lsu.agu', 'lsu.utag', 'ctrl', 'µtag?')],
        addr: { show: 'va', fields: ['pml4', 'pdpt', 'pd', 'pt', 'l1set', 'l1byte'] }
      });
    } else {
      var f0 = ctx.first, changed = [];
      ['pml4', 'pdpt', 'pd', 'pt', 'l1set', 'l1byte'].forEach(function (k) { if (f0.s[k] !== s[k]) changed.push(k); });
      var nm = { pml4: 'PML4 index', pdpt: 'PDPT index', pd: 'PD index', pt: 'PT index', l1set: 'L1D set', l1byte: 'byte-in-line' };
      var vl = m.validLines();
      E.emit({
        chapter: t1 ? 'tlbhit' : 'tlbmiss', title: 'Second load: dispatch, AGU, parallel lookup',
        body: '<p>The same instruction runs again, now with ' + c('rbx = ' + hx(va, 16)) + ' (first VA ' + ctx.delta + '). The first load has completed; the machine starts in exactly the state it left behind: ' +
          m.dtlb1.length + ' translation(s) in the DTLBs, ' + m.pwc.length + ' PWC + ' + m.pdc.length + ' PDC entries, ' + vl.l2 + ' line(s) in L2, ' + vl.l1 + ' line(s) in L1D, L3 still empty.</p>' +
          '<p>Fields that differ from the first load: ' + (changed.length ? changed.map(function (k) { return nm[k] + ' ' + c(f0.s[k] + ' → ' + s[k]); }).join(', ') : 'none') + '.</p>' +
          '<p>As before, the L1 DTLB lookup for VPN ' + c(vpnH(s.vpn)) + ' and the read of L1D set ' + c(s.l1set) + ' start in parallel (VIPT).</p>',
        deep: utagTxt + stlfTxt,
        facts: ['lsu.ldq', 'lsu.agu', 'tlb.l1d', 'l1d.index', 'd.l1vipt', 'l1d.utag', 'lsu.stlf'],
        focus: ['lsu.agu', 'lsu.dtlb1', 'lsu.l1tag', 'lsu.utag'],
        packets: [pk('core.int', 'lsu.ldq', 'ctrl', 'load µop → LDQ #' + ctx.id), pk('lsu.agu', 'lsu.dtlb1', 'xlat', 'VPN ' + vpnH(s.vpn)), pk('lsu.agu', 'lsu.l1tag', 'req', 'set ' + s.l1set)],
        addr: { show: 'va', fields: changed }
      });
    }

    /* ---- translation ---- */
    if (t1) {
      var sameAsFirst = ctx.first && ctx.first.s.vpn === s.vpn;
      E.emit({
        chapter: 'tlbhit', title: 'dTLB hit: VA → PA in one lookup', event: 'dTLB hit',
        body: '<p>The L1 DTLB <b>hits</b>: VPN ' + c(vpnH(s.vpn)) + ' → PFN ' + c(pfnH(w.pfn)) + '.' + (sameAsFirst ? ' This is the translation the first load\'s table walk installed — both addresses are in the same 4 KiB page, so their VPN (VA[47:12]) is identical.' : '') + '</p>' +
          '<p>Physical address = (PFN ≪ 12) | VA[11:0] = ' + c(hx(w.pfn << B(12))) + ' | ' + c(H(s.off, 3)) + ' = <b>' + c(hx(pa)) + '</b>.</p>' +
          '<p>No table walk, no memory access: the translation cost is hidden inside the normal L1 pipeline.</p>',
        deep: '<p>The L1 DTLB covers 96 × 4 KiB = 384 KiB of address space with 4 KiB pages; the L2 DTLB covers 16 MiB. Loads that stay inside that reach almost never pay for translation.</p>',
        facts: ['tlb.l1d', 'apm.pagebase', 'd.reach'],
        focus: ['lsu.dtlb1'],
        packets: [pk('lsu.dtlb1', 'lsu.l1tag', 'xlat', 'PFN ' + pfnH(w.pfn))],
        addr: { show: 'both', fields: ['pfn', 'off'] }
      });
    } else {
      stats.tlb = 'miss';
      var t2 = m.tlbFind(m.dtlb2, s.vpn);
      ldq.status = 'waiting-tlb';
      if (t2) {
        // generic path (not reached by the built-in scenarios): L2 DTLB hit refills L1 DTLB
        m.dtlb1.push({ vpn: s.vpn, pfn: w.pfn, fresh: true });
        E.emit({
          chapter: 'tlbhit', title: 'L1 DTLB miss, L2 DTLB hit', event: 'dTLB hit',
          body: '<p>The L1 DTLB misses but the 4096-entry L2 DTLB holds VPN ' + c(vpnH(s.vpn)) + ' → PFN ' + c(pfnH(w.pfn)) + '. The translation is copied into the L1 DTLB (modeled) for ≈ 7 extra cycles.</p><p>PA = ' + c(hx(pa)) + '.</p>',
          facts: ['tlb.l2d', 'tlb.l2lat', 'a.tlbfill', 'apm.pagebase'],
          focus: ['mmu.dtlb2', 'lsu.dtlb1'],
          packets: [pk('mmu.dtlb2', 'lsu.dtlb1', 'xlat', 'PFN ' + pfnH(w.pfn))],
          latency: { ns: cyc(7), label: 'L2 DTLB hit (≈7 cyc, Zen 4 measured)' },
          addr: { show: 'both', fields: ['pfn', 'off'] }
        });
      } else {
        E.emit({
          chapter: 'tlbmiss', title: cold ? 'TLB miss: L1 and L2 DTLB both miss' : 'TLB miss: new page, not in either DTLB', event: 'TLB miss',
          body: (cold ? '' : '<p>VPN ' + c(vpnH(s.vpn)) + ' differs from the first load\'s VPN ' + c(vpnH(ctx.first.s.vpn)) + ' — this is a different 4 KiB page, and the TLBs only know the first one.</p>') +
            '<p>The L1 DTLB miss is passed to the <b>L2 DTLB</b> (4096 entries, 16-way set associative, 4 KiB/16 KiB/2 MiB pages). It ' + (m.dtlb2.length ? 'does not hold this VPN' : 'is empty too') + ' → <b>L2 DTLB miss</b>. Only now is a hardware <b>page-table walk</b> requested.</p>' +
            '<p>The L2 DTLB lookup costs roughly 7 extra cycles ≈ ' + fmtNs(cyc(7)) + ' ns (a Zen 4 measurement; AMD does not publish the Zen 5 value).</p>' +
            '<p>The load does not block the pipeline: it waits in its LDQ entry and will be <b>replayed</b> once the translation exists (modeled — AMD does not document the exact mechanism).</p>',
          deep: '<p>The PMU event ' + c('ls_l1_d_tlb_miss.all_l2_miss') + ' counts exactly this case: “L1 DTLB misses with L2 DTLB misses (page-table walks are requested)”. A separate 1024-entry, 4-way L2 DTLB holds 1 GiB pages; it misses as well.</p>' +
            '<p>TLB reach with 4 KiB pages: L1 96 × 4 KiB = 384 KiB, L2 4096 × 4 KiB = 16 MiB.</p>',
          facts: ['tlb.l2d', 'tw.perf', 'tlb.l2lat', 'a.replay', 'd.reach'],
          focus: ['lsu.dtlb1', 'mmu.dtlb2', 'lsu.ldq'],
          packets: [pk('lsu.dtlb1', 'mmu.dtlb2', 'xlat', 'miss: VPN ' + vpnH(s.vpn)), pk('mmu.dtlb2', 'mmu.walker', 'ctrl', 'miss → walk')],
          latency: { ns: cyc(7), label: 'L2 DTLB lookup (≈7 cyc, Zen 4 measured)' },
          addr: { show: 'va', fields: ['pml4', 'pdpt', 'pd', 'pt'] }
        });
        walk(m, E, va, s, w, ctx, stats);
        // replay
        ldq.status = 'waiting-miss';
        E.emit({
          chapter: 'tlbhit', title: 'Replay: dTLB hit, physical address formed', event: 'dTLB hit',
          body: '<p>The waiting load is re-issued from the LDQ (modeled replay). This time the L1 DTLB <b>hits</b>: VPN ' + c(vpnH(s.vpn)) + ' → PFN ' + c(pfnH(w.pfn)) + '.</p>' +
            '<p>Physical address = (PFN ≪ 12) | VA[11:0] = ' + c(hx(w.pfn << B(12))) + ' | ' + c(H(s.off, 3)) + ' = <b>' + c(hx(pa)) + '</b>.</p>' +
            '<p>The low 12 bits pass through translation unchanged — that is exactly why the L1D could pick set ' + s.l1set + ' before the TLB answered.</p>',
          deep: '<p>Cost of the replay itself is modeled as ≈ 1 cycle; the expensive part was the walk. Real Zen 5 replay/wake-up timing is not documented.</p>',
          facts: ['apm.pagebase', 'a.replay', 'tlb.l1d'],
          focus: ['lsu.ldq', 'lsu.dtlb1'],
          packets: [pk('lsu.ldq', 'lsu.dtlb1', 'ctrl', 'replay'), pk('lsu.dtlb1', 'lsu.l1tag', 'xlat', 'PA ' + hx(pa))],
          latency: { ns: cyc(1), label: 'replay ≈1 cyc (modeled)' },
          addr: { show: 'both', fields: ['pfn', 'off'] }
        });
      }
    }

    /* ---- L1D ---- */
    var l1hit = m.l1find(pa);
    var l1ways = m.l1set(pf.l1set);
    var setDesc = function () {
      var v = [];
      l1ways.forEach(function (x, i) { if (x.v) v.push('way ' + i + ' tag ' + c(H(x.tag, 9))); });
      return v.length ? 'Valid ways in set ' + pf.l1set + ': ' + v.join(', ') + '; the other ' + (12 - v.length) + ' are invalid' : 'All 12 ways of set ' + pf.l1set + ' are invalid';
    };
    var lineFill = null;
    if (l1hit) {
      E.emit({
        chapter: 'fill', title: 'L1D hit: data to RAX in 4 cycles', event: 'L1 hit',
        body: '<p>Tag compare: PA[47:12] = ' + c(H(pf.l1tag, 9)) + ' matches the tag in way ' + l1hit.way + ' of set ' + pf.l1set + ' → <b>L1D hit</b>.</p>' +
          '<p>Byte offset VA[5:0] = ' + s.l1byte + ' selects bytes ' + s.l1byte + '–' + (s.l1byte + 7) + ' of the 64 B line → ' + c('rax = ' + dataValue(pa)) + ' (illustrative value). The LDQ entry is freed.</p>' +
          '<p>Load-to-use latency: <b>4 cycles ≈ ' + fmtNs(cyc(4)) + ' ns</b>, versus several hundred nanoseconds for the cold load. Spatial locality pays off: the first load\'s DRAM trip brought the whole 64 B line in.</p>',
        deep: '<p>The µtag predicted way ' + (utagWay >= 0 ? utagWay : '?') + ', so only one of the 12 data ways was read; the physical tag check confirmed the prediction. AMD lists 4 cycles for an L1 hit with a simple addressing mode.</p>',
        facts: ['lat.table', 'l1d.utag', 'd.l1tag', 'lsu.agu', 'lsu.ldq'],
        focus: ['lsu.l1tag', 'lsu.l1data', 'core.int'],
        packets: [pk('lsu.l1data', 'core.int', 'data', '8 B → RAX')],
        latency: { ns: cyc(4), label: 'L1 hit, 4 cyc load-to-use' },
        addr: { show: 'pa', fields: ['l1tag', 'l1set', 'l1byte'] }
      });
      m.rax = dataValue(pa);
      ldq.status = 'complete';
      m.ldq.splice(m.ldq.indexOf(ldq), 1);
      return finish(stats);
    }

    stats.l1 = 'miss';
    ldq.status = 'waiting-miss';
    E.emit({
      chapter: 'miss', title: 'L1D tag compare: miss', event: 'Cache miss',
      body: '<p>With the PA known, the L1D compares the physical tag <b>PA[47:12] = ' + c(H(pf.l1tag, 9)) + '</b> (36 bits — exactly the PFN, because set index and line offset use all 12 page-offset bits) against the 12 ways of set ' + c(pf.l1set) + '.</p>' +
        '<p>' + setDesc() + ' → no match: <b>' + (cold ? 'compulsory (cold) miss' : 'L1D miss') + '</b>.' + (cold ? ' RESET-style invalidation left every line Invalid.' : (pf.l1set === ctx.first.pf.l1set ? ' Same set as the first load, but a different physical page → different tag.' : ' The first load\'s line lives in set ' + ctx.first.pf.l1set + ', not here.')) + '</p>' +
        (cold ? '<p>Geometry: 48 KiB / (64 B × 12 ways) = 64 sets → 6 index bits VA[11:6], plus 6 offset bits VA[5:0] for the 64 B line.</p>' : ''),
      deep: '<p>The µtag had already predicted ' + (utagWay >= 0 ? 'a hit — a mispredict' : 'a miss') + '; either way the fill request to L2 is started and the µtag is updated when L2 answers.</p>',
      facts: cold ? ['d.l1tag', 'd.l1sets', 'l1d.geom', 'apm.resetcache'] : ['d.l1tag', 'd.l1sets', 'l1d.geom'],
      focus: ['lsu.l1tag', 'lsu.l1data'],
      packets: [pk('lsu.dtlb1', 'lsu.l1tag', 'xlat', 'tag ' + H(pf.l1tag, 9))],
      addr: { show: 'pa', fields: ['l1tag', 'l1set'] }
    });

    var mabE = { line: dline, fresh: true };
    m.mab.push(mabE);
    var l2hit = m.l2find(dline);
    var l2setDesc = function () {
      var ways = m.l2set(pf.l2set), v = [];
      ways.forEach(function (x, i) { if (x.v) v.push('way ' + i + ' = ' + x.what + ' (tag ' + c(H(x.tag, 8)) + ')'); });
      return v.length ? v.join('; ') : 'all 16 ways invalid';
    };
    if (cold) {
      E.emit({
        chapter: 'miss', title: 'Allocate a MAB, request the line from L2',
        body: '<p>A <b>Miss Address Buffer (MAB)</b> entry is allocated — AMD\'s name for the miss / fill buffer. It records the line address PA[47:6] → line ' + c(hx(dline)) + ' and that LDQ entry #' + ctx.id + ' is waiting for it. Up to 124 misses can be in flight, so independent loads could keep going.</p>' +
          '<p>The request is for the <b>whole 64 B line</b>, not just 8 bytes: a cache-line fill always brings the complete line.</p>',
        deep: '<p>Because the µtag lookup already signalled a miss, the fill request to L2 is initiated, and the µtag will be updated when L2 responds (SOG §2.6.2.3). PMU events ' + c('ls_mab_alloc') + ' / ' + c('ls_alloc_mab_count') + ' count these allocations.</p>',
        facts: ['lsu.mab', 'lsu.misses', 'l1d.utagfill', 'line.64', 'apm.fill'],
        focus: ['lsu.mab', 'l2'],
        packets: [pk('lsu.mab', 'l2', 'req', 'read line ' + hx(dline))],
        addr: { show: 'pa', fields: ['l1tag', 'l1set'] }
      });
      E.emit({
        chapter: 'miss', title: 'L2 lookup: ' + (l2hit ? 'hit' : 'miss'), event: l2hit ? 'L2 hit' : null,
        body: '<p>The private 1 MiB, 16-way L2 is <b>physically indexed</b>: 1 MiB / (64 B × 16) = 1024 sets → index <b>PA[15:6] = ' + c(pf.l2set) + '</b>, tag PA[47:16] = ' + c(H(pf.l2tag, 8)) + '.</p>' +
          '<p>The index uses PA bits 15:12, which lie above the page offset — so unlike the L1D, the L2 can only be looked up after translation.</p>' +
          '<p>Set ' + pf.l2set + ': ' + l2setDesc() + ' → <b>' + (l2hit ? 'L2 hit' : 'L2 miss') + '</b>. ' + (m.l2order.length && !l2hit ? 'The L2 does already hold ' + m.l2order.length + ' line(s) — the page-table lines read by the walk — but not this one.' : '') + '</p>',
        facts: ['l2.geom', 'd.l2sets'],
        focus: ['l2'],
        latency: l2hit ? { ns: cyc(14), label: 'L2 hit ≈14 cyc' } : { ns: 0, label: 'included in the ≈70 ns DRAM round trip' },
        packets: [pk('lsu.mab', 'l2', 'req', 'set ' + pf.l2set + ' tag ' + H(pf.l2tag, 8))],
        addr: { show: 'pa', fields: ['l2set', 'l2tag'] }
      });
    }
    if (l2hit) {
      stats.l2Hits++;
      if (!cold) E.emit({
        chapter: 'miss', title: 'L2 hit', event: 'L2 hit',
        body: '<p>A MAB entry is allocated and the line ' + c(hx(dline)) + ' is requested from the L2: set PA[15:6] = ' + pf.l2set + ', tag PA[47:16] = ' + c(H(pf.l2tag, 8)) + ' → <b>L2 hit</b> (≈ 14 cycles).</p>',
        facts: ['lsu.mab', 'l2.geom', 'd.l2sets', 'lat.table'],
        focus: ['lsu.mab', 'l2'],
        packets: [pk('lsu.mab', 'l2', 'req', 'read line ' + hx(dline))],
        latency: { ns: cyc(14), label: 'L2 hit ≈14 cyc' },
        addr: { show: 'pa', fields: ['l2set', 'l2tag'] }
      });
    } else {
      stats.dramTrips++;
      if (cold) {
        E.emit({
          chapter: 'miss', title: 'L3 lookup: miss (victim cache is empty)',
          body: '<p>The request goes to the <b>L3</b>: 32 MiB, 16-way, shared by the 8 cores of this core complex (CCX) → 32 MiB / (64 B × 16) = 32768 sets.</p>' +
            '<p>The L3 is <b>empty</b>. Zen 5\'s L3 is a <b>victim cache</b>: it is filled only with lines evicted from the L2s, and nothing has been evicted yet — not even the page-table lines the walk just fetched went into L3. → <b>L3 miss</b>.</p>' +
            '<p>No other core\'s L2 has the line either, so the request has to leave the CCX for DRAM.</p>',
          deep: '<p>The L3 keeps <b>shadow tags</b> — copies of the tags of every L2 in the complex. After an L2 + L3 miss they are consulted; if another core\'s L2 had the line, a cache-to-cache transfer inside the CCX would start. Here the shadow tags show only this core\'s own page-table lines.</p>' +
            '<p>The 32768 sets are spread over L3 slices by an undocumented address hash. The L3 can track 320 in-flight misses.</p>',
          facts: ['l3.geom', 'l3.shadow', 'l3.victim', 'd.l3sets', 'l3.hc'],
          focus: ['l3', 'l3.shadow'],
          packets: [pk('l2', 'l3', 'req', 'miss → L3 ' + hx(dline))],
          addr: { show: 'pa', fields: ['l2set', 'l2tag'] }
        });
        dramDetailed(m, E, pa, dline, s, ctx);
      } else {
        E.emit({
          chapter: 'miss', title: 'MAB, L2 miss, L3 miss',
          body: '<p>A MAB entry is allocated for line ' + c(hx(dline)) + ' and the request goes to the L2: set PA[15:6] = ' + c(pf.l2set) + ', tag ' + c(H(pf.l2tag, 8)) + '. Set contents: ' + l2setDesc() + ' → <b>L2 miss</b>.</p>' +
            '<p>The L3 is still empty — it is a victim cache and no line has been evicted from an L2 yet → <b>L3 miss</b>. The line must come from DRAM.</p>' +
            (ctx.scen === 'nextLine' ? '<p>Modeled without prefetching. A real Zen 5 would very likely have the next line already on its way: the L1/L2 stream prefetchers detect exactly this pattern.</p>' : ''),
          deep: '<p>The L3 shadow tags confirm that no other L2 in the complex holds the line, so no cache-to-cache transfer is possible.</p>',
          facts: ctx.scen === 'nextLine' ? ['lsu.mab', 'd.l2sets', 'l3.victim', 'l3.shadow', 'a.nopf', 'pf.l1'] : ['lsu.mab', 'd.l2sets', 'l3.victim', 'l3.shadow'],
          focus: ['lsu.mab', 'l2', 'l3'],
          packets: [pk('lsu.mab', 'l2', 'req', 'line ' + hx(dline)), pk('l2', 'l3', 'req', 'L2 miss')],
          addr: { show: 'pa', fields: ['l2set', 'l2tag'] }
        });
        var dm = dmap(dline);
        m.dram = { lastCmd: 'BL16', row: dm.row, bank: dm.label };
        E.emit({
          chapter: 'dram', title: 'DRAM round trip', event: 'DRAM access',
          body: '<p>Same path as in the cold load: XI → Infinity Fabric → I/O die → memory controller (UMC) → DDR5 ACTIVATE + READ → 16-beat burst of 64 B → back to the L2.</p>' +
            '<p>Illustrative DRAM location (AMD does not document the mapping): sub-channel ' + dm.sub + ', ' + dm.label + ', row ' + c(dm.row) + '. The bank is modeled as precharged (row closed), so ACT + RD are needed again.</p>' +
            '<p>Cost ≈ <b>70 ns ≈ 350 cycles</b> — one full DRAM round trip, the dominant cost of this load.</p>',
          deep: '<p>Real controllers often leave rows open; if this line shared an open row with the previous access, ACT could be skipped (a row-buffer hit, saving ≈ tRCD ≈ 12.9 ns). The model ignores this.</p>',
          facts: ['dram.lat', 'd.cycles', 'a.addrmap', 'a.rowclosed', 'ddr5.act', 'd.ddr5t'],
          focus: ['ccx.xi', 'ifop', 'iod.umc', dm.unit, 'mem.data'],
          packets: [pk('l3', 'iod.umc', 'req', 'RD ' + hx(dline)), pk('iod.umc', dm.unit, 'ctrl', 'ACT + RD'), pk(dm.unit, 'l2', 'data', '64 B line')],
          latency: { ns: A.GEOM.DRAM_NS, label: 'DRAM round trip (measured ≈70 ns)' },
          addr: { show: 'pa', fields: ['l2set'] }
        });
      }
    }

    /* ---- fills ---- */
    var l2w = null;
    if (!l2hit) {
      l2w = m.l2fill(dline, 'data', ctx.id);
    }
    var l1w = victimWay(l1ways);
    if (!l2hit && cold) {
      E.emit({
        chapter: 'fill', title: 'Fill the L2 — and not the L3', event: 'Fill',
        body: '<p>The line is written into the <b>L2</b>: set ' + c(l2w.set) + ', way ' + l2w.way + ' (lowest invalid way, modeled), tag ' + c(H(pf.l2tag, 8)) + ', state <b>E</b> (Exclusive — the only cached copy, identical to memory; modeled state choice). Write-back memory allocates a line on a read miss.</p>' +
          '<p>The <b>L3 is not filled</b>. Zen 5\'s L3 is a victim cache: a line enters the L3 only later, when it is evicted from this L2. The common picture “every level keeps a copy on the way in” is wrong here.</p>' +
          '<p>The L2 is <b>inclusive</b> of the L1: because the line is about to go into L1D, it must stay in L2 as well.</p>',
        deep: '<p>The L3\'s shadow tags (duplicated L2 tags) now record that this core\'s L2 holds line ' + c(hx(dline)) + ', so a later request from another core can be served cache-to-cache instead of from DRAM. AMD does not document the L2 replacement policy; with an empty set every way is free anyway.</p>',
        facts: ['l3.victim', 'l3.hc', 'l2.geom', 'apm.wb', 'apm.estate', 'a.estate', 'a.repl'],
        focus: ['l2', 'l3'],
        packets: [pk('ccx.xi', 'l2', 'fill', 'line ' + hx(dline) + ' → L2 (E)')],
        addr: { show: 'pa', fields: ['l2set', 'l2tag'] }
      });
    }
    l1ways[l1w] = { v: true, tag: pf.l1tag, st: 'E', utag: s.vpn, fresh: true };
    lineFill = { way: l1w };
    m.mab.splice(m.mab.indexOf(mabE), 1);
    if (cold) {
      E.emit({
        chapter: 'fill', title: 'Fill the L1D', event: 'Fill',
        body: '<p>The L2 sends the whole 64 B line to the L1D over its 64-byte-per-clock path — a single transfer. It goes into set ' + c(pf.l1set) + ', way ' + l1w + ' (lowest invalid way; Zen 5\'s replacement policy is not documented), with tag PA[47:12] = ' + c(H(pf.l1tag, 9)) + ', marked valid.</p>' +
          '<p>The MAB entry is freed. Note what is <i>not</i> in the L1D: the four page-table lines — walker reads were modeled as going to the L2 only (where walker reads enter the hierarchy is not documented).</p>',
        deep: '<p>The <b>µtag</b> of way ' + l1w + ' is updated with the linear-address hash of ' + c(hx(s.lineVA)) + ' when L2 responds, so the next load from this line will predict the right way. The L1D has a 64 B fill path and a separate 64 B victim path (for evicting dirty lines).</p>',
        facts: ['l2.bw', 'l1d.hc', 'l1d.utagfill', 'a.repl', 'a.walkpath', 'a.cwf'],
        focus: ['lsu.l1data', 'lsu.l1tag', 'lsu.utag', 'lsu.mab'],
        packets: [pk('l2', 'lsu.l1data', 'fill', '64 B → set ' + pf.l1set + ' way ' + l1w)],
        addr: { show: 'pa', fields: ['l1tag', 'l1set'] }
      });
    } else {
      E.emit({
        chapter: 'fill', title: l2hit ? 'Fill the L1D from L2' : 'Fill L2 (not L3), then L1D', event: 'Fill',
        body: (l2hit ? '' : '<p>The line is written into the L2 (set ' + l2w.set + ', way ' + l2w.way + ', state E — modeled), and again <b>not</b> into the victim L3.</p>') +
          '<p>The L2 forwards the 64 B line to L1D set ' + c(pf.l1set) + ', way ' + l1w + ' (lowest invalid way, modeled), tag ' + c(H(pf.l1tag, 9)) + '. The MAB entry is freed.' + '</p>',
        deep: '<p>The µtag of the new way is updated with this load\'s linear-address hash when L2 responds.</p>',
        facts: l2hit ? ['l2.bw', 'l1d.utagfill', 'a.repl'] : ['l3.victim', 'a.estate', 'l2.bw', 'l1d.utagfill', 'a.repl'],
        focus: l2hit ? ['l2', 'lsu.l1data'] : ['l2', 'l3', 'lsu.l1data'],
        packets: [pk('l2', 'lsu.l1data', 'fill', '64 B → set ' + pf.l1set + ' way ' + l1w)],
        addr: { show: 'pa', fields: ['l1tag', 'l1set'] }
      });
    }

    /* ---- complete ---- */
    m.rax = dataValue(pa);
    ldq.status = 'complete';
    var tot = E.ns, totC = Math.round(tot * A.GEOM.CLOCK_GHZ);
    var split = s.l1byte > 56 ? '<p>Note: this VA is ' + (64 - s.l1byte) + ' bytes from the end of its line, so the 8-byte load actually spans two lines. Real hardware splits it into two accesses; this model follows only the first line.</p>' : '';
    var summaryList;
    if (cold) {
      summaryList = '<ul><li>TLB lookups + replay: ≈ ' + fmtNs(cyc(8)) + ' ns</li><li>Table walk: ' + stats.walkReads + ' dependent reads × ≈ 70 ns = ≈ ' + (stats.walkReads * 70) + ' ns (modeled)</li><li>Data: 1 DRAM round trip ≈ 70 ns</li></ul>';
    } else {
      summaryList = '<ul><li>Walk reads: ' + stats.walkReads + '</li><li>L2 hits (walk + data): ' + stats.l2Hits + '</li><li>DRAM round trips: ' + stats.dramTrips + '</li></ul>';
    }
    E.emit({
      chapter: 'fill', title: 'Load completes: 8 bytes into RAX',
      body: '<p>The load receives its data: byte offset VA[5:0] = ' + c(s.l1byte) + ' selects bytes ' + s.l1byte + '–' + (s.l1byte + 7) + ' of the line → ' + c('rax = ' + m.rax) + ' (illustrative value). The LDQ entry is released.</p>' + split +
        '<p><b>Total ≈ ' + fmtNs(tot) + ' ns ≈ ' + totC + ' cycles</b> at an assumed 5.0 GHz' + (cold ? ' — about 5 serial DRAM round trips (4 for the walk + 1 for the data). An L1 hit takes 4 cycles; this cold load is ≈ ' + Math.round(totC / 4) + '× slower.' : ', compared with ≈ 350 ns for the fully cold load and 4 cycles for an L1 hit.') + '</p>' + summaryList,
      deep: (cold ? '<p>Out-of-order execution hides part of this: independent instructions keep executing while the load waits, and the LDQ/MAB allow many misses to overlap. A dependent chain of cold loads, however, pays the full latency every time.</p>' : '') +
        '<p>All timings are approximate: DRAM ≈ 70 ns is a measured idle latency (with DDR5-6000), each cold walk read is modeled as one DRAM trip, and cycles = ns × 5.</p>' +
        '<p>AMD does not document whether the waiting load receives its bytes straight from the arriving fill or re-reads the L1D; the line is treated as arriving as a unit (no critical-word-first claim).</p>',
      facts: cold ? ['lsu.ldq', 'lat.table', 'd.cold', 'd.cycles', 'a.clock', 'a.walklat', 'a.cwf'] : ['lsu.ldq', 'lat.table', 'd.cycles', 'a.clock', 'a.cwf'],
      focus: ['lsu.l1data', 'core.int', 'lsu.ldq'],
      packets: [pk('lsu.l1data', 'core.int', 'data', '8 B → RAX')],
      addr: { show: 'both', fields: ['l1byte'] }
    });
    m.ldq.splice(m.ldq.indexOf(ldq), 1);
    return finish(stats);

    function finish(st) { st.ns = E.ns; st.cycles = Math.round(E.ns * A.GEOM.CLOCK_GHZ); st.pa = pa; return st; }
  }

  /* ---------------- table walk ---------------- */
  function pwcKey(s, lv) {
    var k = 'PML4[' + ixs(s.pml4) + ']·PDPT[' + ixs(s.pdpt) + ']';
    return lv === 2 ? k + '·PD[' + ixs(s.pd) + ']' : k;
  }
  function findPwc(m, kind, key) {
    for (var i = 0; i < m.pwc.length; i++) if (m.pwc[i].kind === kind && m.pwc[i].key === key) return m.pwc[i];
    return null;
  }
  function findPdc(m, i4) {
    for (var i = 0; i < m.pdc.length; i++) if (m.pdc[i].i4 === i4) return m.pdc[i];
    return null;
  }

  function walk(m, E, va, s, w, ctx, stats) {
    var cold = ctx.mode === 'cold';
    var L = w.levels;
    var pde = findPwc(m, 'PDE', pwcKey(s, 2));
    var pdpe = findPwc(m, 'PDPE', pwcKey(s, 3));
    var pml4e = findPdc(m, s.pml4);
    var start = pde ? 1 : pdpe ? 2 : pml4e ? 3 : 4;
    m.walker = { busy: true, level: start, of: A.GEOM.WALKERS };
    var hitTxt, event;
    if (start === 4) {
      event = 'Table walk';
      hitTxt = '<p>Its walk caches ' + (cold ? 'are cold' : 'have no entry for this path') + ', so this is a <b>full 4-level walk</b> starting from ' + c('CR3') + ', which holds the physical base of the PML4 table: ' + c(hx(A.CR3)) + '.</p>';
    } else {
      event = 'PWC hit';
      var which = start === 1 ? 'the <b>PDE</b> for VA[47:21] (same 2 MiB region as the first load) → it already knows the PT base ' + c(hx(L[3].tableBase)) + ' and skips 3 reads'
        : start === 2 ? 'the <b>PDPE</b> for VA[47:30] (same 1 GiB region) → it already knows the PD base ' + c(hx(L[2].tableBase)) + ' and skips 2 reads'
          : 'the <b>PML4E</b> for VA[47:39] → it already knows the PDPT base ' + c(hx(L[1].tableBase)) + ' and skips 1 read';
      hitTxt = '<p>The walk caches, filled by the first load\'s walk, hold ' + which + '. Only <b>' + start + '</b> of the 4 table reads ' + (start > 1 ? 'are' : 'is') + ' needed.</p>';
    }
    E.emit({
      chapter: 'walk', title: start === 4 ? 'Walker allocated: full 4-level walk' : 'Walker allocated: walk cache hit', event: event,
      body: '<p>One of Zen 5\'s six hardware <b>page-table walkers</b> takes the miss. Before touching memory it checks its walk caches.</p>' + hitTxt +
        '<p>The walk is a chain of <b>dependent</b> reads: each entry contains the physical base of the next table, so read n+1 cannot even be addressed before read n returns. At every level: <b>entry address = table base + index × 8</b>.</p>',
      deep: '<ul><li><b>PDC</b> (Page Directory Cache, 64 entries) holds PML4Es (and PML5Es) → ' + (pml4e ? 'hit' : 'miss') + ' for PML4[' + ixs(s.pml4) + '].</li>' +
        '<li><b>PWC</b> (Page Walker Cache) holds PDPEs and PDEs: a PDE hit skips 3 reads, a PDPE hit skips 2 → PDPE ' + (pdpe ? 'hit' : 'miss') + ', PDE ' + (pde ? 'hit' : 'miss') + '.</li></ul>' +
        '<p>Walks may start speculatively. The model assumes 4-level paging (CR4.LA57 = 0), as the 48-bit VA of the 9950X implies; table addresses are illustrative.</p>',
      facts: ['tw.count', 'tw.pwc', 'tw.pdc', 'apm.cr3', 'd.walk4', 'a.state', 'a.tables'],
      focus: ['mmu.walker', 'mmu.pwc', 'mmu.pdc'],
      packets: [pk('mmu.dtlb2', 'mmu.walker', 'ctrl', 'walk VPN ' + vpnH(s.vpn)), pk('mmu.walker', 'mmu.pwc', 'ctrl', start === 4 ? 'PWC/PDC miss' : 'walk-cache hit')],
      addr: { show: 'va', fields: ['pml4', 'pdpt', 'pd', 'pt'] },
      walkRow: rowOf(start)
    });

    for (var lv = start; lv >= 1; lv--) {
      var e = L[4 - lv];
      m.walker.level = lv;
      stats.walkReads++;
      var line = e.entryLine, lf = A.paFields(line);
      var hit = m.l2find(line);
      var lat, res, ev = null;
      var baseTxt = lv === 4 ? 'CR3 = ' + c(hx(e.tableBase)) : 'the ' + LVTABLE[lv] + ' base ' + c(hx(e.tableBase)) + ' (from the ' + LVNAME[lv + 1] + ')';
      var mathTxt = '<p><b>' + LVNAME[lv] + ' address</b> = ' + LVTABLE[lv] + ' base + ' + LVTABLE[lv] + ' index × 8. The base is ' + baseTxt + '; the index is VA[' + LVBITS[lv] + '] = ' + c(ix(e.index)) + ':<br>' + c(hx(e.tableBase) + ' + ' + e.index + ' × 8 = ' + hx(e.entryAddr)) + '.</p>';
      var sharedTxt = '';
      if (hit) {
        stats.l2Hits++;
        ev = 'L2 hit';
        lat = { ns: cyc(14), label: 'walk read: L2 hit ≈14 cyc' };
        var fe = ctx.first && ctx.first.w.levels[4 - lv];
        sharedTxt = fe ? ' The first load read ' + LVNAME[lv] + '[' + fe.index + '] from the same table; ' + fe.index + ' >> 3 = ' + (fe.index >> 3) + ' and ' + e.index + ' >> 3 = ' + (e.index >> 3) + ', so both entries sit in the same 64 B line (8 entries per line).' : '';
        res = '<p>The walker requests the 64 B line ' + c(hx(line)) + ' (modeled: via the L2). L2 set ' + lf.l2set + ' already holds it.' + sharedTxt + ' → <b>L2 hit</b>: ≈ 14 cycles ≈ ' + fmtNs(cyc(14)) + ' ns instead of a ≈ 70 ns DRAM trip.</p>';
      } else {
        stats.dramTrips++;
        lat = { ns: A.GEOM.DRAM_NS, label: 'walk read: DRAM round trip (modeled ≈70 ns)' };
        var fe2 = ctx.first && ctx.first.w.levels[4 - lv];
        if (fe2 && fe2.tableBase === e.tableBase) sharedTxt = ' Same table as the first load, but index ' + e.index + ' >> 3 = ' + (e.index >> 3) + ' ≠ ' + fe2.index + ' >> 3 = ' + (fe2.index >> 3) + ': a different 64 B line.';
        else if (fe2) sharedTxt = ' This is a different ' + LVTABLE[lv] + ' table from the first load\'s, never read before.';
        res = '<p>The walker issues an ordinary coherent memory read for the 64 B line ' + c(hx(line)) + ' that contains the entry.' + sharedTxt + ' Modeled path: L2 (set ' + lf.l2set + ') <b>miss</b> → L3 <b>miss</b> (empty victim cache) → all the way to DRAM, the same trip the data will take in chapter 5. Cost ≈ 70 ns (modeled as one DRAM round trip per cold walk read).</p>';
        m.l2fill(line, LVNAME[lv] + ' line', ctx.id);
        var dm = dmap(line);
        m.dram = { lastCmd: 'BL16', row: dm.row, bank: dm.label };
      }
      var valTxt = '<p>Result: ' + LVNAME[lv] + ' = ' + c(H(e.entryVal, 16)) + ' → P=1, R/W=1, U/S=1, A=1; ' + (lv > 1 ? 'the <b>' + LVNEXT[lv] + '</b> starts at ' + c(hx(e.nextBase)) + '.' : '<b>PFN = ' + c(pfnH(w.pfn)) + '</b>, i.e. the data page starts at ' + c(hx(e.nextBase)) + '.') + '</p>';
      var permTxt = lv === 1 ? '<p><b>Permission check</b> over all levels walked: P = 1 in every entry (otherwise #PF; not-present entries are never cached in a TLB), U/S = 1 in every entry (the load runs at CPL 3, so every level must allow user access), R/W matters only for writes. The Accessed bits are already set (modeled), so no A-bit write-back is needed — a translation is never cached without its A bit set.</p>' : '';
      var facts = ['apm.split', 'apm.entry8', 'apm.ptread', 'a.walkpath', 'a.walklat'];
      if (hit || ctx.first) facts.push('d.pteline');
      if (hit) facts.push('lat.table');
      if (lv === 4) facts.push('apm.cr3');
      if (lv === 1) facts = facts.concat(['apm.pbit', 'apm.us', 'apm.abit', 'a.page', 'a.cpl3', 'apm.pagebase']);
      var pkts = [pk('mmu.walker', 'l2', 'req', 'read ' + LVNAME[lv] + ' @' + hx(e.entryAddr))];
      if (!hit) { pkts.push(pk('l2', LVMEM[lv], 'req', 'L2/L3 miss → DRAM')); pkts.push(pk(LVMEM[lv], 'l2', 'data', '64 B line ' + hx(line))); }
      pkts.push(pk('l2', 'mmu.walker', 'data', LVNAME[lv] + ' = ' + H(e.entryVal, 16)));
      E.emit({
        chapter: 'walk', title: 'Read the ' + LVNAME[lv] + (lv === 1 ? ' → PFN' : ''), event: ev,
        body: mathTxt + res + valTxt + permTxt,
        deep: '<p>The entry is bytes ' + Number(e.entryAddr & B(63)) + '–' + (Number(e.entryAddr & B(63)) + 7) + ' of its line; the other 7 entries in the line come along for free (8 entries × 8 B = 64 B) and stay in L2 — a neighbour page\'s walk may hit them. Modeled: walker lines are allocated in L2 only, not in L1D; AMD does not document where walker reads enter the hierarchy.</p>' +
          (lv === 1 ? '<p>Zen 5 could additionally coalesce four contiguous, 16 KiB-aligned 4 KiB pages into one TLB entry; the illustrative PFNs here are not contiguous, so the model never coalesces.</p>' : ''),
        facts: lv === 1 ? facts.concat(['tlb.coalesce']) : facts,
        focus: hit ? ['mmu.walker', 'l2'] : ['mmu.walker', 'l2', 'l3', LVMEM[lv]],
        packets: pkts,
        addr: { show: 'va', fields: [LVFIELD[lv]] },
        walkRow: rowOf(lv),
        latency: lat,
        l2set: lf.l2set
      });
    }

    // install
    var added = [];
    m.dtlb2.push({ vpn: s.vpn, pfn: w.pfn, fresh: true });
    m.dtlb1.push({ vpn: s.vpn, pfn: w.pfn, fresh: true });
    if (!findPdc(m, s.pml4)) { m.pdc.push({ i4: s.pml4, base: L[0].nextBase, fresh: true }); added.push('PML4E → PDC'); }
    if (!findPwc(m, 'PDPE', pwcKey(s, 3))) { m.pwc.push({ kind: 'PDPE', key: pwcKey(s, 3), val: '→ PD @' + hx(L[1].nextBase), fresh: true }); added.push('PDPE → PWC'); }
    if (!findPwc(m, 'PDE', pwcKey(s, 2))) { m.pwc.push({ kind: 'PDE', key: pwcKey(s, 2), val: '→ PT @' + hx(L[2].nextBase), fresh: true }); added.push('PDE → PWC'); }
    m.walker = { busy: false, level: null, of: A.GEOM.WALKERS };
    var pk2 = [pk('mmu.walker', 'mmu.dtlb2', 'xlat', vpnH(s.vpn) + ' → ' + pfnH(w.pfn)), pk('mmu.walker', 'lsu.dtlb1', 'xlat', vpnH(s.vpn) + ' → ' + pfnH(w.pfn))];
    if (added.some(function (a) { return a.indexOf('PWC') >= 0; })) pk2.push(pk('mmu.walker', 'mmu.pwc', 'ctrl', 'PDPE/PDE'));
    if (added.indexOf('PML4E → PDC') >= 0) pk2.push(pk('mmu.walker', 'mmu.pdc', 'ctrl', 'PML4E'));
    E.emit({
      chapter: 'walk', title: 'Install the translation, free the walker',
      body: '<p>The walker writes the finished translation <b>VPN ' + c(vpnH(s.vpn)) + ' → PFN ' + c(pfnH(w.pfn)) + '</b> (4 KiB page, user, read/write) into the <b>L2 DTLB</b> and the <b>L1 DTLB</b> (modeled — AMD does not document the exact fill policy) and is freed for the next miss.</p>' +
        '<p>The upper-level entries are kept as well, so a later walk for a nearby address can skip levels.</p>' +
        '<p>TLBs are <i>not</i> kept coherent by hardware: if the OS changes these page-table entries it must invalidate the TLB entry itself (e.g. ' + c('INVLPG') + ').</p>',
      deep: '<p>Walk caches after this walk: ' + (added.length ? added.join(', ') + ' (new)' : 'nothing new — the needed upper-level entries were already cached') + '. Modeled as: PML4E → PDC, PDPE and PDE → PWC.</p>',
      facts: ['tlb.twolevel', 'a.tlbfill', 'apm.tlb', 'tw.pwc', 'tw.pdc'],
      focus: ['mmu.walker', 'mmu.dtlb2', 'lsu.dtlb1', 'mmu.pwc', 'mmu.pdc'],
      packets: pk2,
      addr: { show: 'both', fields: ['pfn'] },
      walkRow: 3
    });
  }

  /* ---------------- detailed DRAM path (cold) ---------------- */
  function dramDetailed(m, E, pa, dline, s, ctx) {
    var dm = dmap(dline);
    var split = 'approx. split, only total is measured';
    E.emit({
      chapter: 'dram', title: 'Leave the CCX: fabric to the memory controller',
      body: '<p>The miss leaves the core complex through its external interface (XI), crosses the <b>Infinity Fabric</b> link (IFOP) from the core die (CCD) to the I/O die, travels through the data fabric and reaches the <b>memory controller (UMC)</b>.</p>' +
        '<p>On the way it passes the <b>coherence point</b> for this address. No other cache in the system holds the line (idle system, modeled), so nothing has to be probed or waited for, and the read is sent to DRAM.</p>',
      deep: '<ul><li><b>XI</b>: the L3 complex\'s eXternal Interface.</li><li><b>IFOP</b>: 32 B per fabric clock in the read direction, 16 B for writes; FCLK ≈ 2 GHz.</li><li><b>CCM</b> (Core Coherent Master) connects the CCX to the data fabric; <b>CS</b> (Coherent Slave), one per UMC, enforces coherence for its memory range.</li></ul>' +
        '<p>The CCM/CS names come from published research on the EPYC data fabric; the model assumes the same roles in the Ryzen I/O die. The 9950X has two CCDs, each with its own link to the I/O die.</p>',
      facts: ['xi.name', 'ifop.bw', 'plat.ccd', 'fab.ccmcs', 'a.fabric', 'a.single'],
      focus: ['ccx.xi', 'ifop', 'iod.ccm', 'iod.cs', 'iod.umc'],
      packets: [pk('l3', 'ccx.xi', 'req', 'RD ' + hx(dline)), pk('ccx.xi', 'ifop', 'req', 'to IOD'), pk('ifop', 'iod.ccm', 'req', 'CCM'), pk('iod.ccm', 'iod.cs', 'req', 'coherence check'), pk('iod.cs', 'iod.umc', 'req', 'RD ' + hx(dline))],
      latency: { ns: 15, label: 'fabric, outbound (' + split + ')' },
      addr: { show: 'pa', fields: ['pfn'] }
    });
    m.dram = { lastCmd: 'RD', row: dm.row, bank: dm.label };
    E.emit({
      chapter: 'dram', title: 'UMC: ACTIVATE the row, then READ',
      body: '<p>The UMC maps the physical address to a DRAM location — channel, sub-channel, bank group, bank, row, column. AMD does not document this mapping; the values shown are illustrative: sub-channel <b>' + dm.sub + '</b>, bank <b>' + dm.label + '</b>, row ' + c(dm.row) + ', column block ' + dm.col + '.</p>' +
        '<p>The bank is modeled as precharged (no open row). So the UMC first sends <b>ACTIVATE</b>: the whole row is copied into the bank\'s row buffer (sense amplifiers). After tRCD it sends <b>READ</b> with the column address; the data appears CL later.</p>',
      deep: '<p>Example device timing, DDR5-5600 CL36 (the 9950X\'s rated memory speed): tCK = 1 / 2.8 GHz = 0.357 ns; <b>tRCD</b> = 36 tCK ≈ 12.9 ns; <b>CL</b> = 36 tCK ≈ 12.9 ns → ≈ 26 ns from ACT to first data.</p>' +
        '<p>16 Gb+ DDR5 dies have 32 banks in 8 bank groups of 4. AMD\'s PMU counts these commands as ' + c('umc_act_cmd.rd') + ' and ' + c('umc_cas_cmd.rd') + '.</p>',
      facts: ['a.addrmap', 'a.rowclosed', 'ddr5.act', 'ddr5.rl', 'umc.perf', 'ddr5.banks', 'd.ddr5t'],
      focus: ['iod.umc', dm.unit, 'dram.bank', 'dram.rowbuf'],
      packets: [pk('iod.umc', dm.unit, 'ctrl', 'ACT row ' + dm.row), pk('iod.umc', 'dram.bank', 'ctrl', 'RD col ' + dm.col)],
      latency: { ns: 26, label: 'tRCD + CL (' + split + ')' },
      addr: { show: 'pa', fields: ['pfn', 'l2set'] }
    });
    m.dram = { lastCmd: 'BL16', row: dm.row, bank: dm.label };
    E.emit({
      chapter: 'dram', title: 'DRAM burst: BL16 = one 64 B line', event: 'DRAM access',
      body: '<p>The DRAM drives the line onto one <b>32-bit sub-channel</b> as a burst of <b>16 transfers</b> (BL16): 16 × 4 B = <b>64 B = exactly one cache line</b>. DDR5 chose BL16 precisely so that one sub-channel delivers a full line.</p>' +
        '<p>The burst is sequential. This walkthrough does <b>not</b> assume critical-word-first: AMD documents no such policy, so the line is treated as arriving as a unit; the requested 8 bytes (bytes ' + s.l1byte + '–' + (s.l1byte + 7) + ' of the line) are simply part of it.</p>',
      deep: '<p>BL16 = 8 tCK ≈ 2.9 ns at DDR5-5600. A DDR5 DIMM has two independent 32-bit sub-channels (A and B); a 64-bit DDR4-style channel is split so that two lines can be transferred independently. JEDEC allows only sequential bursts; the burst may begin at another 4-beat group (C3:C2), but there is no AMD documentation that Zen 5 uses this to return the critical word first.</p>',
      facts: ['ddr5.sub', 'ddr5.bl16', 'ddr5.burst', 'a.cwf', 'd.ddr5t'],
      focus: [dm.unit, 'dram.rowbuf', 'mem.data'],
      packets: [pk('mem.data', dm.unit, 'data', 'BL16 = 64 B'), pk(dm.unit, 'iod.umc', 'data', 'line ' + hx(dline))],
      latency: { ns: 3, label: 'BL16 burst (' + split + ')' },
      addr: { show: 'pa', fields: ['pfn', 'l1set'] }
    });
    E.emit({
      chapter: 'dram', title: 'Return path: UMC → fabric → CCX → L2',
      body: '<p>The 64 B travel back the same way: UMC → data fabric → Infinity Fabric link → the CCX\'s external interface → this core\'s L2.</p>' +
        '<p>Adding it up: the measured idle DRAM load-to-use latency on a 9950X is <b>just over 70 ns ≈ 350 cycles</b>. Only that total is measured; the split over the last four steps (15 + 26 + 3 + 26 ns) is an approximate illustration. The DRAM device itself is only ≈ 29 ns of it — the rest is cache lookups, fabric, queues and the controller.</p>',
      deep: '<p>On the IFOP the line needs 64 / 32 = 2 beats ≈ 1 ns at 2 GHz FCLK. AMD exposes this whole round trip as the PMU metric ' + c('l3_xi_sampled_latency.dram_near') + ' (sampled at the XI). The 70 ns figure was measured with DDR5-6000; a Zen 4 system with DDR5-5600 CL36 measured 82–83 ns, so real numbers vary with memory and fabric settings.</p>',
      facts: ['ifop.bw', 'd.ifop', 'dram.lat', 'xi.perf', 'dram.lat5600', 'd.cycles'],
      focus: ['iod.umc', 'iod.cs', 'iod.ccm', 'ifop', 'ccx.xi', 'l2'],
      packets: [pk('iod.umc', 'iod.cs', 'data', '64 B'), pk('iod.cs', 'iod.ccm', 'data', '64 B'), pk('iod.ccm', 'ifop', 'data', '2 × 32 B'), pk('ifop', 'ccx.xi', 'data', '64 B'), pk('ccx.xi', 'l2', 'data', 'line ' + hx(dline))],
      latency: { ns: 26, label: 'fabric, return (' + split + ')' },
      addr: { show: 'pa', fields: ['l2set'] }
    });
  }

  /* ---------------- scenarios ---------------- */
  function secondVA(id, va) {
    var s = A.slice(va), d, txt;
    if (id === 'sameLine') { d = s.l1byte + 8 <= 63 ? 8 : -8; txt = d > 0 ? '+ 8' : '− 8'; }
    else if (id === 'nextLine') { d = s.l1set < 63 ? 64 : -64; txt = d > 0 ? '+ 64' : '− 64'; }
    else if (id === 'nextPage') { d = s.pt < 511 ? 4096 : -4096; txt = d > 0 ? '+ 4 KiB' : '− 4 KiB'; }
    else if (id === 'next2M') { d = s.pd < 511 ? 2097152 : -2097152; txt = d > 0 ? '+ 2 MiB' : '− 2 MiB'; }
    else return null;
    return { va: va + B(d), delta: txt, flipped: d < 0 };
  }

  function build(scenarioId, va) {
    if (typeof va !== 'bigint') va = B(va);
    var scen = null;
    for (var i = 0; i < SCENARIOS.length; i++) if (SCENARIOS[i].id === scenarioId) scen = SCENARIOS[i];
    if (!scen) throw new Error('unknown scenario ' + scenarioId);
    var m = new Machine();
    var E0 = new Emitter(m, 'cold');
    var st0 = runLoad(m, E0, va, { mode: 'cold', id: 0, scen: 'cold', first: null });
    if (scenarioId === 'cold') {
      return {
        scenario: scen, loads: [va], steps: E0.steps,
        summary: { va: hx(va, 16), pa: hx(st0.pa), ns: st0.ns, cycles: st0.cycles, dramTrips: st0.dramTrips, walkReads: st0.walkReads, l2Hits: st0.l2Hits, tlb: st0.tlb, l1: st0.l1, delta: null, coldNs: st0.ns }
      };
    }
    var sv = secondVA(scenarioId, va);
    m.clearFresh();
    var E = new Emitter(m, scenarioId);
    var first = { va: va, s: A.slice(va), w: A.walk(va), pf: A.paFields(A.walk(va).pa) };
    var st = runLoad(m, E, sv.va, { mode: 'whatif', id: 1, scen: scenarioId, first: first, delta: sv.delta });
    return {
      scenario: scen, loads: [va, sv.va], steps: E.steps,
      summary: { va: hx(sv.va, 16), pa: hx(st.pa), ns: st.ns, cycles: st.cycles, dramTrips: st.dramTrips, walkReads: st.walkReads, l2Hits: st.l2Hits, tlb: st.tlb, l1: st.l1, delta: sv.delta, flipped: sv.flipped, coldNs: st0.ns }
    };
  }

  function allFactIds() {
    var set = new Set();
    SCENARIOS.forEach(function (sc) {
      build(sc.id, A.EXAMPLE_VA).steps.forEach(function (st) { st.facts.forEach(function (f) { set.add(f); }); });
    });
    return set;
  }

  Z5.sim = {
    SCENARIOS: SCENARIOS,
    CHAPTERS: CHAPTERS,
    UNIT_IDS: UNIT_IDS,
    build: build,
    secondVA: secondVA,
    allFactIds: allFactIds
  };
})();
