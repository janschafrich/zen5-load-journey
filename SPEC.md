# zen5-load-journey — SPEC, CONTRACTS & RESUME STATE

Interactive teaching site: how one load (`mov rax, qword ptr [rbx]`) travels through the
memory hierarchy of an AMD Zen 5 (Ryzen 9 9950X) with **cold** caches/TLBs.
Audience: computer-engineering undergraduates. Origin: the user's sketch
`~/nextcloud/notes/0-attachments/memory-hierarchy.drawio.png` and the note
`~/nextcloud/notes/2-wiki/computer-engineering/comp-arch/memory-hierarchy/Virtual Memory.md`.

User choices: location `~/Downloads/zen5-load-journey/`; vanilla HTML/CSS/JS + SVG, no build,
must work from `file://` (classic `<script>` tags, NO ES modules, NO fetch of local files);
layered depth with a "Zen 5 deep dive" toggle; extras = editable VA + "What if?" follow-up loads.
(Not chosen: self-check quizzes, embedding the sketch image.)

## Resume state (update as work progresses)
- [x] Research done. Primary texts cached in `research/` (sog.txt, apm2.txt, hc24.txt, ddr5.txt, z5-*.json perf events).
- [x] `js/facts.js` — evidence DB (Z5.SOURCES, Z5.FACTS, Z5.factById, Z5.KIND_LABEL). **Do not invent facts; cite only these IDs.** New facts may be added only with a real source quote.
- [x] `js/address.js` + `js/sim.js` + `js/selftest.js`  (agent "sim")
- [x] `js/diagram.js`                                   (agent "diagram")
- [x] `index.html` + `js/app.js` + `css/style.css`      (agent "ui")
- [x] `evidence.html` + `js/evidence.js`                (agent "evidence"; shares css/style.css — adds rules in a clearly marked `/* === evidence page === */` section at the END of style.css, or in `css/evidence.css` if style.css does not exist yet → use `css/evidence.css`)
- [x] Integration + verification (headless Firefox screenshots, ?selftest)

## Global namespace
Everything hangs off `window.Z5` (created by facts.js, which loads first).
Script order in index.html: facts.js, address.js, sim.js, diagram.js, app.js, selftest.js.
Script order in evidence.html: facts.js, address.js, sim.js, evidence.js.

## Example & key numbers
- Example VA `0x00007F695875EA48` (canonical user half).
  PML4 idx 0x0FE (254), PDPT 0x1A5 (421), PD 0x0C3 (195), PT 0x15E (350), offset 0xA48,
  L1D set = VA[11:6] = 41, byte-in-line = VA[5:0] = 8.
- 48-bit PA, 4-level paging. L1D 64 sets × 12 ways, tag PA[47:12]. L2 1024 sets × 16 ways,
  index PA[15:6], tag PA[47:16]. L3 32 MiB/CCX 16-way victim. Line 64 B.
- Latency model (all approximate, cite facts): L1 hit 4 cyc (lat.table); L2 hit 14 cyc;
  L3 46 cyc; L2-DTLB lookup ≈ 7 cyc (tlb.l2lat, Zen 4 measured); DRAM round trip ≈ 70 ns
  (dram.lat) per cold access incl. each walk read (a.walklat). Clock 5.0 GHz (a.clock):
  cycles = ns × 5. Cold total ≈ 5 × 70 ns ≈ 350 ns ≈ 1750 cycles (d.cold).
- DDR5 example timing (d.ddr5t): tRCD ≈ 12.9 ns, CL ≈ 12.9 ns, BL16 ≈ 2.9 ns (DDR5-5600 CL36).

