/* Address arithmetic for the walkthrough (Contract 1 → Z5.addr).
 * All addresses are BigInt. Pure functions, no DOM.
 * Page-table bases and PFNs are illustrative (fact a.tables): generated deterministically
 * from the VA path so that VAs sharing a 2 MiB region share the PT, 1 GiB the PD, etc. */
window.Z5 = window.Z5 || {};

(function () {
  'use strict';
  var M64 = (BigInt(1) << BigInt(64)) - BigInt(1);
  var B = BigInt;

  function hex(big, digits) {
    if (digits == null) digits = 12;
    var v = typeof big === 'bigint' ? big : B(big);
    var neg = v < B(0);
    if (neg) v = -v;
    var s = v.toString(16).toUpperCase();
    while (s.length < digits) s = '0' + s;
    var out = '';
    for (var i = s.length; i > 0; i -= 4) {
      var part = s.substring(Math.max(0, i - 4), i);
      out = out ? part + '_' + out : part;
    }
    return (neg ? '-' : '') + '0x' + out;
  }

  function bits(big, hi, lo) {
    var v = typeof big === 'bigint' ? big : B(big);
    var w = hi - lo + 1;
    var f = (v >> B(lo)) & ((B(1) << B(w)) - B(1));
    return w <= 32 ? Number(f) : f;
  }

  function parseVA(str) {
    if (str == null) return { ok: false, err: 'Enter a virtual address in hex.' };
    var s = String(str).replace(/[\s_]/g, '');
    if (/^0x/i.test(s)) s = s.substring(2);
    if (!s.length) return { ok: false, err: 'Enter a virtual address in hex.' };
    if (!/^[0-9a-fA-F]+$/.test(s)) return { ok: false, err: 'Only hex digits 0–9, A–F are allowed.' };
    s = s.replace(/^0+(?=.)/, '');
    if (s.length > 16) return { ok: false, err: 'More than 64 bits.' };
    var va = B('0x' + s);
    var top = va >> B(47); // bits 63:47 (17 bits)
    var all1 = (B(1) << B(17)) - B(1);
    if (top === all1) return { ok: false, err: 'kernel-half addresses need CPL0 — pick a user address' };
    if (top !== B(0)) return { ok: false, err: 'Not canonical: bits 63:47 must all equal bit 47 (48-bit VA) — this load would raise #GP.' };
    return { ok: true, va: va };
  }

  function slice(va) {
    return {
      sign: bits(va, 63, 48),
      pml4: bits(va, 47, 39),
      pdpt: bits(va, 38, 30),
      pd: bits(va, 29, 21),
      pt: bits(va, 20, 12),
      off: bits(va, 11, 0),
      l1set: bits(va, 11, 6),
      l1byte: bits(va, 5, 0),
      vpn: (va >> B(12)) & ((B(1) << B(36)) - B(1)),
      lineVA: va & ~B(63)
    };
  }

  function mix(x) {
    x = (x + B('0x9E3779B97F4A7C15')) & M64;
    x = ((x ^ (x >> B(30))) * B('0xBF58476D1CE4E5B9')) & M64;
    x = ((x ^ (x >> B(27))) * B('0x94D049BB133111EB')) & M64;
    return x ^ (x >> B(31));
  }
  // frame numbers 0x100000..0xFFFFFF → PAs 0x1_0000_0000..0xF_FFFF_F000
  function frameOf(seed) { return B('0x100000') + mix(seed) % B('0xF00000'); }

  var CR3 = B('0x123456000');
  var EX_VPN = B('0x7F695875E');
  var EX_PFN = B('0x89ABC');
  var FLAGS = B('0x27'); // P | R/W | U/S | A

  function pfnOf(vpn) {
    if (vpn === EX_VPN) return EX_PFN;
    return frameOf((B(4) << B(60)) | vpn);
  }

  function walk(va) {
    var s = slice(va);
    var i4 = B(s.pml4), i3 = B(s.pdpt), i2 = B(s.pd), i1 = B(s.pt);
    var pdptBase = frameOf((B(1) << B(60)) | i4) << B(12);
    var pdBase = frameOf((B(2) << B(60)) | (i4 << B(9)) | i3) << B(12);
    var ptBase = frameOf((B(3) << B(60)) | (i4 << B(18)) | (i3 << B(9)) | i2) << B(12);
    var pfn = pfnOf(s.vpn);
    var pageBase = pfn << B(12);
    var defs = [
      [4, 'PML4E', 'PML4', CR3, s.pml4, pdptBase],
      [3, 'PDPE', 'PDPT', pdptBase, s.pdpt, pdBase],
      [2, 'PDE', 'PD', pdBase, s.pd, ptBase],
      [1, 'PTE', 'PT', ptBase, s.pt, pageBase]
    ];
    var levels = defs.map(function (d) {
      var ea = d[3] + B(d[4]) * B(8);
      return {
        level: d[0], name: d[1], table: d[2], tableBase: d[3], index: d[4],
        entryAddr: ea, entryLine: ea & ~B(63), entryVal: d[5] | FLAGS, nextBase: d[5]
      };
    });
    return { levels: levels, pfn: pfn, pa: pageBase | B(s.off) };
  }

  function paFields(pa) {
    return {
      pfn: pa >> B(12),
      l1tag: pa >> B(12),
      l1set: bits(pa, 11, 6),
      l1byte: bits(pa, 5, 0),
      l2set: bits(pa, 15, 6),
      l2tag: pa >> B(16),
      line: pa & ~B(63),
      off: bits(pa, 5, 0)
    };
  }

  Z5.addr = {
    parseVA: parseVA,
    slice: slice,
    CR3: CR3,
    walk: walk,
    paFields: paFields,
    hex: hex,
    bits: bits,
    EXAMPLE_VA: B('0x00007F695875EA48'),
    FLAGS: FLAGS,
    GEOM: {
      L1D: { sizeB: 49152, ways: 12, line: 64, sets: 64 },
      L2: { sizeB: 1048576, ways: 16, sets: 1024 },
      L3: { sizeB: 33554432, ways: 16, sets: 32768 },
      DTLB1: 96, DTLB2: 4096, PDC: 64, WALKERS: 6,
      LDQ: 64, STQ: 104, MAB: 124, CLOCK_GHZ: 5.0, DRAM_NS: 70
    }
  };
})();
