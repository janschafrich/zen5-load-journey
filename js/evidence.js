/* Evidence page: renders Z5.FACTS / Z5.SOURCES into evidence.html.
 * Classic script, no modules. Degrades gracefully if Z5.addr / Z5.sim are absent. */
(function () {
  'use strict';
  var Z5 = window.Z5 || {};
  var FACTS = Z5.FACTS || [];
  var SOURCES = Z5.SOURCES || {};
  var KIND_LABEL = Z5.KIND_LABEL || {};
  var KINDS = ['amd', 'arch', 'std', 'measured', 'derived', 'assumption'];
  var KIND_DESC = {
    amd: 'AMD’s own Zen 5 documents: optimization guide, Hot Chips slides, product page, perf-counter definitions.',
    arch: 'AMD64 Architecture Programmer’s Manual — rules every AMD64 CPU follows.',
    std: 'JEDEC DDR5 standard and DRAM-vendor white papers.',
    measured: 'Independent measurements, research papers and OS reports.',
    derived: 'Computed from other facts; the math is shown.',
    assumption: 'Modeling choice or not publicly documented — stated openly.'
  };
  var EXAMPLE_VA_STR = '0x00007F695875EA48';

  /* Why each assumption is needed (shown in the Assumptions section). */
  var WHY = {
    'a.state': 'Taken literally, “just out of reset” means 16-bit real mode with paging off — there would be no TLB miss and no table walk at all. To show the full journey we let the OS enable 4-level paging first, but keep every cache, TLB and walk cache empty.',
    'a.single': 'Published latencies are measured on an idle machine. Other cores, the SMT sibling or other DRAM traffic would add queueing delays that cannot be predicted.',
    'a.nopf': 'What the prefetchers do depends on the recent access history and their exact algorithms are not specified; ignoring them keeps every miss visible and explainable.',
    'a.page': 'Every alternative (page fault, huge page, uncacheable memory, setting an Accessed bit) changes the path. We pick the most common case for a user-mode load.',
    'a.cpl3': 'The privilege level decides which permission checks apply: a user-mode load needs U/S = 1 in every entry of the walk.',
    'a.walkpath': 'AMD does not say whether page-walker reads probe the L1D or start at the L2. The animation has to draw some path; we use the L2 and say so.',
    'a.walklat': 'No walker latency is published for Zen 5. To add up a total we must charge each cold walk read some cost; one DRAM round trip is the natural choice when the entry is in no cache.',
    'a.tlbfill': 'Whether the L1 and L2 DTLB are inclusive or exclusive, and where each walk-cache entry goes, is undocumented — but the “What if?” follow-up loads need a defined starting state.',
    'a.replay': 'The exact LDQ mechanics while a walk is in flight are not documented; the model needs some story for how the load gets its data once the translation exists.',
    'a.repl': 'The replacement policy is undocumented. With a cold cache every way is invalid, so any sane policy gives the same result for this load.',
    'a.estate': 'The coherence state of the new line matters for later stores and snoops; which state a fill gets is implementation-specific.',
    'a.addrmap': 'To draw a concrete bank and row the model needs a PA→DRAM mapping. AMD’s address interleaving/hashing for desktop parts is not public.',
    'a.rowclosed': 'The DRAM row-buffer state changes the latency: an open-row hit skips ACTIVATE, a conflict adds a PRECHARGE. We pick the simple “bank idle” case.',
    'a.cwf': 'The sketch said “critical byte first”. We could not find AMD documentation for that on Zen 5 / DDR5, so the site does not claim it.',
    'a.clock': 'The real clock varies with load and temperature (up to 5.7 GHz). A fixed round 5.0 GHz makes converting nanoseconds to cycles easy (× 5).',
    'a.tables': 'Real page-table and frame addresses are chosen by the OS’s memory allocator; any concrete value is necessarily an example.',
    'a.fabric': 'AMD does not publicly document the internals of the Ryzen I/O die; the block names come from research on the closely related EPYC data fabric.'
  };

  /* Corrections table rows: [sketch, reality (HTML), [fact ids], verdict] */
  var CORRECTIONS = [
    ['<code>lw r1, r2</code> (a MIPS/RISC-V-style load)',
     'Zen 5 executes x86-64. The example load is <code>mov rax, qword ptr [rbx]</code>. <code>[rbx]</code> is a “simple” addressing mode, which gets the 4-cycle load-to-use latency on an L1 hit.',
     ['lsu.agu', 'lat.table'], 'fix'],
    ['The processor “has just come out of reset” and does a table walk',
     'Right after RESET an x86 CPU is in 16-bit real mode with paging <em>off</em>, so no walk can happen; RESET does invalidate all caches. The site assumes the OS has already turned on 4-level paging while all caches and TLBs are still empty.',
     ['apm.reset', 'apm.resetcache', 'a.state'], 'refine'],
    ['Table walk: table start address “+ VA[47:39]” (and so on per level)',
     'Each 9-bit VA field is an <em>index</em> into a 4 KiB table of 512 eight-byte entries, so the entry address is <code>tableBase + index × 8</code> (index shifted left by 3), not base + raw VA bits. The first base comes from CR3.',
     ['apm.split', 'apm.entry8', 'apm.cr3', 'd.walk4'], 'fix'],
    ['Walk = 4 consecutive memory accesses, every time',
     'True for a <em>cold</em> walk: 4 dependent reads. But Zen 5 caches upper-level entries: the 64-entry Page Directory Cache (PDC) holds PML4Es, and the Page Walker Cache (PWC) holds PDPEs/PDEs, so later walks can skip 2–3 reads. Walk reads are normal coherent reads through the caches; there are 6 walkers.',
     ['d.walk4', 'tw.pdc', 'tw.pwc', 'tw.count', 'apm.ptread'], 'refine'],
    ['TLB entry “VA : PA”',
     'A TLB maps a whole <em>page</em>: virtual page number → physical frame number (plus permissions). The byte address is formed as <code>(PFN ≪ 12) | VA[11:0]</code> — exactly as the sketch’s formula says. Zen 5 has two levels: a 96-entry L1 DTLB and a 4096-entry L2 DTLB.',
     ['apm.pagebase', 'tlb.twolevel', 'tlb.l1d', 'tlb.l2d'], 'refine'],
    ['L1D: 48 KiB, 12-way, VIPT; 64 sets → index VA[11:6]',
     'Correct. 48 KiB / 12 ways = 4 KiB per way = one page, so index + offset (bits 11:0) lie inside the page offset. The set can be read in parallel with the DTLB lookup and VA[11:6] = PA[11:6].',
     ['l1d.geom', 'l1d.index', 'd.l1sets', 'd.l1vipt'], 'ok'],
    ['Compare PA[47:12] against all 12 ways',
     'The tag PA[47:12] (36 bits) is right. Zen 5 adds a linear-address µtag way predictor so a load normally reads just <em>one</em> of the 12 ways; the physical tag check then confirms the hit.',
     ['d.l1tag', 'l1d.utag'], 'refine'],
    ['“load PA[47:0]” sent to L2, then L3',
     'Caches move whole 64-byte lines, so the request is for line address PA[47:6]. After an L2 miss, the L3 and its shadow copies of all L2 tags in the CCX are checked.',
     ['line.64', 'apm.fill', 'l3.shadow'], 'refine'],
    ['L3 → Memory (one hop)',
     'An L3 miss leaves the core complex through the XI, crosses the Infinity Fabric link (IFOP) to the I/O die, passes the fabric’s coherence point (CCM → CS) and reaches the memory controller (UMC), which sends ACTIVATE/READ to the DIMM.',
     ['xi.name', 'ifop.bw', 'fab.ccmcs', 'umc.perf'], 'refine'],
    ['Data comes back through L3 into L2 (L3 gets a copy)',
     'The Zen 5 L3 is a <em>victim cache</em>: data coming from DRAM fills L2 (and L1D) but not L3. A line only enters L3 later, when L2 evicts it.',
     ['l3.victim', 'l3.hc', 'l2.geom'], 'fix'],
    ['DRAM returns 64 bytes, critical byte first',
     '64 B is right: one BL16 burst on a 32-bit DDR5 sub-channel. DDR5 bursts are sequential only, and AMD documents no critical-word-first policy for Zen 5, so the site does not claim one.',
     ['ddr5.sub', 'ddr5.bl16', 'ddr5.burst', 'a.cwf'], 'fix'],
    ['LSU accumulates the bytes in a “fill buffer”',
     'AMD’s name for the miss-tracking structure is the <b>Miss Address Buffer (MAB)</b>; up to 124 misses can be in flight. The finished line moves L2 → L1D over a 64 B/clock path in one transfer.',
     ['lsu.mab', 'lsu.misses', 'l2.bw', 'l1d.hc'], 'refine'],
    ['Physical address PA[47:0], frame number PA[47:12]',
     'Correct for the Ryzen 9 9950X, which reports 48-bit physical addresses. The AMD64 architecture itself allows up to 52 bits.',
     ['pa.48', 'apm.pa52'], 'ok'],
    ['Fill: “if all valid, choose a way and evict”',
     'Right in principle. The real replacement policy is not documented; on a cold cache every way is invalid, so nothing is evicted (the model picks the lowest invalid way).',
     ['a.repl', 'apm.resetcache'], 'ok']
  ];
  var VERDICT = { ok: 'Correct', refine: 'Refined', fix: 'Corrected' };

  /* ---------- helpers ---------- */
  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (!Object.prototype.hasOwnProperty.call(attrs, k) || attrs[k] == null) continue;
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k === 'cls') e.className = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    if (kids) for (var i = 0; i < kids.length; i++) {
      var c = kids[i];
      if (c == null) continue;
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return e;
  }
  function factById(id) { return Z5.factById ? Z5.factById(id) : null; }
  function srcOf(f) { return SOURCES[f.source] || null; }
  function hasUrl(s) { return s && s.url; }

  function chip(id) {
    var f = factById(id);
    var kind = f ? f.kind : 'missing';
    var a = el('a', {
      cls: 'chip ev-chip k-' + kind,
      href: '#fact-' + id,
      title: f ? (f.value + ' — ' + f.claim) : 'unknown fact id'
    }, [el('span', { cls: 'ev-chip-dot', 'aria-hidden': 'true' }), id]);
    return a;
  }
  function chipList(ids) {
    var s = el('span', { cls: 'ev-chips' });
    ids.forEach(function (id) { s.appendChild(chip(id)); });
    return s;
  }
  function kindBadge(kind) {
    return el('span', { cls: 'badge ev-badge k-' + kind, text: KIND_LABEL[kind] || kind });
  }

  /* ---------- "used in" index from the simulator ---------- */
  var usage = null;      // { factId: [ {scn, label, n, title} ] }
  var simOk = false;
  var SHORT_LABEL = {
    cold: 'Cold load', sameLine: 'Same line', nextLine: 'Next line',
    nextPage: 'Next page', next2M: 'Next 2 MiB'
  };
  function buildUsage() {
    if (!Z5.sim || typeof Z5.sim.build !== 'function' || !Z5.sim.SCENARIOS) return;
    var va = null;
    try {
      if (Z5.addr && Z5.addr.parseVA) {
        var r = Z5.addr.parseVA(EXAMPLE_VA_STR);
        if (r && r.ok) va = r.va;
      }
      if (va == null && typeof BigInt === 'function') va = BigInt(EXAMPLE_VA_STR);
    } catch (e) { return; }
    usage = {};
    var anyOk = false;
    Z5.sim.SCENARIOS.forEach(function (sc) {
      var res;
      try { res = Z5.sim.build(sc.id, va); } catch (e) {
        if (window.console) console.warn('evidence: sim.build failed for', sc.id, e);
        return;
      }
      if (!res || !res.steps) return;
      anyOk = true;
      res.steps.forEach(function (st, i) {
        (st.facts || []).forEach(function (fid) {
          var list = usage[fid] || (usage[fid] = []);
          list.push({ scn: sc.id, label: SHORT_LABEL[sc.id] || sc.label, full: sc.label, n: i + 1, title: st.title || '' });
        });
      });
    });
    simOk = anyOk;
    if (!anyOk) usage = null;
  }

  function usedIn(f) {
    if (!usage) return null;
    var list = usage[f.id];
    if (!list || !list.length) {
      return el('div', { cls: 'ev-used ev-used-none' }, [
        el('span', { cls: 'ev-ctx', title: 'Not cited by any walkthrough step — background/context fact', text: 'context' })
      ]);
    }
    var wrap = el('div', { cls: 'ev-used' }, [el('span', { cls: 'ev-used-h', text: 'Used in' })]);
    var byScn = {}, order = [];
    list.forEach(function (u) {
      if (!byScn[u.scn]) { byScn[u.scn] = []; order.push(u.scn); }
      if (!byScn[u.scn].some(function (x) { return x.n === u.n; })) byScn[u.scn].push(u);
    });
    order.forEach(function (scn) {
      var g = el('span', { cls: 'ev-used-scn' }, [el('span', { cls: 'ev-used-lbl', text: byScn[scn][0].label, title: byScn[scn][0].full })]);
      byScn[scn].forEach(function (u) {
        g.appendChild(el('a', {
          href: 'index.html#s=' + encodeURIComponent(scn) + '&step=' + u.n,
          title: byScn[scn][0].full + ' — step ' + u.n + (u.title ? ': ' + u.title : ''),
          'aria-label': byScn[scn][0].full + ', step ' + u.n + (u.title ? ': ' + u.title : ''),
          text: String(u.n)
        }));
      });
      wrap.appendChild(g);
    });
    return wrap;
  }

  /* ---------- citation / clipboard ---------- */
  function citation(f) {
    var s = srcOf(f) || {};
    var parts = [s.title, s.rev, f.loc, s.url].filter(function (x) { return x; });
    return f.claim + ' — ' + parts.join(', ');
  }
  function copyText(text, done) {
    function fallback() {
      var ta = el('textarea', { 'aria-hidden': 'true' });
      ta.value = text;
      ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      done(ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext !== false) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
    } else fallback();
  }

  /* ---------- fact card ---------- */
  function sourceLine(f) {
    var s = srcOf(f);
    if (!s) return null;
    var cite = el('cite', { cls: 'ev-src-title' });
    if (hasUrl(s)) cite.appendChild(el('a', { href: s.url, rel: 'noopener', target: '_blank', cls: 'ev-ext', text: s.title }));
    else cite.appendChild(document.createTextNode(s.title));
    var meta = [s.publisher, s.rev, s.date].filter(function (x) { return x; }).join(' · ');
    var kids = [cite];
    if (meta) kids.push(el('span', { cls: 'ev-src-meta', text: meta }));
    if (f.loc) kids.push(el('span', { cls: 'ev-src-loc', text: f.loc }));
    if (s.mirror) kids.push(el('a', { href: s.mirror, rel: 'noopener', target: '_blank', cls: 'ev-mirror ev-ext', text: 'mirror' }));
    return el('footer', { cls: 'ev-src' }, kids);
  }

  function card(f) {
    var art = el('article', { cls: 'card ev-card k-' + f.kind, id: 'fact-' + f.id, 'data-kind': f.kind, 'data-topic': f.topic, 'aria-labelledby': 'fact-' + f.id + '-h' });
    var head = el('div', { cls: 'ev-card-head' }, [
      kindBadge(f.kind),
      el('a', { cls: 'ev-id', href: '#fact-' + f.id, title: 'Link to this fact', text: f.id })
    ]);
    var copyBtn = el('button', { type: 'button', cls: 'btn ev-copy', title: 'Copy a citation for this fact', 'aria-label': 'Copy citation for ' + f.id, text: 'Copy cite' });
    copyBtn.addEventListener('click', function () {
      copyText(citation(f), function (ok) {
        copyBtn.textContent = ok ? 'Copied ✓' : 'Copy failed';
        setTimeout(function () { copyBtn.textContent = 'Copy cite'; }, 1600);
      });
    });
    head.appendChild(copyBtn);
    art.appendChild(head);
    art.appendChild(el('h4', { cls: 'ev-value', id: 'fact-' + f.id + '-h', text: f.value }));
    art.appendChild(el('p', { cls: 'ev-claim', text: f.claim }));

    if (f.quote) {
      var bq = el('blockquote', { cls: 'ev-quote' }, [el('p', { text: f.quote })]);
      if (hasUrl(srcOf(f))) bq.setAttribute('cite', srcOf(f).url);
      art.appendChild(bq);
    }
    if (f.math) {
      art.appendChild(el('div', { cls: 'ev-math' }, [el('span', { cls: 'ev-math-h', text: 'Math' }), el('code', { text: f.math })]));
    }
    if (f.from && f.from.length) {
      art.appendChild(el('div', { cls: 'ev-from' }, [
        el('span', { cls: 'ev-from-h', text: f.kind === 'derived' ? 'Derived from' : 'Based on' }),
        chipList(f.from)
      ]));
    }
    if (f.kind === 'assumption' && WHY[f.id]) {
      art.appendChild(el('p', { cls: 'ev-why' }, [el('b', { text: 'Why needed: ' }), WHY[f.id]]));
    }
    if (f.source !== 'model') {
      var sl = sourceLine(f);
      if (sl) art.appendChild(sl);
    }
    var u = usedIn(f);
    if (u) art.appendChild(u);
    art._search = [f.id, f.topic, f.claim, f.value, f.quote, f.loc, f.math,
      (srcOf(f) || {}).title, (srcOf(f) || {}).publisher, (srcOf(f) || {}).rev, KIND_LABEL[f.kind]]
      .filter(function (x) { return x; }).join(' \u0001 ').toLowerCase();
    return art;
  }

  /* ---------- render ---------- */
  var topics = [];
  var cards = [];
  var groups = [];

  function renderLegend() {
    var counts = {};
    FACTS.forEach(function (f) { counts[f.kind] = (counts[f.kind] || 0) + 1; });
    var ul = $('ev-legend');
    var boxes = $('ev-kind-boxes');
    KINDS.forEach(function (k) {
      ul.appendChild(el('li', { cls: 'ev-legend-item' }, [
        el('span', { cls: 'chip ev-chip k-' + k }, [el('span', { cls: 'ev-chip-dot', 'aria-hidden': 'true' }), KIND_LABEL[k] || k]),
        el('span', { cls: 'ev-legend-count', text: String(counts[k] || 0) }),
        el('span', { cls: 'ev-legend-desc', text: KIND_DESC[k] || '' })
      ]));
      var id = 'ev-k-' + k;
      boxes.appendChild(el('label', { cls: 'ev-kbox k-' + k, 'for': id }, [
        el('input', { type: 'checkbox', id: id, value: k, checked: 'checked' }),
        el('span', { cls: 'ev-chip-dot', 'aria-hidden': 'true' }),
        (KIND_LABEL[k] || k),
        el('span', { cls: 'ev-kbox-n', text: ' (' + (counts[k] || 0) + ')' })
      ]));
    });
    var note = $('ev-sim-note');
    if (simOk) {
      var cited = Object.keys(usage).filter(function (id) { return factById(id); }).length;
      note.textContent = cited + ' of ' + FACTS.length + ' facts are cited by a walkthrough step (“Used in” links jump there). The rest are tagged “context”.';
    } else {
      note.textContent = 'Walkthrough back-links are unavailable (simulator not loaded).';
    }
  }

  function renderFacts() {
    var byTopic = {};
    FACTS.forEach(function (f) {
      if (!byTopic[f.topic]) { byTopic[f.topic] = []; topics.push(f.topic); }
      byTopic[f.topic].push(f);
    });
    var sel = $('ev-topic');
    var host = $('ev-groups');
    topics.forEach(function (t) {
      sel.appendChild(el('option', { value: t, text: t + ' (' + byTopic[t].length + ')' }));
      var slug = 'topic-' + t.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      var sec = el('section', { cls: 'ev-group', 'data-topic': t, 'aria-labelledby': slug });
      sec.appendChild(el('h3', { cls: 'ev-group-h', id: slug }, [t, el('span', { cls: 'ev-group-n', text: String(byTopic[t].length) })]));
      var grid = el('div', { cls: 'ev-grid' });
      byTopic[t].forEach(function (f) {
        var c = card(f);
        cards.push(c);
        grid.appendChild(c);
      });
      sec.appendChild(grid);
      host.appendChild(sec);
      groups.push(sec);
    });
  }

  function applyFilters() {
    var kinds = {};
    KINDS.forEach(function (k) { var b = $('ev-k-' + k); kinds[k] = !b || b.checked; });
    var topic = $('ev-topic').value;
    var q = $('ev-search').value.trim().toLowerCase();
    var terms = q ? q.split(/\s+/) : [];
    var shown = 0;
    cards.forEach(function (c) {
      var ok = kinds[c.getAttribute('data-kind')] !== false &&
        (!topic || c.getAttribute('data-topic') === topic) &&
        terms.every(function (t) { return c._search.indexOf(t) !== -1 || c.textContent.toLowerCase().includes(t); });
      c.classList.toggle('is-filtered', !ok);
      if (ok) shown++;
    });
    groups.forEach(function (g) {
      var any = g.querySelector('.ev-card:not(.is-filtered)');
      g.classList.toggle('is-filtered', !any);
    });
    $('ev-count').textContent = 'Showing ' + shown + ' of ' + cards.length + ' facts';
    $('ev-empty').hidden = shown !== 0;
  }

  function resetFilters() {
    KINDS.forEach(function (k) { var b = $('ev-k-' + k); if (b) b.checked = true; });
    $('ev-topic').value = '';
    $('ev-search').value = '';
    applyFilters();
  }

  function renderCorrections() {
    var tb = document.querySelector('#ev-corr-table tbody');
    CORRECTIONS.forEach(function (r) {
      tb.appendChild(el('tr', { cls: 'v-' + r[3] }, [
        el('td', { cls: 'ev-sketch', html: r[0] }),
        el('td', { cls: 'ev-reality' }, [
          el('span', { cls: 'ev-verdict v-' + r[3], text: VERDICT[r[3]] }),
          el('span', { html: ' ' + r[1] })
        ]),
        el('td', { cls: 'ev-evid' }, [chipList(r[2])])
      ]));
    });
  }

  function renderAssumptions() {
    var ol = $('ev-ass-list');
    FACTS.filter(function (f) { return f.kind === 'assumption'; }).forEach(function (f) {
      var li = el('li', { cls: 'ev-ass' }, [
        el('div', { cls: 'ev-ass-head' }, [
          el('a', { cls: 'ev-id', href: '#fact-' + f.id, text: f.id }),
          el('strong', { cls: 'ev-ass-val', text: f.value })
        ]),
        el('p', { cls: 'ev-ass-claim', text: f.claim }),
        WHY[f.id] ? el('p', { cls: 'ev-why' }, [el('b', { text: 'Why needed: ' }), WHY[f.id]]) : null,
        (f.from && f.from.length) ? el('div', { cls: 'ev-from' }, [el('span', { cls: 'ev-from-h', text: 'Related evidence' }), chipList(f.from)]) : null
      ]);
      ol.appendChild(li);
    });
  }

  function renderDerived() {
    var tb = document.querySelector('#ev-der-table tbody');
    FACTS.filter(function (f) { return f.kind === 'derived'; }).forEach(function (f) {
      tb.appendChild(el('tr', null, [
        el('th', { scope: 'row' }, [
          el('a', { cls: 'ev-id', href: '#fact-' + f.id, text: f.id }),
          el('span', { cls: 'ev-der-val', text: f.value })
        ]),
        el('td', null, [el('code', { cls: 'ev-formula', text: f.math || '' })]),
        el('td', { cls: 'ev-der-claim', text: f.claim }),
        el('td', null, [chipList(f.from || [])])
      ]));
    });
  }

  function renderSources() {
    var cites = {};
    FACTS.forEach(function (f) { (cites[f.source] || (cites[f.source] = [])).push(f.id); });
    var keys = Object.keys(SOURCES);
    var ext = keys.filter(function (k) { return k !== 'model'; });
    $('ev-src-lead').textContent = ext.length + ' external sources, plus this site’s own model (for derived values and assumptions). Each entry lists the facts that cite it.';
    var ol = $('ev-biblio');
    keys.forEach(function (k) {
      var s = SOURCES[k];
      var ids = cites[k] || [];
      var title = hasUrl(s) ? el('a', { href: s.url, rel: 'noopener', target: '_blank', cls: 'ev-ext', text: s.title }) : document.createTextNode(s.title);
      var meta = [s.publisher, s.rev, s.date].filter(function (x) { return x; }).join(' · ');
      var li = el('li', { cls: 'ev-bib', id: 'src-' + k }, [
        el('div', { cls: 'ev-bib-head' }, [el('cite', { cls: 'ev-bib-title' }, [title]),
          el('span', { cls: 'ev-bib-n', text: ids.length + (ids.length === 1 ? ' fact' : ' facts') })]),
        meta ? el('div', { cls: 'ev-bib-meta', text: meta }) : null,
        s.mirror ? el('div', { cls: 'ev-bib-meta' }, ['Mirror: ', el('a', { href: s.mirror, rel: 'noopener', target: '_blank', cls: 'ev-ext', text: s.mirror })]) : null,
        ids.length ? chipList(ids) : null
      ]);
      ol.appendChild(li);
    });
  }

  /* ---------- deep links (#fact-<id>, ids contain dots) ---------- */
  function focusTarget(smooth) {
    var h = location.hash ? decodeURIComponent(location.hash.slice(1)) : '';
    var prev = document.querySelectorAll('.is-target');
    for (var i = 0; i < prev.length; i++) prev[i].classList.remove('is-target');
    if (!h) return;
    var t = document.getElementById(h);
    if (!t) return;
    if (t.classList.contains('ev-card')) {
      if (t.classList.contains('is-filtered')) resetFilters();
      t.classList.add('is-target');
    }
    try { t.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' }); }
    catch (e) { t.scrollIntoView(true); }
  }

  /* ---------- theme ---------- */
  function initTheme() {
    var btn = $('ev-theme');
    var root = document.documentElement;
    function label() {
      var cur = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      var next = cur === 'dark' ? 'light' : 'dark';
      btn.setAttribute('aria-label', 'Switch to ' + next + ' theme');
      btn.querySelector('.ev-theme-text').textContent = next === 'dark' ? 'Dark' : 'Light';
    }
    btn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('z5-theme', next); } catch (e) {}
      label();
    });
    window.addEventListener('storage', function (e) {
      if (e.key === 'z5-theme' && (e.newValue === 'light' || e.newValue === 'dark')) {
        root.setAttribute('data-theme', e.newValue); label();
      }
    });
    label();
  }

  function init() {
    if (!document.documentElement.getAttribute('data-theme')) {
      document.documentElement.setAttribute('data-theme',
        (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light');
    }
    initTheme();
    buildUsage();
    renderLegend();
    renderFacts();
    renderCorrections();
    renderAssumptions();
    renderDerived();
    renderSources();

    $('ev-filters').addEventListener('change', applyFilters);
    $('ev-search').addEventListener('input', applyFilters);
    $('ev-reset').addEventListener('click', resetFilters);
    applyFilters();

    window.addEventListener('hashchange', function () { focusTarget(true); });
    // Cards are created after load, so the browser's own fragment scroll has nothing to hit yet.
    if (location.hash) {
      focusTarget(false);
      setTimeout(function () { focusTarget(false); }, 60);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