## Contract 1 — `js/address.js` → `Z5.addr`
All addresses are BigInt. Pure functions, no DOM.
```
Z5.addr.parseVA(str) -> { ok:true, va:BigInt } | { ok:false, err:string }
    accepts "0x..." or hex without prefix, underscores/spaces ignored; must be canonical
    48-bit (bits 63:47 all 0 or all 1). The UI only allows the user half (bit47=0) → err otherwise
    ("kernel-half addresses need CPL0 — pick a user address").
Z5.addr.slice(va) -> { pml4, pdpt, pd, pt, off, l1set, l1byte, vpn, lineVA }   (Numbers except vpn/lineVA BigInt)
Z5.addr.CR3 -> BigInt  (illustrative PML4 base, 4 KiB aligned, e.g. 0x0001_2345_6000n)
Z5.addr.walk(va) -> {
    levels: [ { level:4|3|2|1, name:'PML4E'|'PDPE'|'PDE'|'PTE', table:'PML4'|'PDPT'|'PD'|'PT',
                tableBase:BigInt, index:Number, entryAddr:BigInt, entryLine:BigInt (entryAddr & ~63),
                entryVal:BigInt (P=1,R/W=1,U/S=1,A=1 + next base or PFN<<12), nextBase:BigInt } x4 ],
    pfn: BigInt, pa: BigInt }
    Deterministic: base of each table = f(path of indices above it) (hash → 4 KiB-aligned PA
    within 0x1_0000_0000..0xF_FFFF_F000, distinct per path). So VAs sharing a 2 MiB region share the
    same PT base; sharing 1 GiB share the PD base. PFN = hash(vpn) (also within that range).
    Example VA must give PFN 0x89ABC → PA 0x89ABCA48 (special-case the hash so the example matches
    STATE above; other VAs just use the hash).
Z5.addr.paFields(pa) -> { l1tag (PA>>12), l1set, l2set (PA[15:6]), l2tag (PA>>16), line (PA & ~63),
                          off (PA[5:0]) }
Z5.addr.hex(big, digits=12) -> "0x0000_7F69_5875_EA48"-style string with '_' every 4 digits
Z5.addr.bits(big, hi, lo) -> Number|BigInt field extraction
Z5.addr.GEOM = { L1D:{sizeB:49152, ways:12, line:64, sets:64}, L2:{sizeB:1048576, ways:16, sets:1024},
                 L3:{sizeB:33554432, ways:16, sets:32768}, DTLB1:96, DTLB2:4096, PDC:64, WALKERS:6,
                 LDQ:64, STQ:104, MAB:124, CLOCK_GHZ:5.0, DRAM_NS:70 }
```

