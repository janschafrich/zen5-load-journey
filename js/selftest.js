/* Self-test (Z5.selftest.run) + optional result panel when the URL contains ?selftest */
window.Z5 = window.Z5 || {};

(function () {
  'use strict';

  function run() {
    var out = [];
    function t(name, fn) {
      try {
        var r = fn();
        if (r === true || r === undefined) out.push({ name: name, pass: true, detail: 'ok' });
        else if (r === false) out.push({ name: name, pass: false, detail: 'failed' });
        else out.push({ name: name, pass: !!r.pass, detail: r.detail || '' });
      } catch (e) {
        out.push({ name: name, pass: false, detail: 'exception: ' + (e && e.message ? e.message : e) });
      }
    }
    function eq(a, b, what) { return { pass: a === b, detail: (what || '') + ' got ' + String(a) + ', expected ' + String(b) }; }

    var A = Z5.addr, B = BigInt;
    if (!A) { out.push({ name: 'Z5.addr loaded', pass: false, detail: 'missing' }); return out; }
    var EX = '0x00007F695875EA48';

    t('parseVA accepts example', function () {
      var r = A.parseVA(EX);
      return { pass: r.ok && r.va === B(EX), detail: r.ok ? A.hex(r.va, 16) : r.err };
    });
    t('parseVA ignores underscores/spaces, no prefix', function () {
      var r = A.parseVA(' 0000_7F69_5875 EA48 ');
      return { pass: r.ok && r.va === B(EX), detail: r.ok ? A.hex(r.va, 16) : r.err };
    });
    t('non-canonical 0x0000800000000000 rejected', function () {
      var r = A.parseVA('0x0000800000000000');
      return { pass: !r.ok, detail: r.ok ? 'accepted!' : r.err };
    });
    t('kernel half 0xFFFF800000000000 rejected', function () {
      var r = A.parseVA('0xFFFF800000000000');
      return { pass: !r.ok, detail: r.ok ? 'accepted!' : r.err };
    });
    t('garbage rejected', function () { var r = A.parseVA('0xZZ'); return { pass: !r.ok, detail: r.err || 'accepted!' }; });

    var va = B(EX), s = A.slice(va);
    t('example slice PML4/PDPT/PD/PT = 254/421/195/350', function () {
      var got = [s.pml4, s.pdpt, s.pd, s.pt].join('/');
      return eq(got, '254/421/195/350');
    });
    t('example offset 0xA48, L1 set 41, byte 8', function () {
      return eq([s.off, s.l1set, s.l1byte].join('/'), [0xA48, 41, 8].join('/'));
    });
    var w = A.walk(va);
    t('example PA = 0x89ABCA48', function () { return eq(A.hex(w.pa, 8), '0x89AB_CA48'); });
    var pf = A.paFields(w.pa);
    t('example L2 set 809, L1 tag 0x89ABC', function () {
      return eq(pf.l2set + '/' + pf.l1tag.toString(16), '809/89abc');
    });
    t('hex formatting', function () { return eq(A.hex(va, 16), '0x0000_7F69_5875_EA48'); });
    t('walk: entryAddr = tableBase + index×8, chained bases', function () {
      var ok = true, d = [];
      w.levels.forEach(function (l, i) {
        if (l.entryAddr !== l.tableBase + B(l.index) * B(8)) { ok = false; d.push('L' + l.level + ' addr'); }
        if (l.entryLine !== (l.entryAddr & ~B(63))) { ok = false; d.push('L' + l.level + ' line'); }
        if ((l.tableBase & B(0xFFF)) !== B(0)) { ok = false; d.push('L' + l.level + ' align'); }
        if (i < 3 && w.levels[i + 1].tableBase !== l.nextBase) { ok = false; d.push('L' + l.level + ' chain'); }
      });
      if (w.levels[0].tableBase !== A.CR3) { ok = false; d.push('CR3'); }
      return { pass: ok, detail: d.join(', ') || 'ok' };
    });
    t('walk: same 2 MiB → same PT base; same 1 GiB → same PD base; other 2 MiB → other PT', function () {
      var a = A.walk(va + B(4096)), b = A.walk(va - B(2097152));
      var ok = a.levels[3].tableBase === w.levels[3].tableBase &&
        b.levels[2].tableBase === w.levels[2].tableBase &&
        b.levels[3].tableBase !== w.levels[3].tableBase;
      return { pass: ok, detail: ok ? 'ok' : 'table sharing broken' };
    });
    t('geometry: L1D 64 sets, 4 KiB/way; L2 1024 sets; L3 32768 sets', function () {
      var G = A.GEOM;
      var r = [G.L1D.sizeB / (G.L1D.line * G.L1D.ways), G.L1D.sizeB / G.L1D.ways, G.L2.sizeB / (64 * G.L2.ways), G.L3.sizeB / (64 * G.L3.ways)];
      return eq(r.join('/'), '64/4096/1024/32768');
    });

    if (!Z5.sim) { out.push({ name: 'Z5.sim loaded', pass: false, detail: 'missing' }); return out; }
    var units = (Z5.diagram && Z5.diagram.UNITS) ? Z5.diagram.UNITS.map(function (u) { return u.id; }) : Z5.sim.UNIT_IDS;
    var unitSrc = (Z5.diagram && Z5.diagram.UNITS) ? 'Z5.diagram.UNITS' : 'Z5.sim.UNIT_IDS (diagram not loaded)';
    var chapIds = Z5.sim.CHAPTERS.map(function (c) { return c.id; });

    var vas = [va, B('0x0000555555554000'), B('0x00007FFFFFFFF000'), B('0x00007FFFFFFFFFC0')];
    vas.forEach(function (v) {
      Z5.sim.SCENARIOS.forEach(function (sc) {
        var tag = sc.id + ' @' + A.hex(v, 12);
        var res = null;
        t(tag + ': builds', function () { res = Z5.sim.build(sc.id, v); return { pass: res.steps.length > 0, detail: res.steps.length + ' steps, ≈' + res.summary.ns + ' ns' }; });
        if (!res) return;
        t(tag + ': facts, units, chapters, cum valid', function () {
          var bad = [], prev = -1, ids = {};
          res.steps.forEach(function (st) {
            if (ids[st.id]) bad.push('dup id ' + st.id); ids[st.id] = 1;
            if (chapIds.indexOf(st.chapter) < 0) bad.push(st.id + ' chapter ' + st.chapter);
            st.facts.forEach(function (f) { if (!Z5.factById(f)) bad.push(st.id + ' fact ' + f); });
            st.focus.forEach(function (u) { if (units.indexOf(u) < 0) bad.push(st.id + ' focus ' + u); });
            st.packets.forEach(function (p) {
              if (units.indexOf(p.from) < 0) bad.push(st.id + ' pkt.from ' + p.from);
              if (units.indexOf(p.to) < 0) bad.push(st.id + ' pkt.to ' + p.to);
              if (['xlat', 'req', 'data', 'fill', 'ctrl'].indexOf(p.kind) < 0) bad.push(st.id + ' pkt.kind ' + p.kind);
            });
            if (st.cum.ns < prev) bad.push(st.id + ' cum decreases');
            prev = st.cum.ns;
            if (Math.abs(st.cum.cycles - st.cum.ns * 5) > 1) bad.push(st.id + ' cycles≠ns×5');
            if (st.state.l3.lines.length) bad.push(st.id + ' L3 not empty');
          });
          return { pass: !bad.length, detail: bad.length ? bad.slice(0, 6).join('; ') : 'checked against ' + unitSrc };
        });
        if (sc.id !== 'cold') t(tag + ': second load stays in its line/page/region', function () {
          var a = A.slice(res.loads[0]), b = A.slice(res.loads[1]), ok;
          if (sc.id === 'sameLine') ok = a.lineVA === b.lineVA && res.loads[0] !== res.loads[1];
          else if (sc.id === 'nextLine') ok = a.vpn === b.vpn && a.l1set !== b.l1set;
          else if (sc.id === 'nextPage') ok = (a.vpn >> B(9)) === (b.vpn >> B(9)) && a.vpn !== b.vpn;
          else ok = (a.vpn >> B(18)) === (b.vpn >> B(18)) && a.pd !== b.pd;
          ok = ok && A.parseVA(A.hex(res.loads[1], 16)).ok;
          return { pass: ok, detail: A.hex(res.loads[1], 16) + ' (' + res.summary.delta + ')' };
        });
      });
    });

    t('cold: ~22 steps covering all 6 chapters', function () {
      var r = Z5.sim.build('cold', va), seen = {};
      r.steps.forEach(function (st) { seen[st.chapter] = 1; });
      var ok = r.steps.length >= 20 && r.steps.length <= 24 && chapIds.every(function (c) { return seen[c]; });
      return { pass: ok, detail: r.steps.length + ' steps, chapters ' + Object.keys(seen).join(',') };
    });
    t('cold total ≈ 5 × 70 ns', function () {
      var r = Z5.sim.build('cold', va), ns = r.steps[r.steps.length - 1].cum.ns;
      return { pass: ns >= 340 && ns <= 365, detail: ns + ' ns, ' + r.steps[r.steps.length - 1].cum.cycles + ' cycles' };
    });
    t('what-if outcomes (example VA)', function () {
      var a = Z5.sim.build('sameLine', va).summary, b = Z5.sim.build('nextLine', va).summary,
        c = Z5.sim.build('nextPage', va).summary, d = Z5.sim.build('next2M', va).summary;
      var ok = a.l1 === 'hit' && a.dramTrips === 0 && b.tlb === 'hit' && b.dramTrips === 1 &&
        c.walkReads === 1 && d.walkReads === 2;
      return { pass: ok, detail: 'sameLine ' + a.ns + ' ns, nextLine ' + b.ns + ' ns, nextPage ' + c.ns + ' ns (' + c.walkReads + ' walk read, ' + c.l2Hits + ' L2 hit), next2M ' + d.ns + ' ns (' + d.walkReads + ' walk reads)' };
    });
    t('nextPage PTE line hit iff pt>>3 equal', function () {
      var bad = [];
      [va, B('0x0000555555554000'), B('0x00007FFFFFFFF000'), B('0x00007F69587FFA48'), B('0x00007F6958738A48')].forEach(function (v) {
        var r = Z5.sim.build('nextPage', v), a = A.slice(r.loads[0]), b = A.slice(r.loads[1]);
        var expect = (a.pt >> 3) === (b.pt >> 3);
        if ((r.summary.l2Hits > 0) !== expect) bad.push(A.hex(v));
      });
      return { pass: !bad.length, detail: bad.join(', ') || 'ok' };
    });
    t('allFactIds ⊆ Z5.FACTS', function () {
      var ids = Z5.sim.allFactIds(), bad = [];
      ids.forEach(function (f) { if (!Z5.factById(f)) bad.push(f); });
      return { pass: !bad.length, detail: bad.length ? bad.join(', ') : ids.size + ' fact ids' };
    });
    return out;
  }

  function render() {
    var res = run();
    var nOk = res.filter(function (r) { return r.pass; }).length;
    var p = document.createElement('div');
    p.id = 'z5-selftest';
    p.setAttribute('role', 'region');
    p.setAttribute('aria-label', 'Self-test results');
    p.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:99999;max-width:560px;max-height:60vh;overflow:auto;' +
      'background:#111;color:#eee;font:12px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;' +
      'border:1px solid #555;border-radius:6px;box-shadow:0 4px 18px rgba(0,0,0,.5);padding:8px;';
    var head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-weight:bold;';
    head.textContent = 'Self-test: ' + nOk + '/' + res.length + ' passed';
    head.style.color = nOk === res.length ? '#6f6' : '#f77';
    var btn = document.createElement('button');
    btn.type = 'button'; btn.textContent = '×'; btn.setAttribute('aria-label', 'Close self-test panel');
    btn.style.cssText = 'background:#333;color:#eee;border:1px solid #666;border-radius:4px;cursor:pointer;margin-left:8px;';
    btn.onclick = function () { p.parentNode && p.parentNode.removeChild(p); };
    head.appendChild(btn);
    p.appendChild(head);
    res.forEach(function (r) {
      var row = document.createElement('div');
      row.style.cssText = 'padding:2px 4px;border-top:1px solid #333;color:' + (r.pass ? '#7f7' : '#f88') + ';';
      row.textContent = (r.pass ? '✔ ' : '✘ ') + r.name + ' — ' + r.detail;
      p.appendChild(row);
    });
    document.body.appendChild(p);
  }

  Z5.selftest = { run: run, render: render };

  if (typeof location !== 'undefined' && typeof document !== 'undefined' && /selftest/.test(location.search || '')) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render);
    else render();
  }
})();