## Contract 2 — `js/sim.js` → `Z5.sim`
A small generic simulator of the modeled hierarchy that *emits narrated steps*.
```
Z5.sim.SCENARIOS = [
  { id:'cold',     label:'Cold load (the full journey)' },
  { id:'sameLine', label:'Again: same cache line (VA + 8)' },
  { id:'nextLine', label:'Next line, same page (VA + 64)' },
  { id:'nextPage', label:'Next 4 KiB page, same 2 MiB region (VA + 4 KiB)' },
  { id:'next2M',   label:'Other 2 MiB region, same 1 GiB (VA + 2 MiB)' } ]
  (offsets flip sign if they would leave the page / region / become non-canonical)
Z5.sim.build(scenarioId, va:BigInt) -> { scenario, loads:[BigInt], steps:[Step], summary:{...} }
   'cold' = one load on an all-invalid machine. Every what-if = cold load first (silently, its final
   state is the starting state), then the second load whose steps are returned.
Z5.sim.CHAPTERS = [
  { id:'tlbmiss', n:1, title:'TLB miss' },
  { id:'walk',    n:2, title:'Table walk: VA → PA' },
  { id:'tlbhit',  n:3, title:'dTLB hit' },
  { id:'miss',    n:4, title:'Cache miss' },
  { id:'dram',    n:5, title:'Load from DRAM' },
  { id:'fill',    n:6, title:'Fill & complete' } ]
   (what-if steps reuse these chapter ids; chapters with no steps are simply skipped)

Step = {
  id: 'cold-07',                 // unique within the scenario
  chapter: 'walk',               // one of CHAPTERS ids
  title: 'Read the PDE',         // short
  event: 'TLB miss'|'Table walk'|'dTLB hit'|'Cache miss'|'DRAM access'|'Fill'|'L1 hit'|'L2 hit'|'PWC hit'|null,
  body:  '<p>HTML…</p>',         // undergrad narrative, 2–5 short paragraphs/bullets, uses <code>, <b>
  deep:  '<p>HTML…</p>' | '',    // extra Zen-5 detail shown only with deep-dive ON
  facts: ['tw.count','tw.pwc'],  // fact IDs (must exist in Z5.FACTS) — shown as evidence chips
  focus: ['mmu.walker','mem.pd'],// unit IDs to highlight (Contract 3 list)
  packets: [ { from:'mmu.walker', to:'l2', kind:'xlat'|'req'|'data'|'fill'|'ctrl', label:'read PDE @0x…' } ],
  addr: { show:'va'|'pa'|'both', fields:['pd'] },   // which register(s) + highlighted fields
         // VA field names: sign,pml4,pdpt,pd,pt,off,l1set,l1byte ; PA field names: pfn,l1tag,l2set,l2tag,l1set,l1byte,off
  walkRow: 0..3 | null,          // highlight row of the walk table (address panel)
  latency: { ns:Number, label:'DRAM read (walk)', approx:true },   // incremental cost of this step (0 allowed)
  cum: { ns:Number, cycles:Number },  // cumulative since load start (sim computes)
  state: Snapshot                 // deep-copied machine state AFTER this step
}

Snapshot = {
  ldq:   [ { id:0, insn:'mov rax,[rbx]', va:'0x…', status:'dispatched'|'waiting-tlb'|'waiting-miss'|'complete' } ],
  dtlb1: [ { vpn:'0x…', pfn:'0x…', size:'4K', fresh:true } ],      // fresh = changed in this step
  dtlb2: [ ... same ... ],
  pdc:   [ { key:'PML4[0x0FE]', val:'→ PDPT @0x…', fresh } ],
  pwc:   [ { kind:'PDPE'|'PDE', key:'…', val:'…', fresh } ],
  walker:{ busy:Boolean, level:4..1|null, of:6 },
  l1d:   { set:41, ways:[ { v:false, tag:null, st:'I', fresh:false } x12 ] },   // only the set of interest
  l2:    { set:809, ways:[ { v, tag, st, what:'data'|'PTE'|…, fresh } x16 ], lines:[{line:'0x…', what:'PDE line'}] },
  l3:    { lines:[] , note:'victim cache — stays empty' },
  mab:   [ { line:'0x…', fresh } ],
  dram:  { lastCmd:null|'ACT'|'RD'|'BL16', row:'…'|null, bank:'BG2/B1'|null },
  rax:   null | '0x…'  (illustrative 8-byte value)
}
Z5.sim.allFactIds() -> Set of fact ids referenced by cold + all what-ifs for the example VA
```
**Cold scenario step list (~21 steps)** — exact titles may vary, content must match:
1 tlbmiss: Dispatch — µop gets an LDQ entry (lsu.ldq, lsu.stq). Instruction `mov rax, qword ptr [rbx]`, rbx = VA.
2 tlbmiss: AGU — VA = rbx ([base] simple mode, lsu.agu, lsu.pipes); canonical check (apm.canon).
3 tlbmiss: Parallel lookup (VIPT): L1 DTLB lookup with VA[47:12] *and* L1D set VA[11:6] read; µtag (deep) predicts miss; STLF check uses VA[11:0] (deep) (l1d.index, d.l1vipt, l1d.utag, lsu.stlf, tlb.l1d).
4 tlbmiss: **TLB miss** — L1 DTLB miss → L2 DTLB (4096, 16-way) miss → page walk requested; load parks in LDQ (tlb.l2d, tw.perf, tlb.l2lat, a.replay). latency ≈ 7 cyc.
5 walk: Walker allocated (1 of 6); PDC & PWC are cold → full 4-level walk starting from CR3 (tw.count, tw.pwc, tw.pdc, apm.cr3, d.walk4, a.state).
6 walk: PML4E read: addr = CR3 + idx×8; misses L2/L3, goes to DRAM (summarise; full DRAM path shown in ch.5) (apm.split, apm.entry8, apm.ptread, a.walkpath, a.walklat). +70 ns
7 walk: PDPE read. +70 ns
8 walk: PDE read. +70 ns
9 walk: PTE read → PFN; permission checks P/U-S/R-W over all 4 levels; A bits already set (apm.pbit, apm.us, apm.abit, a.page, a.cpl3, apm.pagebase). +70 ns
10 walk: Install translation: L1+L2 DTLB, PDPE/PDE → PWC, PML4E → PDC; walker freed (tlb.twolevel, a.tlbfill, apm.tlb).
11 tlbhit: **dTLB hit** — load replayed; L1 DTLB hit → PA = (PFN≪12)|VA[11:0] (apm.pagebase, a.replay). ~1 cyc.
12 miss: **Cache miss** — tag compare PA[47:12] against 12 ways of set 41: all invalid → compulsory miss (d.l1tag, d.l1sets, l1d.geom, apm.resetcache).
13 miss: MAB allocated, line request PA[47:6] to L2 (lsu.mab, lsu.misses, l1d.utagfill, line.64, apm.fill).
14 miss: L2 lookup set PA[15:6] → miss (l2.geom, d.l2sets).
15 miss: L3 + shadow tags lookup → miss; no other L2 in the CCX has it (l3.geom, l3.shadow, l3.victim, d.l3sets).
16 dram: Leave the CCX: XI → IFOP → I/O die CCM → CS (coherence: no other copy) → UMC (xi.name, ifop.bw, plat.ccd, fab.ccmcs, a.fabric, a.single).
17 dram: UMC maps PA → sub-channel/bank/row/col (a.addrmap), bank precharged (a.rowclosed); ACT opens row (tRCD), RD column (CL) (ddr5.act, ddr5.rl, umc.perf, ddr5.banks, d.ddr5t).
18 dram: **DRAM access** — BL16 burst on one 32-bit sub-channel = 64 B line; sequential burst, no claimed CWF (ddr5.sub, ddr5.bl16, ddr5.burst, a.cwf).
19 dram: Return path: UMC → CS → CCM → IFOP (2 × 32 B beats) → XI → L2 (ifop.bw, d.ifop, dram.lat, xi.perf). The ns for the whole data round-trip (70) is booked on steps 16–19 (e.g. 16:+15, 17:+26, 18:+3, 19:+26 — label "approx. split, only total is measured").
20 fill: **Fill** L2 (state E), L3 is *not* filled (victim cache), L2 inclusive of L1 (l3.victim, l3.hc, l2.geom, apm.wb, a.estate).
21 fill: L1D fill — 64 B over the 64 B/clk path into the lowest invalid way of set 41, write tag PA[47:12], valid, µtag updated; MAB freed (l2.bw, l1d.hc, l1d.utagfill, a.repl).
22 fill: Load completes — VA[5:0] selects bytes 8..15 → RAX; LDQ entry freed; summary of total ≈ 350 ns ≈ 1750 cycles vs 4-cycle L1 hit (lsu.ldq, lat.table, d.cold, d.cycles).
**What-ifs** (start from cold final state; generic logic, so any VA works):
- sameLine: L1 DTLB hit, µtag hit, L1 hit 4 cycles (event 'L1 hit'). ~3 steps.
- nextLine: DTLB hit; different L1 set (set+1) → miss; L2/L3 miss → DRAM; fill. Note prefetchers ignored (a.nopf).
- nextPage: L1/L2 DTLB miss → walk: PWC holds the PDE → skip 3 levels; only PTE read; that PTE lives in the same 64 B line as the first PTE iff (pt>>3) equal (d.pteline) → L2 hit (+14 cyc, event 'L2 hit') else DRAM. Data: DRAM miss + fill.
- next2M: PWC holds the PDPE → PDE + PTE reads; PDE line shared iff (pd>>3) equal → L2 hit; PT is a new table → DRAM.

## Contract 3 — `js/diagram.js` → `Z5.diagram`
Inline SVG generated in JS (no external assets). viewBox ~ 1200×700, scales responsively.
```
Z5.diagram.mount(containerEl, { deep:Boolean })   // builds the SVG once
Z5.diagram.render(step, { deep:Boolean, animate:Boolean })  // highlight step.focus, animate step.packets
Z5.diagram.setDeep(Boolean)
Z5.diagram.onUnitClick(fn(unitId))                 // app opens the inspector for that unit
Z5.diagram.UNITS   // [{id, label, parent|null, deep:Boolean, desc}]
```
Unit IDs (fixed — sim and app use these):
```
core.int           Integer core / register file (RAX)
lsu                LSU (group)        lsu.agu  lsu.ldq  lsu.stq  lsu.dtlb1  lsu.utag(deep)  lsu.l1tag  lsu.l1data  lsu.mab
mmu                MMU (group)        mmu.dtlb2  mmu.walker  mmu.pwc(deep)  mmu.pdc(deep)
l2                 L2 cache 1 MiB (core-private)
ccx                CCX (group)        l3  l3.shadow(deep)  ccx.xi(deep)
ifop               Infinity Fabric link CCD↔IOD
iod                I/O die (group)    iod.ccm(deep)  iod.cs(deep)  iod.umc
dimm               DDR5 DIMM (group)  dram.subA  dram.subB(deep)  dram.bank(deep)  dram.rowbuf(deep)
mem                DRAM contents (group): mem.pml4  mem.pdpt  mem.pd  mem.pt  mem.data
```
Layout left→right: [CCD box: core.int + LSU + MMU + L2 | CCX L3] → IFOP → [IOD: CCM→CS→UMC] → [DIMM] with
a "physical memory" strip (mem.*) drawn inside/next to the DIMM showing the 4 page-table pages and the data page.
When deep is OFF, deep units are hidden and any focus/packet endpoint that is a deep unit is mapped to its
nearest visible ancestor (`parent`). Packet kinds have distinct colour + dash pattern + arrowhead/shape
(colour-blind safe): xlat (translation, purple, dashed), req (request, blue, solid), data/fill (data, orange,
thick), ctrl (grey, dotted). Packet animation: a labelled token moving along an orthogonal path between unit
anchors (~700 ms, staggered for multiple packets); honour `prefers-reduced-motion` (no movement, show static
arrows). Focused units: thick outline + glow; non-focused units dimmed slightly. Every unit has <title> for a
tooltip and is keyboard focusable (tabindex=0, role=button, Enter → onUnitClick).
Use CSS classes (`.unit`, `.unit.focus`, `.unit.deep`, `.pkt-xlat` …) and CSS variables defined in style.css
(`--c-xlat --c-req --c-data --c-ctrl --c-unit-bg --c-unit-stroke --c-focus --c-text --c-muted`), so the theme works.

## Contract 4 — UI: `index.html`, `js/app.js`, `css/style.css`
Layout (desktop ≥ 1100 px; stacks on narrow screens):
```
header:  title "Journey of a Load — AMD Zen 5" · scenario <select> (Z5.sim.SCENARIOS) · VA input (+Reset to example)
         · toggle "Zen 5 deep dive" · theme toggle · link "Evidence & sources →" (evidence.html)
chapter bar: 6 chapter pills (number + title), current highlighted, click jumps to first step of chapter
main:    left  = diagram (Z5.diagram)
         right = narrative card: step k/N, event badge, title, body (+deep when on), evidence chips
                 (each chip = fact.value short text + kind colour; click → evidence.html#fact-<id>; hover → quote)
bottom tabs: [Address] VA bit-field bar (63..0 grouped: sign | PML4 9 | PDPT 9 | PD 9 | PT 9 | offset 12, offset
             sub-split into L1 set 6 | byte 6), PA bar (47..0: PFN/L1-tag 36 | set 6 | byte 6, plus L2 set/tag overlay),
             walk table (level, table base, index, entry address, entry value, cache result) — highlight step.addr & walkRow
             [Structures] inspector cards from step.state: L1 DTLB, L2 DTLB, PDC, PWC, walker, L1D set (12 ways),
             L2 set (16 ways) + L2 lines list, L3 (empty – victim), MAB, LDQ; `fresh` entries highlighted
             [Latency] bar/timeline of cumulative ns & cycles per chapter, log-scale comparison L1 4cyc / L2 14 /
             L3 46 / DRAM ~350 / this load; "≈" everywhere, note assumptions a.clock & a.walklat
stepper: ⏮ Prev · ▶ Play/Pause (auto-advance 3.5 s) · Next ⏭ · step slider ; keyboard ←/→, Space, D (deep), Home/End
footer:  assumptions one-liner + link to evidence.
```
- URL hash state: `#s=<scenario>&step=<n>&va=<hex>&deep=0|1` (read on load, written on change).
- Invalid VA → inline error, keep previous VA. After the last cold step show a "What if…?" card with 4 buttons.
- `aria-live="polite"` on the narrative; all controls keyboard reachable; visible focus rings.
- Theme: light/dark via `data-theme` on <html>, default from `prefers-color-scheme`; "blueprint" feel:
  dark navy background with cyan grid in dark mode, off-white paper with light grid in light mode.
  System font stack + monospace for addresses. No external fonts/CDNs.
- `prefers-reduced-motion`: no packet animation, no autoplay transitions.
- `?selftest` in the URL → load results of `Z5.selftest.run()` into a fixed panel (selftest.js renders itself).

## Contract 5 — Evidence page: `evidence.html`, `js/evidence.js`
- Intro: what counts as evidence, legend of kinds (Z5.KIND_LABEL) with the same colours as chips.
- Filter bar: kind checkboxes, topic select, text search. Cards grouped by topic; each card id `fact-<id>`
  (so deep links work and `:target` highlights it): claim, value, kind badge, quote (blockquote), source title/rev/
  date/location, link (and mirror), "derived from" links for derived facts (+ math), "used in" back-links to
  `index.html#s=<scenario>&step=<n>` computed via `Z5.sim.build` for the example VA over all scenarios.
- Section "Sources" — bibliography from Z5.SOURCES with which facts cite each.
- Section "Corrections to the original sketch" (text table): lw r1,r2 → x86 mov; entry addr = base+idx×8 (not +VA bits);
  L3 not filled on DRAM fill (victim); critical-byte-first not documented for DDR5/Zen 5; "fill buffer" = MAB;
  L1D index VA[11:6] & 4 KiB/way (correct in sketch); PA[47:0] correct for 9950X (52 max arch.); walk caches PWC/PDC.
- Section "Assumptions & what is not publicly documented" — list all kind:'assumption' facts.
- Uses css/style.css (shared variables) + optional css/evidence.css.

## Verification checklist
- `?selftest`: example VA slicing (254/421/195/350/0xA48/set 41/byte 8), PA 0x89ABCA48, L2 set 809,
  geometry math (64 sets, 4 KiB/way, 1024 L2 sets), canonical rejection (0x0000800000000000), every fact id
  referenced by every scenario exists, every step.focus/packet unit id exists in Z5.diagram.UNITS (if loaded),
  cold total ≈ 5×70 ns.
- Headless: `firefox --headless --screenshot out.png --window-size=1440,1000 'file:///…/index.html#s=cold&step=7'`.
