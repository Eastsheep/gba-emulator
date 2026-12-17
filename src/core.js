// GBA core: ARM7TDMI interpreter, PPU, APU, DMA, timers, cartridge saves, high-level BIOS.
function createGBA() {
'use strict';
const INF = 0x3fffffff;
// ---------- memory ----------
const bios8 = new Uint8Array(0x4000), bios16 = new Uint16Array(bios8.buffer), bios32 = new Int32Array(bios8.buffer);
const ew8 = new Uint8Array(0x40000), ew16 = new Uint16Array(ew8.buffer), ew32 = new Int32Array(ew8.buffer);
const iw8 = new Uint8Array(0x8000), iw16 = new Uint16Array(iw8.buffer), iw32 = new Int32Array(iw8.buffer);
const pal8 = new Uint8Array(0x400), pal16 = new Uint16Array(pal8.buffer), pal32 = new Int32Array(pal8.buffer);
const vr8 = new Uint8Array(0x18000), vr16 = new Uint16Array(vr8.buffer), vr32 = new Int32Array(vr8.buffer);
const oam8 = new Uint8Array(0x400), oam16 = new Uint16Array(oam8.buffer), oam32 = new Int32Array(oam8.buffer);
const io = new Uint16Array(0x200);
let rom8 = new Uint8Array(4), rom16 = new Uint16Array(rom8.buffer), rom32 = new Int32Array(rom8.buffer), romLen = 0;
// small interrupt dispatcher (own stub, not a Nintendo BIOS image)
bios32[0x04 >> 2] = 0xE1B0F00E | 0;
bios32[0x18 >> 2] = 0xEA000042 | 0;
[0xE92D500F, 0xE3A00301, 0xE28FE000, 0xE510F004, 0xE8BD500F, 0xE25EF004].forEach((v, i) => bios32[(0x128 >> 2) + i] = v | 0);
let biosLatch = 0xE129F000 | 0;

// ---------- CPU state ----------
const R = new Int32Array(16);
let fn = 0, fz = 0, fc = 0, fv = 0, fI = 0, fF = 0, fT = 0, mode = 0x1f;
const b13 = new Int32Array(6), b14 = new Int32Array(6), bS = new Int32Array(6), hiU = new Int32Array(5), hiF = new Int32Array(5);
let npc = 0, cyc = 0, nextEv = 0, halted = 0, irqLine = 0, shC = 0;
let code16 = rom16, code32 = rom32, codeMask = 0x1ffffff, codeRom = 0, fS16 = 1, fS32 = 1, credit = 0;
let prefetch = 0;
const wN16 = new Uint8Array(256).fill(1), wN32 = new Uint8Array(256).fill(1), wS16 = new Uint8Array(256).fill(1), wS32 = new Uint8Array(256).fill(1);
wN16[2] = wS16[2] = 3; wN32[2] = wS32[2] = 6; wN32[5] = wS32[5] = wN32[6] = wS32[6] = 2;

function setWaits() {
  const w = io[0x102], n = [4, 3, 2, 8];
  const set = (r, N, S) => { for (let i = r; i < r + 2; i++) { wN16[i] = 1 + N; wS16[i] = 1 + S; wN32[i] = 2 + N + S; wS32[i] = 2 + 2 * S; } };
  set(8, n[w >> 2 & 3], w & 16 ? 1 : 2); set(10, n[w >> 5 & 3], w & 128 ? 1 : 4); set(12, n[w >> 8 & 3], w & 1024 ? 1 : 8);
  for (const i of [14, 15]) wN16[i] = wS16[i] = wN32[i] = wS32[i] = 1 + n[w & 3];
  prefetch = w >> 14 & 1; setCode();
}
function setCode() {
  const g = npc >>> 24;
  codeRom = 0;
  switch (g) {
    case 0: code16 = bios16; code32 = bios32; codeMask = 0x3fff; break;
    case 2: code16 = ew16; code32 = ew32; codeMask = 0x3ffff; break;
    case 3: code16 = iw16; code32 = iw32; codeMask = 0x7fff; break;
    case 5: code16 = pal16; code32 = pal32; codeMask = 0x3ff; break;
    case 6: code16 = vr16; code32 = vr32; codeMask = 0x1ffff; break;
    case 7: code16 = oam16; code32 = oam32; codeMask = 0x3ff; break;
    case 8: case 9: case 10: case 11: case 12: case 13: code16 = rom16; code32 = rom32; codeMask = 0x1ffffff; codeRom = prefetch; break;
    default: code16 = bios16; code32 = bios32; codeMask = 0x3fff;
  }
  fS16 = wS16[g]; fS32 = wS32[g]; credit = 0;
}
function jump(a) {
  if (fT) { a &= ~1; } else { a &= ~3; }
  if ((a ^ npc) >>> 24 || fS16 === 0) { npc = a; setCode(); } else npc = a;
  const g = a >>> 24; cyc += fT ? wN16[g] + wS16[g] - fS16 + 1 : wN32[g] + wS32[g] - fS32 + 1; credit = 0;
}
const bankOf = m => { switch (m & 31) { case 0x11: return 1; case 0x12: return 2; case 0x13: return 3; case 0x17: return 4; case 0x1b: return 5; } return 0; };
function setMode(m) {
  const o = bankOf(mode), n = bankOf(m); mode = m & 31 | 16;
  if (o === n) return;
  b13[o] = R[13]; b14[o] = R[14];
  if (o === 1) for (let i = 0; i < 5; i++) { hiF[i] = R[8 + i]; R[8 + i] = hiU[i]; }
  if (n === 1) for (let i = 0; i < 5; i++) { hiU[i] = R[8 + i]; R[8 + i] = hiF[i]; }
  R[13] = b13[n]; R[14] = b14[n];
}
const getCPSR = () => (fn << 31 | fz << 30 | fc << 29 | fv << 28 | fI << 7 | fF << 6 | fT << 5 | mode);
function setCPSR(v) { fn = v >>> 31; fz = v >>> 30 & 1; fc = v >>> 29 & 1; fv = v >>> 28 & 1; fI = v >>> 7 & 1; fF = v >>> 6 & 1; fT = v >>> 5 & 1; setMode(v & 31); }
function restoreSPSR() { const b = bankOf(mode); if (b) { if ((R[15] >>> 0) < 0x4000) biosLatch = 0xE55EC002 | 0; setCPSR(bS[b]); } }
function takeIRQ() {
  const s = getCPSR(), ret = npc + 4; setMode(0x12); bS[2] = s; R[14] = ret; fT = 0; fI = 1; biosLatch = 0xE25EF004 | 0; jump(0x18);
}
function updIRQ() { const p = io[0x100] & io[0x101]; irqLine = p && io[0x104] & 1 ? 1 : 0; if (p) halted = 0; }
function irq(bit) { io[0x101] |= 1 << bit; updIRQ(); }

// ---------- bus ----------
function openBus(a) { const g = npc >>> 24; if (fT) { const v = code16[(R[15] & codeMask) >> 1] | 0; return v | v << 16; } return code32[(R[15] & codeMask) >> 2] | 0; }
const vmap = a => { a &= 0x1ffff; return a >= 0x18000 ? a - 0x8000 : a; };
function r32(a) {
  switch (a >>> 24) {
    case 0: if (a < 0x4000) return (R[15] >>> 0) < 0x4000 ? bios32[a >> 2] : biosLatch; return openBus(a);
    case 2: return ew32[(a & 0x3ffff) >> 2];
    case 3: return iw32[(a & 0x7fff) >> 2];
    case 4: return ioR(a & ~3) | ioR(a & ~3 | 2) << 16;
    case 5: return pal32[(a & 0x3ff) >> 2];
    case 6: return vr32[vmap(a) >> 2];
    case 7: return oam32[(a & 0x3ff) >> 2];
    case 8: case 9: case 10: case 11: case 12: case 13: return r16(a & ~3) | r16(a & ~3 | 2) << 16;
    case 14: case 15: return Math.imul(saveR(a), 0x01010101);
  }
  return openBus(a);
}
function r16(a) {
  switch (a >>> 24) {
    case 0: if (a < 0x4000) return (R[15] >>> 0) < 0x4000 ? bios16[a >> 1] : biosLatch >>> ((a & 2) << 3) & 0xffff; return openBus(a) >>> ((a & 2) << 3) & 0xffff;
    case 2: return ew16[(a & 0x3ffff) >> 1];
    case 3: return iw16[(a & 0x7fff) >> 1];
    case 4: return ioR(a & ~1);
    case 5: return pal16[(a & 0x3ff) >> 1];
    case 6: return vr16[vmap(a) >> 1];
    case 7: return oam16[(a & 0x3ff) >> 1];
    case 13: if (saveType === 3 && (romLen <= 0x1000000 || (a & 0xffff00) === 0xffff00)) return eepR();
    case 8: case 9: case 10: case 11: case 12: {
      const o = a & 0x1fffffe;
      if (o < romLen) { if (rtcOn && o >= 0xc4 && o <= 0xc8 && gpioCtl & 1) return gpioR(o); return rom16[o >> 1]; }
      return o >> 1 & 0xffff;
    }
    case 14: case 15: return saveR(a) * 0x101;
  }
  return openBus(a) >>> ((a & 2) << 3) & 0xffff;
}
function r8(a) {
  switch (a >>> 24) {
    case 2: return ew8[a & 0x3ffff];
    case 3: return iw8[a & 0x7fff];
    case 5: return pal8[a & 0x3ff];
    case 6: return vr8[vmap(a)];
    case 7: return oam8[a & 0x3ff];
    case 8: case 9: case 10: case 11: case 12: { const o = a & 0x1ffffff; if (o < romLen && !rtcOn) return rom8[o]; break; }
    case 14: case 15: return saveR(a);
  }
  return r16(a & ~1) >>> ((a & 1) << 3) & 255;
}
function w32(a, v) {
  switch (a >>> 24) {
    case 2: ew32[(a & 0x3ffff) >> 2] = v; return;
    case 3: iw32[(a & 0x7fff) >> 2] = v; return;
    case 4: a &= ~3; ioW(a, v & 0xffff); ioW(a | 2, v >>> 16); return;
    case 5: pal32[(a & 0x3ff) >> 2] = v; return;
    case 6: vr32[vmap(a) >> 2] = v; return;
    case 7: oam32[(a & 0x3ff) >> 2] = v; return;
    case 8: case 9: case 10: case 11: case 12: case 13: w16(a & ~3, v & 0xffff); w16(a & ~3 | 2, v >>> 16); return;
    case 14: case 15: saveW(a, v >>> ((a & 3) << 3) & 255);
  }
}
function w16(a, v) {
  switch (a >>> 24) {
    case 2: ew16[(a & 0x3ffff) >> 1] = v; return;
    case 3: iw16[(a & 0x7fff) >> 1] = v; return;
    case 4: ioW(a & ~1, v & 0xffff); return;
    case 5: pal16[(a & 0x3ff) >> 1] = v; return;
    case 6: vr16[vmap(a) >> 1] = v; return;
    case 7: oam16[(a & 0x3ff) >> 1] = v; return;
    case 8: { const o = a & 0x1fffffe; if (rtcOn && o >= 0xc4 && o <= 0xc8) gpioW(o, v & 0xffff); return; }
    case 13: if (saveType === 3) eepW(v & 1); return;
    case 14: case 15: saveW(a, v >>> ((a & 1) << 3) & 255);
  }
}
function w8(a, v) {
  v &= 255;
  switch (a >>> 24) {
    case 2: ew8[a & 0x3ffff] = v; return;
    case 3: iw8[a & 0x7fff] = v; return;
    case 4: ioW8(a, v); return;
    case 5: pal16[(a & 0x3ff) >> 1] = v * 0x101; return;
    case 6: { const o = vmap(a); if (o < ((io[0] & 7) >= 3 ? 0x14000 : 0x10000)) vr16[o >> 1] = v * 0x101; return; }
    case 14: case 15: saveW(a, v);
  }
}

// ---------- cartridge save ----------
// saveType: 0 none, 1 SRAM, 2 flash, 3 EEPROM
let saveType = 0, save = new Uint8Array(0x20000), saveDirty = 0, flashSize = 0x10000;
let flSt = 0, flMode = 0, flBank = 0, flId = 0;
let eeAddrBits = 0, eeBuf = [], eeOut = -1, eeAddr = 0;
function saveR(a) {
  a &= 0xffff;
  if (saveType === 1) return save[a & 0x7fff];
  if (saveType === 2) { if (flId && a < 2) return flashSize > 0x10000 ? (a ? 0x13 : 0x62) : (a ? 0x1b : 0x32); return save[flBank << 16 | a]; }
  return 255;
}
function saveW(a, v) {
  a &= 0xffff;
  if (saveType === 1) { save[a & 0x7fff] = v; saveDirty = 1; return; }
  if (saveType !== 2) return;
  if (flMode === 0xa0) { save[flBank << 16 | a] &= v; saveDirty = 1; flMode = 0; return; }
  if (flMode === 0xb0) { if (a === 0 && flashSize > 0x10000) flBank = v & 1; flMode = 0; return; }
  if (flSt === 0) { if (a === 0x5555 && v === 0xaa) flSt = 1; else if (v === 0xf0) { flId = 0; flMode = 0; } }
  else if (flSt === 1) flSt = a === 0x2aaa && v === 0x55 ? 2 : 0;
  else {
    flSt = 0;
    if (flMode === 0x80) {
      if (v === 0x10 && a === 0x5555) { save.fill(255, 0, flashSize); saveDirty = 1; }
      else if (v === 0x30) { const s = flBank << 16 | a & 0xf000; save.fill(255, s, s + 0x1000); saveDirty = 1; }
      flMode = 0; return;
    }
    if (a !== 0x5555) return;
    if (v === 0x90) flId = 1; else if (v === 0xf0) { flId = 0; flMode = 0; } else if (v === 0x80 || v === 0xa0 || v === 0xb0) flMode = v;
  }
}
function eepR() {
  if (eeOut < 0) return 1;
  const i = eeOut++; if (eeOut >= 68) eeOut = -1;
  if (i < 4) return 0;
  const b = i - 4; return save[eeAddr * 8 + (b >> 3)] >> (7 - (b & 7)) & 1;
}
function eepW(b) { eeBuf.push(b); if (eeBuf.length > 90) eeBuf.length = 0; }
function eepCommit(count) {
  if (!eeAddrBits) { if (count === 9 || count === 73) eeAddrBits = 6; else if (count === 17 || count === 81) eeAddrBits = 14; else { eeBuf.length = 0; return; } }
  const n = eeAddrBits; let ad = 0;
  for (let i = 0; i < n; i++) ad = ad << 1 | eeBuf[2 + i];
  ad &= n === 6 ? 63 : 1023;
  if (eeBuf[0] === 1 && eeBuf[1] === 1) { eeAddr = ad; eeOut = 0; }
  else if (eeBuf[0] === 1 && eeBuf.length >= n + 66) {
    for (let i = 0; i < 8; i++) { let v = 0; for (let j = 0; j < 8; j++) v = v << 1 | eeBuf[2 + n + i * 8 + j]; save[ad * 8 + i] = v; }
    saveDirty = 1; eeOut = -1;
  }
  eeBuf.length = 0;
}
// ---------- real-time clock on cartridge GPIO ----------
let rtcOn = 0, gpioCtl = 0, gpioDir = 0, gpioPin = 0, rtStep = 0, rtBits = 0, rtN = 0, rtLeft = 0, rtAct = 0, rtCmd = 0, rtRead = 0, rtCtl = 0x40, rtSio = 1;
let rtT = [0, 0, 0, 0, 0, 0, 0];
function gpioR(o) { return o === 0xc4 ? (gpioPin & gpioDir | (rtSio << 1) & ~gpioDir) & 15 : o === 0xc6 ? gpioDir : gpioCtl; }
function gpioW(o, v) {
  if (o === 0xc8) { gpioCtl = v & 1; return; } if (o === 0xc6) { gpioDir = v & 15; return; }
  gpioPin = gpioPin & ~gpioDir | v & gpioDir; const p = gpioPin, sck = p & 1, cs = p & 4;
  if (rtStep === 0) { if ((p & 5) === 1) rtStep = 1; }
  else if (rtStep === 1) { if ((p & 5) === 5) rtStep = 2; else if ((p & 5) !== 1) rtStep = 0; }
  else if (!sck) { rtBits = rtBits & ~(1 << rtN) | (p >> 1 & 1) << rtN; }
  else if (cs) {
    if (!rtAct || !rtRead) { if (++rtN === 8) rtcByte(); }
    else {
      const b = rtCmd === 4 ? rtCtl : rtT[7 - rtLeft]; rtSio = b >> rtN & 1;
      if (++rtN === 8) { rtN = 0; if (--rtLeft <= 0) rtAct = 0; }
    }
  } else { rtN = 0; rtLeft = 0; rtAct = 0; rtStep = sck; rtSio = 1; }
}
function rtcByte() {
  const v = rtBits; rtBits = 0; rtN = 0;
  if (!rtAct) {
    if ((v & 15) !== 6) return;
    rtCmd = v >> 4 & 7; rtRead = v >> 7; rtLeft = [0, 0, 7, 0, 1, 0, 3, 0][rtCmd]; rtAct = rtLeft > 0 ? 1 : 0;
    if (rtCmd === 0) rtCtl = 0;
    if (rtCmd === 2 || rtCmd === 6) { const d = new Date(), b = x => (x / 10 | 0) << 4 | x % 10; rtT = [b(d.getFullYear() % 100), b(d.getMonth() + 1), b(d.getDate()), d.getDay(), b(d.getHours()), b(d.getMinutes()), b(d.getSeconds())]; }
  } else { if (rtCmd === 4) rtCtl = v; if (--rtLeft <= 0) rtAct = 0; }
}

// ---------- timers ----------
const tRel = new Int32Array(4), tVal = new Int32Array(4), tStart = new Int32Array(4), tOvf = new Int32Array(4).fill(INF), tCtl = new Int32Array(4), tSh = [0, 6, 8, 10];
const tNow = i => tOvf[i] < INF ? (tVal[i] + (cyc - tStart[i] >> tSh[tCtl[i] & 3])) & 0xffff : tVal[i] & 0xffff;
function tArm(i, t) { tStart[i] = t; tOvf[i] = t + (0x10000 - tVal[i] << tSh[tCtl[i] & 3]); if (tOvf[i] < nextEv) nextEv = tOvf[i]; }
function tWrite(i, v) {
  const old = tCtl[i]; if (cyc >= tOvf[i]) events();
  tVal[i] = tNow(i); tOvf[i] = INF; tCtl[i] = v & 0xc7;
  if (v & 128) { if (!(old & 128)) tVal[i] = tRel[i]; if (!(v & 4) || i === 0) tArm(i, cyc); }
}
function tOver(i, t) {
  tVal[i] = tRel[i]; if (tOvf[i] < INF) tArm(i, t);
  if (tCtl[i] & 64) irq(3 + i);
  if (i < 2 && io[0x42] & 128) fifoTick(i, t);
  if (i < 3) { const c = tCtl[i + 1]; if ((c & 132) === 132 && ++tVal[i + 1] > 0xffff) tOver(i + 1, t); }
}

// ---------- DMA ----------
const dSrc = new Int32Array(4), dDst = new Int32Array(4);
let dLatch = 0, inDMA = 0;
function dmaCtl(i, v) {
  const b = 0x58 + i * 6, old = io[b + 5]; io[b + 5] = v;
  if (v & 0x8000 && !(old & 0x8000)) {
    dSrc[i] = (io[b] | io[b + 1] << 16) & (i ? 0x0fffffff : 0x07ffffff); dDst[i] = (io[b + 2] | io[b + 3] << 16) & (i === 3 ? 0x0fffffff : 0x07ffffff);
    if (!(v & 0x3000)) dmaRun(i, 0);
  }
}
function dmaRun(i, fifo) {
  const b = 0x58 + i * 6, c = io[b + 5]; let n = io[b + 4] & (i === 3 ? 0xffff : 0x3fff); if (!n) n = i === 3 ? 0x10000 : 0x4000;
  let w = c & 0x400 ? 4 : 2; if (fifo) { n = 4; w = 4; }
  let s = dSrc[i] & -w, d = dDst[i] & -w; const sg = s >>> 24, dg = d >>> 24;
  const sc = c >> 7 & 3, dc = c >> 5 & 3;
  const si = sg >= 8 && sg < 14 ? w : sc === 0 ? w : sc === 1 ? -w : 0, di = fifo ? 0 : dc === 0 || dc === 3 ? w : dc === 1 ? -w : 0;
  const ee = saveType === 3 && dg === 13; if (ee) eeBuf.length = 0;
  inDMA = 1;
  if (w === 4) { for (let k = 0; k < n; k++) { if (s >= 0x2000000) dLatch = r32(s); w32(d, dLatch); s += si; d += di; } cyc += 2 + n * (wS32[sg] + wS32[dg]); }
  else { for (let k = 0; k < n; k++) { if (s >= 0x2000000) { dLatch = r16(s); dLatch |= dLatch << 16; } w16(d, dLatch & 0xffff); s += si; d += di; } cyc += 2 + n * (wS16[sg] + wS16[dg]); }
  inDMA = 0;
  if (ee) eepCommit(n);
  dSrc[i] = s; if (!fifo) dDst[i] = dc === 3 && c & 0x200 ? (io[b + 2] | io[b + 3] << 16) & (i === 3 ? 0x0fffffff : 0x07ffffff) : d;
  if (!(c & 0x200) || !(c & 0x3000)) io[b + 5] &= 0x7fff;
  if (c & 0x4000) irq(8 + i);
}
function dmaTrig(t) { for (let i = 0; i < 4; i++) if ((io[0x5d + i * 6] & 0xb000) === (0x8000 | t << 12)) dmaRun(i, 0); }

// ---------- IO ----------
let keys = 0x3ff, vcount = 0, phase = 0, lineT = 0, lineEv = 1006, frameDone = 0;
let refX2 = 0, refY2 = 0, refX3 = 0, refY3 = 0;
const s28 = v => v << 4 >> 4;
function ioR(a) {
  const o = a & 0xffffff;
  if (o >= 0x400) return (o & 0xffff) === 0x800 ? 0x20 : openBus(a) >>> ((a & 2) << 3) & 0xffff;
  switch (o) {
    case 0x04: return io[2] & 0xfff8 | (vcount >= 160 && vcount < 227 ? 1 : 0) | phase << 1 | (vcount === io[2] >> 8 ? 4 : 0);
    case 0x06: return vcount;
    case 0x84: apuSync(cyc); return io[0x42] & 128 | (ch1.on | ch2.on << 1 | ch3.on << 2 | ch4.on << 3);
    case 0x100: case 0x104: case 0x108: case 0x10c: { const i = o >> 2 & 3; if (cyc >= tOvf[i]) events(); return tNow(i); }
    case 0x130: return keys;
    case 0x60: return io[0x30] & 0x7f; case 0x62: return io[0x31] & 0xffc0; case 0x64: return io[0x32] & 0x4000;
    case 0x68: return io[0x34] & 0xffc0; case 0x6c: return io[0x36] & 0x4000;
    case 0x70: return io[0x38] & 0xe0; case 0x72: return io[0x39] & 0xe000; case 0x74: return io[0x3a] & 0x4000;
    case 0x78: return io[0x3c] & 0xff00; case 0x7c: return io[0x3e] & 0x40ff;
    case 0x80: return io[0x40] & 0xff77; case 0x82: return io[0x41] & 0x770f;
    case 0x66: case 0x6a: case 0x6e: case 0x76: case 0x7a: case 0x7e: case 0x86: case 0x8a: case 0xb8: case 0xc4: case 0xd0: case 0xdc: return 0;
    case 0x08: case 0x0a: return io[o >> 1] & 0xdfff;
    case 0x48: case 0x4a: return io[o >> 1] & 0x3f3f; case 0x50: return io[0x28] & 0x3fff; case 0x52: return io[0x29] & 0x1f1f;
  }
  if (o >= 0x90 && o < 0xa0) return waveRam[(o - 0x90 >> 1) + (io[0x38] & 0x40 ? 0 : 8)];
  if (o >= 0x10 && o < 0x60 || o >= 0xa0 && o < 0xb8 || o >= 0xbc && o < 0xc4 || o >= 0xc8 && o < 0xd0 || o >= 0xd4 && o < 0xdc || o >= 0xe0 && o < 0x100) return openBus(a) >>> ((a & 2) << 3) & 0xffff;
  return io[o >> 1];
}
function ioW8(a, v) {
  const o = a & 0xffffff; if (o >= 0x400) return;
  if (o === 0x301) { halted = 1; return; }
  if (o === 0x202 || o === 0x203) { ioW(a & ~1, o & 1 ? v << 8 : v); return; }
  if (o >= 0xa0 && o < 0xa8) { fifoPush(o >> 2 & 1, v << 24 >> 24); return; }
  if (o >= 0x60 && o < 0xa0) { apuSync(cyc); if (o >= 0x90) { const i = (o - 0x90 >> 1) + (io[0x38] & 0x40 ? 0 : 8); waveRam[i] = o & 1 ? waveRam[i] & 255 | v << 8 : waveRam[i] & 0xff00 | v; return; } }
  const i = o >> 1, cur = i >= 0x80 && i < 0x88 && !(i & 1) ? tRel[i >> 1 & 3] : io[i];
  ioW(a & ~1, o & 1 ? cur & 255 | v << 8 : cur & 0xff00 | v, o & 1 ? 2 : 1);
}
function ioW(a, v, part = 3) {
  const o = a & 0xffffff; if (o >= 0x400) return;
  const i = o >> 1;
  if (o >= 0x60 && o < 0xa8) {
    if (o >= 0xa0) { const f = o >> 2 & 1; fifoPush(f, v << 24 >> 24); fifoPush(f, v << 16 >> 24); return; }
    apuSync(cyc); if (o >= 0x90) { waveRam[(o - 0x90 >> 1) + (io[0x38] & 0x40 ? 0 : 8)] = v; return; }
    if (o < 0x82 && !(io[0x42] & 128) && o !== 0x82) return;
    io[i] = v; apuWrite(o, v, part); return;
  }
  switch (o) {
    case 0x04: io[2] = v & 0xfff8; return;
    case 0x06: case 0x130: return;
    case 0x28: case 0x2a: io[i] = v; refX2 = s28(io[0x14] | io[0x15] << 16); return;
    case 0x2c: case 0x2e: io[i] = v; refY2 = s28(io[0x16] | io[0x17] << 16); return;
    case 0x38: case 0x3a: io[i] = v; refX3 = s28(io[0x1c] | io[0x1d] << 16); return;
    case 0x3c: case 0x3e: io[i] = v; refY3 = s28(io[0x1e] | io[0x1f] << 16); return;
    case 0xba: dmaCtl(0, v & 0xf7e0); return; case 0xc6: dmaCtl(1, v & 0xf7e0); return; case 0xd2: dmaCtl(2, v & 0xf7e0); return; case 0xde: dmaCtl(3, v & 0xffe0); return;
    case 0x100: case 0x104: case 0x108: case 0x10c: tRel[o >> 2 & 3] = v; return;
    case 0x102: case 0x106: case 0x10a: case 0x10e: io[i] = v & 0xc7; tWrite(o >> 2 & 3, v); return;
    case 0x128: io[i] = v & 0x7fff; if ((v & 0x4080) === 0x4080) irq(7); io[i] &= ~0x80; return;
    case 0x200: io[i] = v & 0x3fff; updIRQ(); return;
    case 0x202: io[i] &= ~v; updIRQ(); return;
    case 0x204: io[i] = v & 0x5fff; setWaits(); return;
    case 0x208: io[i] = v & 1; updIRQ(); return;
    case 0x300: io[i] = v & 1; if (part === 3 && v >> 8 === 0 && inHaltW) halted = 1; return;
  }
  io[i] = v;
}
const inHaltW = 0;

// ---------- audio ----------
const waveRam = new Uint16Array(16);
const mk = () => ({ on: 0, per: 0, acc: 0, step: 0, vol: 0, envT: 0, len: 0, lenOn: 0, duty: 0, swT: 0, swOn: 0, f: 0, lfsr: 0 });
let ch1 = mk(), ch2 = mk(), ch3 = mk(), ch4 = mk();
const fifo = [new Int8Array(32), new Int8Array(32)], fR = [0, 0], fN = [0, 0], ds = [0, 0];
let sndT = 0, seqN = 0, seqS = 0;
const AB = 8192, outL = new Float32Array(AB), outR = new Float32Array(AB); let outN = 0;
const DUTY = [1, 3, 15, 252];
function fifoPush(f, v) { if (fN[f] < 32) { fifo[f][(fR[f] + fN[f]) & 31] = v; fN[f]++; } }
function fifoTick(t, time) {
  const c = io[0x41];
  for (let f = 0; f < 2; f++) if ((c >> (10 + f * 4) & 1) === t) {
    if (c >> (8 + f * 4) & 3) apuSync(time);
    if (fN[f]) { ds[f] = fifo[f][fR[f]]; fR[f] = fR[f] + 1 & 31; fN[f]--; }
    if (fN[f] <= 16) for (let i = 1; i < 3; i++) if ((io[0x5d + i * 6] & 0xb000) === 0xb000 && (dDst[i] & 0xffffffc) === 0x40000a0 + f * 4) dmaRun(i, 1);
  }
}
function trigEnv(c, e) { c.vol = e >> 12; c.envT = e >> 8 & 7 || 8; c.on = e & 0xf800 ? 1 : 0; }
function apuWrite(o, v, part) {
  const hi = part & 2;
  switch (o) {
    case 0x62: if (part & 1) ch1.len = 64 - (v & 63); ch1.duty = DUTY[v >> 6 & 3]; if (!(v & 0xf800)) ch1.on = 0; break;
    case 0x64: ch1.f = v & 2047; ch1.per = 2048 - ch1.f << 4; ch1.lenOn = v >> 14 & 1;
      if (hi && v & 0x8000) { trigEnv(ch1, io[0x31]); if (!ch1.len) ch1.len = 64; const s = io[0x30]; ch1.swT = s >> 4 & 7 || 8; ch1.swOn = s & 0x77 ? 1 : 0; if (s & 7 && !(s & 8) && ch1.f + (ch1.f >> (s & 7)) > 2047) ch1.on = 0; } break;
    case 0x68: if (part & 1) ch2.len = 64 - (v & 63); ch2.duty = DUTY[v >> 6 & 3]; if (!(v & 0xf800)) ch2.on = 0; break;
    case 0x6c: ch2.per = 2048 - (v & 2047) << 4; ch2.lenOn = v >> 14 & 1; if (hi && v & 0x8000) { trigEnv(ch2, io[0x34]); if (!ch2.len) ch2.len = 64; } break;
    case 0x70: if (!(v & 128)) ch3.on = 0; break;
    case 0x72: if (part & 1) ch3.len = 256 - (v & 255); break;
    case 0x74: ch3.per = 2048 - (v & 2047) << 3; ch3.lenOn = v >> 14 & 1; if (hi && v & 0x8000) { ch3.on = io[0x38] >> 7 & 1; ch3.step = 0; ch3.acc = 0; if (!ch3.len) ch3.len = 256; } break;
    case 0x78: if (part & 1) ch4.len = 64 - (v & 63); if (!(v & 0xf800)) ch4.on = 0; break;
    case 0x7c: { const r = v & 7; ch4.per = (r ? r * 32 : 16) << (v >> 4 & 15) + 1; ch4.lenOn = v >> 14 & 1; if (hi && v & 0x8000) { trigEnv(ch4, io[0x3c]); if (!ch4.len) ch4.len = 64; ch4.lfsr = v & 8 ? 0x7f : 0x7fff; } break; }
    case 0x82: if (v & 0x800) { fN[0] = fR[0] = 0; } if (v & 0x8000) { fN[1] = fR[1] = 0; } io[0x41] &= 0x770f; break;
    case 0x84: if (!(v & 128)) { ch1.on = ch2.on = ch3.on = ch4.on = 0; for (let i = 0x30; i < 0x41; i++) io[i] = 0; } break;
  }
}
function env(c, e) { if ((e >> 8 & 7) && c.on && --c.envT <= 0) { c.envT = e >> 8 & 7; if (e & 0x800) { if (c.vol < 15) c.vol++; } else if (c.vol > 0) c.vol--; } }
function seq() {
  const s = seqS; seqS = s + 1 & 7;
  if (!(s & 1)) for (const c of [ch1, ch2, ch3, ch4]) if (c.lenOn && c.len > 0 && --c.len === 0) c.on = 0;
  if (s === 7) { env(ch1, io[0x31]); env(ch2, io[0x34]); env(ch4, io[0x3c]); }
  if ((s & 3) === 2 && ch1.swOn && --ch1.swT <= 0) {
    const w = io[0x30]; ch1.swT = w >> 4 & 7 || 8;
    if (w >> 4 & 7) { const d = ch1.f >> (w & 7), f = w & 8 ? ch1.f - d : ch1.f + d; if (f > 2047) ch1.on = 0; else if (w & 7 && f >= 0) { ch1.f = f; ch1.per = 2048 - f << 4; io[0x32] = io[0x32] & ~2047 | f; } }
  }
}
function sq(c) {
  if (!c.on) return 0;
  // average the waveform over the sample to soften aliasing
  let left = 512, s = 0; const p = c.per || 16; if (c.acc >= p) c.acc = 0;
  while (left > 0) { const r = p - c.acc, d = r < left ? r : left; s += (c.duty >> c.step & 1 ? 1 : -1) * d; c.acc += d; left -= d; if (c.acc >= p) { c.acc = 0; c.step = c.step + 1 & 7; } }
  return s / 512 * c.vol;
}
function apuSync(t) {
  while (sndT + 512 <= t) {
    sndT += 512;
    if (++seqN >= 64) { seqN = 0; seq(); }
    if (!(io[0x42] & 128)) { push(0, 0); continue; }
    const a = sq(ch1), b = sq(ch2); let w = 0, n = 0;
    if (ch3.on) {
      const c = io[0x38], two = c & 0x20; ch3.acc += 512; const p = ch3.per || 8, msk = two ? 63 : 31; let cnt = 0;
      do { const st = ch3.step + (c & 0x40 ? 32 : 0) & 63, x = waveRam[st >> 2]; const by = st & 2 ? x >> 8 : x & 255; w += (st & 1 ? by & 15 : by >> 4); cnt++; if (ch3.acc < p) break; ch3.acc -= p; ch3.step = ch3.step + 1 & msk; } while (1);
      w = w / cnt; const v = io[0x39]; w = v & 0x8000 ? w * .75 : [0, 1, .5, .25][v >> 13 & 3] * w; w = w * 2 - (v & 0x8000 ? 11 : [0, 15, 7.5, 3.75][v >> 13 & 3]);
    }
    if (ch4.on) {
      ch4.acc += 512; let cnt = 1; n = ch4.lfsr & 1 ? -1 : 1; const x = io[0x3e] & 8;
      while (ch4.acc >= ch4.per) { ch4.acc -= ch4.per; const l = ch4.lfsr, f = (l ^ l >> 1) & 1; ch4.lfsr = l >> 1 | f << (x ? 6 : 14); n += ch4.lfsr & 1 ? -1 : 1; cnt++; }
      n = n / cnt * ch4.vol;
    }
    const L = io[0x40], H = io[0x41], k = [.25, .5, 1, 1][H & 3] * .5;
    let l = 0, r = 0;
    if (L & 0x1000) l += a; if (L & 0x2000) l += b; if (L & 0x4000) l += w; if (L & 0x8000) l += n;
    if (L & 0x100) r += a; if (L & 0x200) r += b; if (L & 0x400) r += w; if (L & 0x800) r += n;
    l *= ((L >> 4 & 7) + 1) * k; r *= ((L & 7) + 1) * k;
    const A = ds[0] * (H & 4 ? 4 : 2), B = ds[1] * (H & 8 ? 4 : 2);
    if (H & 0x200) l += A; if (H & 0x2000) l += B; if (H & 0x100) r += A; if (H & 0x1000) r += B;
    push(l < -512 ? -1 : l > 511 ? 1 : l / 512, r < -512 ? -1 : r > 511 ? 1 : r / 512);
  }
}
function push(l, r) { if (outN < AB) { outL[outN] = l; outR[outN++] = r; } }

// ---------- video ----------
const fb = new Uint32Array(240 * 160), LUT = new Uint32Array(32768);
for (let i = 0; i < 32768; i++) { const x = v => v << 3 | v >> 2; LUT[i] = (255 << 24 | x(i >> 10) << 16 | x(i >> 5 & 31) << 8 | x(i & 31)) >>> 0; }
const LB = [0, 1, 2, 3].map(() => new Uint16Array(240)), oC = new Uint16Array(240), oP = new Uint8Array(240), oS = new Uint8Array(240), oW = new Uint8Array(240), win = new Uint8Array(240);
function textLine(g, y) {
  const c = io[4 + g], L = LB[g], cb = (c >> 2 & 3) << 14, big = c & 128, sz = c >> 14, mos = c & 64;
  if (mos) y -= y % ((io[0x26] >> 4 & 15) + 1);
  const hx = io[8 + g * 2] & 511, yy = y + io[9 + g * 2] & 511;
  let base = (c >> 8 & 31) << 11; if (sz & 2 && yy & 256) base += sz & 1 ? 0x1000 : 0x800;
  base += (yy >> 3 & 31) << 6; const fy = yy & 7;
  let x = -(hx & 7), tx = hx >> 3;
  for (; x < 240; x += 8, tx++) {
    const e = vr16[((base + ((tx & 31) << 1) + (sz & 1 && tx & 32 ? 0x800 : 0)) & 0xffff) >> 1], ry = e & 0x800 ? 7 - fy : fy, fl = e & 0x400;
    if (big) {
      const p = cb + ((e & 1023) << 6) + (ry << 3); if (p >= 0x10000) { for (let i = 0; i < 8; i++) { const q = x + i; if (q >= 0 && q < 240) L[q] = 0x8000; } continue; }
      for (let i = 0; i < 8; i++) { const q = x + i; if (q >= 0 && q < 240) { const v = vr8[p + (fl ? 7 - i : i)]; L[q] = v ? pal16[v] & 0x7fff : 0x8000; } }
    } else {
      const p = cb + ((e & 1023) << 5) + (ry << 2); const d = p >= 0x10000 ? 0 : vr32[p >> 2], pb = e >> 8 & 0xf0;
      if (x >= 0 && x <= 232) {
        if (d === 0) { L[x] = L[x + 1] = L[x + 2] = L[x + 3] = L[x + 4] = L[x + 5] = L[x + 6] = L[x + 7] = 0x8000; }
        else if (fl) for (let i = 0, s = 28; i < 8; i++, s -= 4) { const v = d >>> s & 15; L[x + i] = v ? pal16[pb | v] & 0x7fff : 0x8000; }
        else for (let i = 0, s = 0; i < 8; i++, s += 4) { const v = d >>> s & 15; L[x + i] = v ? pal16[pb | v] & 0x7fff : 0x8000; }
      } else for (let i = 0; i < 8; i++) { const q = x + i; if (q >= 0 && q < 240) { const v = d >>> ((fl ? 7 - i : i) << 2) & 15; L[q] = v ? pal16[pb | v] & 0x7fff : 0x8000; } }
    }
  }
  if (mos) mosX(L);
}
function mosX(L) { const m = (io[0x26] & 15) + 1; if (m > 1) for (let x = 0; x < 240; x++) L[x] = L[x - x % m]; }
function affLine(g, y, md) {
  const c = io[4 + g], L = LB[g], o = g === 2 ? 0x10 : 0x18, pa = io[o] << 16 >> 16, pc = io[o + 2] << 16 >> 16, pb = io[o + 1] << 16 >> 16, pd = io[o + 3] << 16 >> 16;
  let X = g === 2 ? refX2 : refX3, Y = g === 2 ? refY2 : refY3;
  if (c & 64) { const m = y % ((io[0x26] >> 4 & 15) + 1); X -= pb * m; Y -= pd * m; }
  if (md < 3) {
    const cb = (c >> 2 & 3) << 14, mb = (c >> 8 & 31) << 11, sh = 4 + (c >> 14), size = 8 << sh, wrap = c & 0x2000, mk = size - 1;
    for (let x = 0; x < 240; x++, X += pa, Y += pc) {
      let u = X >> 8, v = Y >> 8; if (wrap) { u &= mk; v &= mk; } else if (u < 0 || v < 0 || u >= size || v >= size) { L[x] = 0x8000; continue; }
      const t = vr8[mb + ((v >> 3) << sh) + (u >> 3) & 0xffff], a = cb + (t << 6) + ((v & 7) << 3) + (u & 7), p = a < 0x10000 ? vr8[a] : 0; L[x] = p ? pal16[p] & 0x7fff : 0x8000;
    }
  } else {
    const W = md === 5 ? 160 : 240, H = md === 5 ? 128 : 160, pg = md > 3 && io[0] & 16 ? 0xa000 : 0;
    for (let x = 0; x < 240; x++, X += pa, Y += pc) {
      const u = X >> 8, v = Y >> 8; if (u < 0 || v < 0 || u >= W || v >= H) { L[x] = 0x8000; continue; }
      if (md === 4) { const p = vr8[pg + v * 240 + u]; L[x] = p ? pal16[p] & 0x7fff : 0x8000; } else L[x] = vr16[(pg >> 1) + v * W + u] & 0x7fff;
    }
  }
  if (c & 64) mosX(L);
}
const OW = [8, 16, 32, 64, 16, 32, 32, 64, 8, 8, 16, 32], OH = [8, 16, 32, 64, 8, 8, 16, 32, 16, 32, 32, 64];
let anyOW = 0;
function objLine(y) {
  oC.fill(0x8000); oP.fill(4); oW.fill(0); oS.fill(0); anyOW = 0;
  const dc = io[0], one = dc & 64, bm = (dc & 7) >= 3;
  let budget = dc & 32 ? 954 : 1210;
  for (let i = 0; i < 512 && budget > 0; i += 4) {
    const a0 = oam16[i], aff = a0 & 0x100; if (!aff && a0 & 0x200) continue;
    const sh = a0 >> 14; if (sh === 3) continue; const gm = a0 >> 10 & 3; if (gm === 3) continue;
    const a1 = oam16[i + 1], k = sh * 4 + (a1 >> 14), w = OW[k], h = OH[k], dbl = aff && a0 & 0x200, bw = dbl ? w * 2 : w, bh = dbl ? h * 2 : h;
    let oy = a0 & 255; if (oy + bh > 256) oy -= 256; let ly = y - oy; if (ly < 0 || ly >= bh) continue;
    const ox = (a1 & 511) << 23 >> 23; budget -= aff ? 10 + bw * 2 : w; if (ox + bw <= 0 || ox >= 240) continue;
    const a2 = oam16[i + 2], big = a0 & 0x2000, pr = a2 >> 10 & 3, pb = big ? 256 : 256 | a2 >> 8 & 0xf0; let tile = a2 & 1023; if (bm && tile < 512) continue;
    const mos = a0 & 0x1000, mx = mos ? (io[0x26] >> 8 & 15) + 1 : 1; if (mos) { ly -= y % ((io[0x26] >> 12) + 1); if (ly < 0) ly = 0; }
    const stride = one ? (big ? w >> 2 : w >> 3) : 32;
    let U = 0, V2 = 0, du = 256, dv = 0;
    if (aff) {
      const m = (a1 >> 9 & 31) * 16; du = oam16[m + 3] << 16 >> 16; const dmx = oam16[m + 7] << 16 >> 16; dv = oam16[m + 11] << 16 >> 16; const dmy = oam16[m + 15] << 16 >> 16;
      const ry = ly - (bh >> 1), rx = -(bw >> 1); U = (w << 7) + du * rx + dmx * ry; V2 = (h << 7) + dv * rx + dmy * ry;
    } else { if (a1 & 0x2000) ly = h - 1 - ly; V2 = ly << 8; if (a1 & 0x1000) { U = w - 1 << 8; du = -256; } }
    for (let x = 0; x < bw; x++, U += du, V2 += dv) {
      const q = ox + x; if (q < 0 || q >= 240) continue;
      let u = U >> 8, v = V2 >> 8; if (mx > 1) { const back = q % mx; u = U - du * Math.min(back, x) >> 8; v = V2 - dv * Math.min(back, x) >> 8; }
      if (u < 0 || v < 0 || u >= w || v >= h) continue;
      if (oP[q] <= pr && gm !== 2) continue;
      let p;
      if (big) { const tc = (u >> 3) << 1, tr = tile + (v >> 3) * stride, a = 0x10000 + ((one ? tr + tc & 1023 : tr & 992 | tr + tc & 31) << 5) + ((v & 7) << 3) + (u & 7); p = vr8[a < 0x18000 ? a : a - 0x8000]; }
      else { const tc = u >> 3, tr = tile + (v >> 3) * stride, a = 0x10000 + ((one ? tr + tc & 1023 : tr & 992 | tr + tc & 31) << 5) + ((v & 7) << 2) + ((u & 7) >> 1); p = vr8[a]; p = u & 1 ? p >> 4 : p & 15; }
      if (!p) continue;
      if (gm === 2) { oW[q] = 1; anyOW = 1; continue; }
      oC[q] = pal16[pb | p] & 0x7fff; oP[q] = pr; oS[q] = gm;
    }
  }
}
const ord = [0, 0, 0, 0], prio = [0, 0, 0, 0];
function winRange(r, v) { let a = r >> 8, b = r & 255; if (b > 240 || a > b) b = 240; for (let x = a; x < b; x++) win[x] = v; }
const inV = (r, y) => { const a = r >> 8; let b = r & 255; if (b > 160 || a > b) b = 160; return y >= a && y < b; };
function drawLine(y) {
  const dc = io[0], md = dc & 7, o0 = y * 240;
  if (dc & 128) { fb.fill(0xffffffff, o0, o0 + 240); return; }
  let en = dc >> 8 & 15; if (md === 1) en &= 7; else if (md === 2) en &= 12; else if (md >= 3) en &= 4;
  let nb = 0;
  for (let p = 0; p < 4; p++) for (let g = 0; g < 4; g++) if (en >> g & 1 && (io[4 + g] & 3) === p) { ord[nb] = g; prio[nb++] = p; }
  for (let g = 0; g < 4; g++) if (en >> g & 1) { if (md === 0 || md === 1 && g < 2) textLine(g, y); else affLine(g, y, md); }
  const ob = dc & 0x1000; if (ob) objLine(y);
  const wn = dc >> 13;
  if (wn) { const wo = io[0x25]; win.fill(wo & 63); if (wn & 4 && ob && anyOW) { const v = wo >> 8 & 63; for (let x = 0; x < 240; x++) if (oW[x]) win[x] = v; } if (wn & 2 && inV(io[0x23], y)) winRange(io[0x21], io[0x24] >> 8 & 63); if (wn & 1 && inV(io[0x22], y)) winRange(io[0x20], io[0x24] & 63); }
  else win.fill(63);
  const bl = io[0x28], bm = bl >> 6 & 3, t1 = bl & 63, t2 = bl >> 8 & 63, eva = Math.min(16, io[0x29] & 31), evb = Math.min(16, io[0x29] >> 8 & 31), evy = Math.min(16, io[0x2a] & 31), bd = pal16[0] & 0x7fff;
  for (let x = 0; x < 240; x++) {
    const w = win[x]; let o = ob && w & 16 ? oP[x] : 4, c1 = -1, l1 = 32, c2 = bd, l2 = 32;
    for (let k = 0; k < nb; k++) {
      if (o <= prio[k]) { o = 4; if (c1 < 0) { c1 = oC[x]; l1 = 16; } else { c2 = oC[x]; l2 = 16; break; } }
      const g = ord[k]; if (w >> g & 1) { const c = LB[g][x]; if (c < 0x8000) { if (c1 < 0) { c1 = c; l1 = 1 << g; } else { c2 = c; l2 = 1 << g; break; } } }
    }
    if (o < 4) { if (c1 < 0) { c1 = oC[x]; l1 = 16; } else if (l2 === 32) { c2 = oC[x]; l2 = 16; } }
    if (c1 < 0) { c1 = bd; l2 = 0; }
    const semi = l1 === 16 && oS[x] === 1;
    if (semi && t2 & l2 || bm === 1 && w & 32 && t1 & l1 && t2 & l2) {
      let r = (c1 & 31) * eva + (c2 & 31) * evb >> 4, g = (c1 >> 5 & 31) * eva + (c2 >> 5 & 31) * evb >> 4, b = (c1 >> 10) * eva + (c2 >> 10) * evb >> 4;
      c1 = (r > 31 ? 31 : r) | (g > 31 ? 31 : g) << 5 | (b > 31 ? 31 : b) << 10;
    } else if (bm > 1 && w & 32 && t1 & l1) {
      let r = c1 & 31, g = c1 >> 5 & 31, b = c1 >> 10;
      if (bm === 2) { r += (31 - r) * evy >> 4; g += (31 - g) * evy >> 4; b += (31 - b) * evy >> 4; } else { r -= r * evy >> 4; g -= g * evy >> 4; b -= b * evy >> 4; }
      c1 = r | g << 5 | b << 10;
    }
    fb[o0 + x] = LUT[c1];
  }
}

// ---------- scheduler ----------
let skipDraw = 0;
function calcNext() { let n = lineEv; for (let i = 0; i < 4; i++) if (tOvf[i] < n) n = tOvf[i]; nextEv = n; }
function events() {
  for (;;) {
    let n = lineEv, k = -1; for (let i = 0; i < 4; i++) if (tOvf[i] < n) { n = tOvf[i]; k = i; }
    if (n > cyc) { nextEv = n; return; }
    if (k >= 0) { tOver(k, n); continue; }
    if (phase === 0) {
      phase = 1; lineEv = lineT + 1232;
      if (vcount < 160) {
        if (!skipDraw) drawLine(vcount);
        refX2 += io[0x11] << 16 >> 16; refY2 += io[0x13] << 16 >> 16; refX3 += io[0x19] << 16 >> 16; refY3 += io[0x1b] << 16 >> 16;
        dmaTrig(2);
      }
      if (vcount >= 2 && vcount < 162 && (io[0x6f] & 0xb000) === 0xb000) { dmaRun(3, 0); if (vcount === 161) io[0x6f] &= 0x7fff; }
      if (io[2] & 16) irq(1);
    } else {
      phase = 0; lineT += 1232; lineEv = lineT + 1006; if (++vcount === 228) vcount = 0;
      if (vcount === 160) {
        frameDone = 1; if (io[2] & 8) irq(0); dmaTrig(1);
        refX2 = s28(io[0x14] | io[0x15] << 16); refY2 = s28(io[0x16] | io[0x17] << 16); refX3 = s28(io[0x1c] | io[0x1d] << 16); refY3 = s28(io[0x1e] | io[0x1f] << 16);
      }
      if (io[2] & 32 && vcount === io[2] >> 8) irq(2);
    }
  }
}
function runFrame(noDraw) {
  skipDraw = noDraw ? 1 : 0; frameDone = 0;
  while (!frameDone) {
    if (halted) { if (cyc < nextEv) cyc = nextEv; }
    else while (cyc < nextEv && !halted) {
      if (irqLine && !fI) takeIRQ();
      if (fT) {
        const p = npc, op = code16[(p & codeMask) >> 1] | 0; R[15] = p + 4; npc = p + 2;
        if (codeRom) { let c = fS16; if (credit > 0) { const d = credit < c - 1 ? credit : c - 1; c -= d; credit -= d; } cyc += c; const t = cyc; TT[op >>> 6](op); credit += cyc - t; if (credit > 16) credit = 16; }
        else { cyc += fS16; TT[op >>> 6](op); }
      } else {
        const p = npc, op = code32[(p & codeMask) >> 2] | 0; R[15] = p + 8; npc = p + 4; cyc += fS32;
        if (op >>> 28 === 14 || cond(op >>> 28)) AT[op >>> 16 & 0xff0 | op >>> 4 & 15](op);
      }
    }
    if (cyc >= nextEv) events();
  }
  apuSync(cyc);
  const b = cyc; cyc = 0; lineT -= b; lineEv -= b; sndT -= b; for (let i = 0; i < 4; i++) { tStart[i] -= b; if (tOvf[i] < INF) tOvf[i] -= b; }
  // keep long-running timer start stamps small
  calcNext();
}
function cond(c) {
  switch (c) {
    case 0: return fz; case 1: return !fz; case 2: return fc; case 3: return !fc; case 4: return fn; case 5: return !fn; case 6: return fv; case 7: return !fv;
    case 8: return fc && !fz; case 9: return !fc || fz; case 10: return fn === fv; case 11: return fn !== fv; case 12: return !fz && fn === fv; case 13: return fz || fn !== fv; case 14: return true;
  } return false;
}

// ---------- ALU helpers ----------
function shImm(t, v, s) {
  switch (t) {
    case 0: if (!s) { shC = fc; return v; } shC = v >>> 32 - s & 1; return v << s;
    case 1: if (!s) { shC = v >>> 31; return 0; } shC = v >>> s - 1 & 1; return v >>> s | 0;
    case 2: if (!s) { shC = v >>> 31; return v >> 31; } shC = v >>> s - 1 & 1; return v >> s;
  }
  if (!s) { shC = v & 1; return v >>> 1 | fc << 31; } shC = v >>> s - 1 & 1; return v >>> s | v << 32 - s;
}
function shReg(t, v, s) {
  if (!s) { shC = fc; return v; }
  switch (t) {
    case 0: if (s < 32) { shC = v >>> 32 - s & 1; return v << s; } shC = s === 32 ? v & 1 : 0; return 0;
    case 1: if (s < 32) { shC = v >>> s - 1 & 1; return v >>> s | 0; } shC = s === 32 ? v >>> 31 : 0; return 0;
    case 2: if (s < 32) { shC = v >>> s - 1 & 1; return v >> s; } shC = v >>> 31; return v >> 31;
  }
  s &= 31; if (!s) { shC = v >>> 31; return v; } shC = v >>> s - 1 & 1; return v >>> s | v << 32 - s;
}
function addF(a, b) { const r = a + b | 0; fn = r >>> 31; fz = r === 0 ? 1 : 0; fc = r >>> 0 < a >>> 0 ? 1 : 0; fv = ((a ^ r) & (b ^ r)) >>> 31; return r; }
function adcF(a, b) { const t = (a >>> 0) + (b >>> 0) + fc, r = t | 0; fn = r >>> 31; fz = r === 0 ? 1 : 0; fc = t > 0xffffffff ? 1 : 0; fv = ((a ^ r) & (b ^ r)) >>> 31; return r; }
function subF(a, b) { const r = a - b | 0; fn = r >>> 31; fz = r === 0 ? 1 : 0; fc = a >>> 0 >= b >>> 0 ? 1 : 0; fv = ((a ^ b) & (a ^ r)) >>> 31; return r; }
const sbcF = (a, b) => adcF(a, ~b);
function logF(r) { fn = r >>> 31; fz = r === 0 ? 1 : 0; return r; }
function mulC(v) { if (v < 0) v = ~v; return v < 256 ? 1 : v < 65536 ? 2 : v < 0x1000000 ? 3 : 4; }

// ---------- ARM ----------
function aDP(op) {
  const rn = op >>> 16 & 15, rd = op >>> 12 & 15; let a, b;
  if (op & 0x2000000) { const r = op >>> 7 & 30, im = op & 255; a = R[rn]; if (r) { b = im >>> r | im << 32 - r; shC = b >>> 31; } else { b = im; shC = fc; } }
  else { const m = op & 15; let v = R[m]; a = R[rn]; if (op & 16) { cyc++; if (m === 15) v = v + 4 | 0; if (rn === 15) a = a + 4 | 0; b = shReg(op >>> 5 & 3, v, R[op >>> 8 & 15] & 255); } else b = shImm(op >>> 5 & 3, v, op >>> 7 & 31); }
  const S = op & 0x100000, k = op >>> 21 & 15; let r = 0;
  if (S && rd !== 15) {
    switch (k) {
      case 0: r = logF(a & b); fc = shC; break; case 1: r = logF(a ^ b); fc = shC; break;
      case 2: r = subF(a, b); break; case 3: r = subF(b, a); break; case 4: r = addF(a, b); break; case 5: r = adcF(a, b); break; case 6: r = sbcF(a, b); break; case 7: r = sbcF(b, a); break;
      case 8: logF(a & b); fc = shC; return; case 9: logF(a ^ b); fc = shC; return; case 10: subF(a, b); return; case 11: addF(a, b); return;
      case 12: r = logF(a | b); fc = shC; break; case 13: r = logF(b); fc = shC; break; case 14: r = logF(a & ~b); fc = shC; break; case 15: r = logF(~b); fc = shC; break;
    }
    R[rd] = r; return;
  }
  switch (k) {
    case 0: r = a & b; break; case 1: r = a ^ b; break; case 2: r = a - b; break; case 3: r = b - a; break; case 4: r = a + b; break; case 5: r = a + b + fc; break;
    case 6: r = a - b + fc - 1; break; case 7: r = b - a + fc - 1; break; case 12: r = a | b; break; case 13: r = b; break; case 14: r = a & ~b; break; case 15: r = ~b; break;
    default: // compare with Rd = 15
      if (k === 8) logF(a & b); else if (k === 9) logF(a ^ b); else if (k === 10) subF(a, b); else addF(a, b); if (k < 10) fc = shC; restoreSPSR(); return;
  }
  if (rd === 15) { if (S) restoreSPSR(); jump(r); } else R[rd] = r;
}
function aMRS(op) { R[op >>> 12 & 15] = op & 0x400000 ? (bankOf(mode) ? bS[bankOf(mode)] : getCPSR()) : getCPSR(); }
function aMSR(op) {
  let v; if (op & 0x2000000) { const r = op >>> 7 & 30, im = op & 255; v = r ? im >>> r | im << 32 - r : im; } else v = R[op & 15];
  let m = (op & 0x10000 ? 255 : 0) | (op & 0x80000 ? 0xff000000 : 0);
  if (op & 0x400000) { const b = bankOf(mode); if (b) bS[b] = bS[b] & ~m | v & m; } else { if (mode === 16) m &= 0xff000000; const t = fT; setCPSR(getCPSR() & ~m | v & m); fT = t; }
}
function aBX(op) { const v = R[op & 15]; fT = v & 1; jump(v); }
function aB(op) { if (op & 0x1000000) R[14] = npc; jump(R[15] + (op << 8 >> 6)); }
function aMUL(op) { const s = R[op >>> 8 & 15]; let r = Math.imul(R[op & 15], s); cyc += mulC(s); if (op & 0x200000) { r = r + R[op >>> 12 & 15] | 0; cyc++; } R[op >>> 16 & 15] = r; if (op & 0x100000) logF(r); }
function aMULL(op) {
  const a = R[op & 15], b = R[op >>> 8 & 15], lo = op >>> 12 & 15, hi = op >>> 16 & 15; cyc += mulC(b) + 1;
  const al = a & 0xffff, ah = a >>> 16, bl = b & 0xffff, bh = b >>> 16, t = al * bl, u = ah * bl + (t / 65536 >>> 0), w = al * bh + u % 65536;
  let L = Math.imul(a, b), H = ah * bh + Math.floor(u / 65536) + Math.floor(w / 65536) | 0;
  if (op & 0x400000) { if (a < 0) H = H - b | 0; if (b < 0) H = H - a | 0; }
  if (op & 0x200000) { const s = (L >>> 0) + (R[lo] >>> 0); H = H + R[hi] + (s > 0xffffffff ? 1 : 0) | 0; L = s | 0; cyc++; }
  R[lo] = L; R[hi] = H; if (op & 0x100000) { fn = H >>> 31; fz = (L | H) === 0 ? 1 : 0; }
}
const ld32 = a => { const g = a >>> 24; cyc += wN32[g] + 1; const v = g === 3 ? iw32[(a & 0x7fff) >> 2] : g === 2 ? ew32[(a & 0x3ffff) >> 2] : r32(a), s = (a & 3) << 3; return s ? v >>> s | v << 32 - s : v; };
const ld16 = a => { cyc += wN16[a >>> 24] + 1; const v = r16(a); return a & 1 ? v >>> 8 | v << 24 : v; };
const ld8 = a => { cyc += wN16[a >>> 24] + 1; return r8(a); };
const lds16 = a => { cyc += wN16[a >>> 24] + 1; return a & 1 ? r8(a) << 24 >> 24 : r16(a) << 16 >> 16; };
const st32 = (a, v) => { cyc += wN32[a >>> 24]; w32(a, v); };
const st16 = (a, v) => { cyc += wN16[a >>> 24]; w16(a, v); };
const st8 = (a, v) => { cyc += wN16[a >>> 24]; w8(a, v); };
function aSWP(op) { const a = R[op >>> 16 & 15] >>> 0, s = R[op & 15]; let v; if (op & 0x400000) { v = ld8(a); st8(a, s); } else { v = ld32(a); st32(a, s); } R[op >>> 12 & 15] = v; }
function aLS(op) {
  const rn = op >>> 16 & 15, rd = op >>> 12 & 15; let o = op & 0x2000000 ? shImm(op >>> 5 & 3, R[op & 15], op >>> 7 & 31) : op & 4095;
  const b = R[rn], u = op & 0x800000 ? b + o : b - o, a = (op & 0x1000000 ? u : b) >>> 0, wb = !(op & 0x1000000) || op & 0x200000;
  if (op & 0x100000) { const v = op & 0x400000 ? ld8(a) : ld32(a); if (wb) R[rn] = u; if (rd === 15) jump(v); else R[rd] = v; }
  else { let v = R[rd]; if (rd === 15) v += 4; if (op & 0x400000) st8(a, v); else st32(a, v); if (wb) R[rn] = u; }
}
function aLSH(op) {
  const rn = op >>> 16 & 15, rd = op >>> 12 & 15, o = op & 0x400000 ? op >>> 4 & 0xf0 | op & 15 : R[op & 15];
  const b = R[rn], u = op & 0x800000 ? b + o : b - o, a = (op & 0x1000000 ? u : b) >>> 0, wb = !(op & 0x1000000) || op & 0x200000, k = op >>> 5 & 3;
  if (op & 0x100000) { const v = k === 1 ? ld16(a) : k === 2 ? ld8(a) << 24 >> 24 : lds16(a); if (wb) R[rn] = u; if (rd === 15) jump(v); else R[rd] = v; }
  else { let v = R[rd]; if (rd === 15) v += 4; if (k === 1) st16(a, v); if (wb) R[rn] = u; }
}
function aLDM(op) {
  const rn = op >>> 16 & 15, L = op & 0x100000, W = op & 0x200000; let P = op >>> 24 & 1, l = op & 0xffff, n = 0; const U = op & 0x800000, base = R[rn];
  for (let t = l; t; t &= t - 1) n++;
  let empty = 0; if (!l) { l = 0x8000; n = 16; empty = 1; }
  let a = U ? base : base - n * 4; const end = U ? base + n * 4 : a; if (!U) P ^= 1;
  const usr = op & 0x400000 && !(L && l & 0x8000), om = mode; if (usr) setMode(0x1f);
  const g = a >>> 24; cyc += wN32[g] - wS32[g] + (L ? 1 : 0); let first = 1;
  if (L && W) { if (usr) { setMode(om); R[rn] = end; setMode(0x1f); } else R[rn] = end; }
  let toPC = 0, pcv = 0;
  for (let i = 0; i < 16; i++) if (l >> i & 1) {
    if (P) a += 4; const ad = a >>> 0 & ~3; cyc += wS32[g];
    if (L) { const v = r32(ad >>> 0); if (i === 15) { toPC = 1; pcv = v; } else R[i] = v; }
    else { let v = R[i]; if (i === 15) v += 4; w32(ad >>> 0, v); if (first && W) { if (usr) { setMode(om); R[rn] = end; setMode(0x1f); } else R[rn] = end; } }
    first = 0; if (!P) a += 4;
  }
  if (usr) setMode(om);
  if (toPC) { if (op & 0x400000) restoreSPSR(); jump(pcv); }
}
function aUND() { const s = getCPSR(), r = npc; setMode(0x1b); bS[5] = s; R[14] = r; fT = 0; fI = 1; jump(4); }
function aSWI(op) { swi(op >>> 16 & 255); }
const AT = new Array(4096);
for (let i = 0; i < 4096; i++) {
  const h = i >> 4, l = i & 15; let f = aUND;
  if (h < 0x40) {
    if (h < 0x20 && l === 9) f = h < 4 ? aMUL : h >= 8 && h < 16 ? aMULL : (h & 0xfb) === 0x10 ? aSWP : aUND;
    else if (h < 0x20 && (l & 9) === 9) f = aLSH;
    else if ((h & 0x19) === 0x10) { if (i === 0x121) f = aBX; else if (h & 2) f = aMSR; else f = h & 0x20 ? aUND : aMRS; }
    else f = aDP;
  } else if (h < 0x80) f = (h & 0x20) && l & 1 ? aUND : aLS; else if (h < 0xa0) f = aLDM; else if (h < 0xc0) f = aB; else if (h >= 0xf0) f = aSWI;
  AT[i] = f;
}

// ---------- THUMB ----------
const TT = new Array(1024);
const T = (from, to, f) => { for (let i = from >> 6; i <= to >> 6; i++) TT[i] = f; };
T(0, 0xffff, () => { });
T(0x0000, 0x07ff, op => { const v = R[op >> 3 & 7], s = op >> 6 & 31; if (s) { fc = v >>> 32 - s & 1; } R[op & 7] = logF(v << s); });
T(0x0800, 0x0fff, op => { const v = R[op >> 3 & 7], s = op >> 6 & 31; if (s) { fc = v >>> s - 1 & 1; R[op & 7] = logF(v >>> s | 0); } else { fc = v >>> 31; R[op & 7] = logF(0); } });
T(0x1000, 0x17ff, op => { const v = R[op >> 3 & 7], s = op >> 6 & 31; if (s) { fc = v >>> s - 1 & 1; R[op & 7] = logF(v >> s); } else { fc = v >>> 31; R[op & 7] = logF(v >> 31); } });
T(0x1800, 0x19ff, op => { R[op & 7] = addF(R[op >> 3 & 7], R[op >> 6 & 7]); });
T(0x1a00, 0x1bff, op => { R[op & 7] = subF(R[op >> 3 & 7], R[op >> 6 & 7]); });
T(0x1c00, 0x1dff, op => { R[op & 7] = addF(R[op >> 3 & 7], op >> 6 & 7); });
T(0x1e00, 0x1fff, op => { R[op & 7] = subF(R[op >> 3 & 7], op >> 6 & 7); });
T(0x2000, 0x27ff, op => { R[op >> 8 & 7] = logF(op & 255); });
T(0x2800, 0x2fff, op => { subF(R[op >> 8 & 7], op & 255); });
T(0x3000, 0x37ff, op => { const d = op >> 8 & 7; R[d] = addF(R[d], op & 255); });
T(0x3800, 0x3fff, op => { const d = op >> 8 & 7; R[d] = subF(R[d], op & 255); });
[
  (d, a, b) => { R[d] = logF(a & b); }, (d, a, b) => { R[d] = logF(a ^ b); },
  (d, a, b) => { cyc++; const r = shReg(0, a, b & 255); fc = shC; R[d] = logF(r); }, (d, a, b) => { cyc++; const r = shReg(1, a, b & 255); fc = shC; R[d] = logF(r); }, (d, a, b) => { cyc++; const r = shReg(2, a, b & 255); fc = shC; R[d] = logF(r); },
  (d, a, b) => { R[d] = adcF(a, b); }, (d, a, b) => { R[d] = sbcF(a, b); }, (d, a, b) => { cyc++; const r = shReg(3, a, b & 255); fc = shC; R[d] = logF(r); },
  (d, a, b) => { logF(a & b); }, (d, a, b) => { R[d] = subF(0, b); }, (d, a, b) => { subF(a, b); }, (d, a, b) => { addF(a, b); },
  (d, a, b) => { R[d] = logF(a | b); }, (d, a, b) => { cyc += mulC(a); R[d] = logF(Math.imul(a, b)); }, (d, a, b) => { R[d] = logF(a & ~b); }, (d, a, b) => { R[d] = logF(~b); }
].forEach((f, i) => { TT[0x4000 + (i << 6) >> 6] = op => f(op & 7, R[op & 7], R[op >> 3 & 7]); });
T(0x4400, 0x44ff, op => { const d = op & 7 | op >> 4 & 8, r = R[d] + R[op >> 3 & 15]; if (d === 15) jump(r); else R[d] = r; });
T(0x4500, 0x45ff, op => { subF(R[op & 7 | op >> 4 & 8], R[op >> 3 & 15]); });
T(0x4600, 0x46ff, op => { const d = op & 7 | op >> 4 & 8, r = R[op >> 3 & 15]; if (d === 15) jump(r); else R[d] = r; });
T(0x4700, 0x47ff, op => { const v = R[op >> 3 & 15]; fT = v & 1; jump(v); });
T(0x4800, 0x4fff, op => { R[op >> 8 & 7] = ld32((R[15] & ~2) + ((op & 255) << 2) >>> 0); });
const tra = op => R[op >> 3 & 7] + R[op >> 6 & 7] >>> 0;
T(0x5000, 0x51ff, op => st32(tra(op), R[op & 7])); T(0x5200, 0x53ff, op => st16(tra(op), R[op & 7])); T(0x5400, 0x55ff, op => st8(tra(op), R[op & 7]));
T(0x5600, 0x57ff, op => { R[op & 7] = ld8(tra(op)) << 24 >> 24; }); T(0x5800, 0x59ff, op => { R[op & 7] = ld32(tra(op)); });
T(0x5a00, 0x5bff, op => { R[op & 7] = ld16(tra(op)); }); T(0x5c00, 0x5dff, op => { R[op & 7] = ld8(tra(op)); }); T(0x5e00, 0x5fff, op => { R[op & 7] = lds16(tra(op)); });
T(0x6000, 0x67ff, op => st32(R[op >> 3 & 7] + (op >> 4 & 124) >>> 0, R[op & 7]));
T(0x6800, 0x6fff, op => { R[op & 7] = ld32(R[op >> 3 & 7] + (op >> 4 & 124) >>> 0); });
T(0x7000, 0x77ff, op => st8(R[op >> 3 & 7] + (op >> 6 & 31) >>> 0, R[op & 7]));
T(0x7800, 0x7fff, op => { R[op & 7] = ld8(R[op >> 3 & 7] + (op >> 6 & 31) >>> 0); });
T(0x8000, 0x87ff, op => st16(R[op >> 3 & 7] + (op >> 5 & 62) >>> 0, R[op & 7]));
T(0x8800, 0x8fff, op => { R[op & 7] = ld16(R[op >> 3 & 7] + (op >> 5 & 62) >>> 0); });
T(0x9000, 0x97ff, op => st32(R[13] + ((op & 255) << 2) >>> 0, R[op >> 8 & 7]));
T(0x9800, 0x9fff, op => { R[op >> 8 & 7] = ld32(R[13] + ((op & 255) << 2) >>> 0); });
T(0xa000, 0xa7ff, op => { R[op >> 8 & 7] = (R[15] & ~2) + ((op & 255) << 2); });
T(0xa800, 0xafff, op => { R[op >> 8 & 7] = R[13] + ((op & 255) << 2); });
T(0xb000, 0xb0ff, op => { const o = (op & 127) << 2; R[13] += op & 128 ? -o : o; });
T(0xb400, 0xb5ff, op => {
  let n = op >> 8 & 1; for (let t = op & 255; t; t &= t - 1) n++; let a = R[13] - n * 4; R[13] = a; const g = a >>> 24; cyc += wN32[g] - wS32[g] + n * wS32[g];
  for (let i = 0; i < 8; i++) if (op >> i & 1) { w32(a >>> 0, R[i]); a += 4; } if (op & 256) w32(a >>> 0, R[14]);
});
T(0xbc00, 0xbdff, op => {
  let a = R[13]; const g = a >>> 24; cyc += wN32[g] - wS32[g] + 1;
  for (let i = 0; i < 8; i++) if (op >> i & 1) { R[i] = r32(a >>> 0); a += 4; cyc += wS32[g]; }
  if (op & 256) { const v = r32(a >>> 0); R[13] = a + 4; cyc += wS32[g]; jump(v); } else R[13] = a;
});
T(0xc000, 0xc7ff, op => {
  const b = op >> 8 & 7, l = op & 255; let a = R[b]; const g = a >>> 24;
  if (!l) { w32(a >>> 0 & ~3, R[15] + 2); R[b] = a + 64; return; }
  let n = 0; for (let t = l; t; t &= t - 1) n++; const end = a + n * 4; let first = 1; cyc += wN32[g] - wS32[g] + n * wS32[g];
  for (let i = 0; i < 8; i++) if (l >> i & 1) { w32((a & ~3) >>> 0, R[i]); a += 4; if (first) { R[b] = end; first = 0; } }
});
T(0xc800, 0xcfff, op => {
  const b = op >> 8 & 7, l = op & 255; let a = R[b]; const g = a >>> 24;
  if (!l) { R[b] = a + 64; jump(r32((a & ~3) >>> 0)); return; }
  cyc += wN32[g] - wS32[g] + 1; for (let i = 0; i < 8; i++) if (l >> i & 1) { R[i] = r32((a & ~3) >>> 0); a += 4; cyc += wS32[g]; } if (!(l >> b & 1)) R[b] = a;
});
[() => fz, () => !fz, () => fc, () => !fc, () => fn, () => !fn, () => fv, () => !fv, () => fc && !fz, () => !fc || fz, () => fn === fv, () => fn !== fv, () => !fz && fn === fv, () => fz || fn !== fv]
  .forEach((c, i) => T(0xd000 + (i << 8), 0xd0ff + (i << 8), op => { if (c()) jump(R[15] + (op << 24 >> 23)); }));
T(0xdf00, 0xdfff, op => swi(op & 255));
T(0xe000, 0xe7ff, op => jump(R[15] + (op << 21 >> 20)));
T(0xf000, 0xf7ff, op => { R[14] = R[15] + (op << 21 >> 9); });
T(0xf800, 0xffff, op => { const r = npc | 1; jump(R[14] + ((op & 2047) << 1)); R[14] = r; });

// ---------- BIOS calls (high level) ----------
const sin = t => Math.round(Math.sin((t >> 8 & 255) * Math.PI / 128) * 16384) / 16384;
const cos = t => sin(t + 0x4000);
function div(a, b) { if (!b) { R[0] = a < 0 ? -1 : 1; R[1] = a; R[3] = 1; return; } const q = a / b | 0; R[0] = q; R[1] = a - Math.imul(q, b); R[3] = q < 0 ? -q : q; cyc += 60; }
function atan(x) {
  const a = -(Math.imul(x, x) >> 14); let b = (Math.imul(0xa9, a) >> 14) + 0x390;
  for (const k of [0x91c, 0xfb6, 0x16aa, 0x2081, 0x3651, 0xa2f9]) b = (Math.imul(b, a) >> 14) + k; return Math.imul(x, b) >> 16;
}
function lz(vram) {
  let s = R[0] >>> 0, d = R[1] >>> 0; let n = r32(s) >>> 8; s += 4; const out = new Uint8Array(n); let p = 0;
  while (p < n) { let f = r8(s++); for (let i = 0; i < 8 && p < n; i++, f <<= 1) if (f & 128) { const a = r8(s++), b = r8(s++), o = ((a & 15) << 8 | b) + 1; for (let l = (a >> 4) + 3; l-- && p < n; p++) out[p] = p >= o ? out[p - o] : 0; } else out[p++] = r8(s++); }
  put(out, d, vram);
}
function put(o, d, vram) { const n = o.length; cyc += n * 8; if (vram) for (let i = 0; i < n; i += 2) w16(d + i, o[i] | (o[i + 1] | 0) << 8); else for (let i = 0; i < n; i++) w8(d + i, o[i]); }
function swi(n) {
  const back = npc; biosLatch = 0xE3A02004 | 0; cyc += 20;
  switch (n) {
    case 0: { const f = iw8[0x7ffa]; iw8.fill(0, 0x7e00); bootRegs(); npc = f ? 0x2000000 : 0x8000000; setCode(); return; }
    case 1: {
      const f = R[0]; if (f & 1) ew8.fill(0); if (f & 2) iw8.fill(0, 0, 0x7e00); if (f & 4) pal8.fill(0); if (f & 8) vr8.fill(0); if (f & 16) oam8.fill(0);
      if (f & 0x40) { for (let a = 0x60; a < 0x88; a += 2) if (a !== 0x84) ioW(0x4000000 + a, 0); ioW(0x4000088, 0x200); waveRam.fill(0); }
      if (f & 0x80) { for (let a = 0; a < 0x60; a += 2) ioW(0x4000000 + a, 0); for (let a = 0xb0; a < 0x110; a += 2) ioW(0x4000000 + a, 0); ioW(0x4000000, 0x80); ioW(0x4000020, 256); ioW(0x4000026, 256); ioW(0x4000030, 256); ioW(0x4000036, 256); ioW(0x4000200, 0); ioW(0x4000202, 0xffff); ioW(0x4000208, 0); }
      return;
    }
    case 2: halted = 1; updIRQ(); return;
    case 3: halted = 1; updIRQ(); return;
    case 4: case 5: {
      if (n === 5) { R[0] = R[0] === 0x5a5a ? 0 : 1; R[1] = 1; }
      if (R[0]) iw16[0x7ff8 >> 1] &= ~R[1]; io[0x104] = 1;
      const f = iw16[0x7ff8 >> 1]; if (f & R[1]) { iw16[0x7ff8 >> 1] = f & ~R[1]; updIRQ(); R[0] = 1; return; }
      R[0] = n === 5 ? 0x5a5a : 0; npc = fT ? back - 2 : back - 4; halted = 1; updIRQ(); return;
    }
    case 6: div(R[0], R[1]); return; case 7: div(R[1], R[0]); return;
    case 8: R[0] = Math.floor(Math.sqrt(R[0] >>> 0)); cyc += 60; return;
    case 9: R[0] = atan(R[0]); return;
    case 10: {
      const x = R[0] << 16 >> 16, y = R[1] << 16 >> 16; let r;
      if (!y) r = x >= 0 ? 0 : 0x8000; else if (!x) r = y >= 0 ? 0x4000 : 0xc000;
      else if (Math.abs(x) >= Math.abs(y)) r = atan((y << 14) / x | 0) + (x < 0 ? 0x8000 : y < 0 ? 0x10000 : 0); else r = (y < 0 ? 0xc000 : 0x4000) - atan((x << 14) / y | 0);
      R[0] = r & 0xffff; R[3] = 0x170; return;
    }
    case 11: {
      let s = R[0] >>> 0, d = R[1] >>> 0; const c = R[2]; let k = c & 0x1fffff; if (s < 0x2000000) { if (!(c & 0x1000000)) return; }
      cyc += k * 8;
      if (c & 0x4000000) { s &= ~3; d &= ~3; let v = r32(s); while (k--) { w32(d, v); d += 4; if (!(c & 0x1000000)) { s += 4; if (k) v = r32(s); } } }
      else { s &= ~1; d &= ~1; let v = r16(s); while (k--) { w16(d, v); d += 2; if (!(c & 0x1000000)) { s += 2; if (k) v = r16(s); } } } return;
    }
    case 12: { let s = R[0] >>> 0 & ~3, d = R[1] >>> 0 & ~3; const c = R[2]; let k = (c & 0x1fffff) + 7 & ~7; cyc += k * 3; if (c & 0x1000000) { const v = r32(s); while (k--) { w32(d, v); d += 4; } } else while (k--) { w32(d, r32(s)); s += 4; d += 4; } return; }
    case 13: R[0] = 0xBAAE187F | 0; R[1] = 1; R[3] = 0x4000; return;
    case 14: {
      let s = R[0] >>> 0, d = R[1] >>> 0;
      for (let k = R[2]; k-- > 0; s += 20, d += 16) {
        const cx = r32(s) / 256, cy = r32(s + 4) / 256, dx = r16(s + 8) << 16 >> 16, dy = r16(s + 10) << 16 >> 16, sx = (r16(s + 12) << 16 >> 16) / 256, sy = (r16(s + 14) << 16 >> 16) / 256, t = r16(s + 16);
        const a = cos(t) * sx, b = -sin(t) * sx, c = sin(t) * sy, e = cos(t) * sy;
        w16(d, a * 256 & 0xffff); w16(d + 2, b * 256 & 0xffff); w16(d + 4, c * 256 & 0xffff); w16(d + 6, e * 256 & 0xffff); w32(d + 8, (cx - (a * dx + b * dy)) * 256 | 0); w32(d + 12, (cy - (c * dx + e * dy)) * 256 | 0);
      } return;
    }
    case 15: {
      let s = R[0] >>> 0, d = R[1] >>> 0; const o = R[3];
      for (let k = R[2]; k-- > 0; s += 8, d += o * 4) { const sx = (r16(s) << 16 >> 16) / 256, sy = (r16(s + 2) << 16 >> 16) / 256, t = r16(s + 4); w16(d, cos(t) * sx * 256 & 0xffff); w16(d + o, -sin(t) * sx * 256 & 0xffff); w16(d + o * 2, sin(t) * sy * 256 & 0xffff); w16(d + o * 3, cos(t) * sy * 256 & 0xffff); } return;
    }
    case 16: {
      let s = R[0] >>> 0, d = R[1] >>> 0; const p = R[2] >>> 0, len = r16(p), sw = r8(p + 2), dw = r8(p + 3), of = r32(p + 4), add = of & 0x7fffffff, z = of < 0; let acc = 0, nb = 0;
      for (let i = 0; i < len; i++) { const b = r8(s++); for (let j = 0; j < 8; j += sw) { let v = b >> j & (1 << sw) - 1; if (v || z) v += add; acc |= v << nb; nb += dw; if (nb >= 32) { w32(d, acc); d += 4; acc = 0; nb = 0; } } } return;
    }
    case 17: lz(0); return; case 18: lz(1); return;
    case 19: {
      let s = R[0] >>> 0, d = R[1] >>> 0; const h = r32(s), bits = h & 15, len = h >>> 8; s += 4; const root = s + 1; s += (r8(s) + 1) * 2; let node = root, acc = 0, nb = 0, done = 0; cyc += len * 16;
      while (done < len) { const w = r32(s); s += 4; for (let i = 31; i >= 0 && done < len; i--) { const b = w >>> i & 1, v = r8(node), nx = (node & ~1) + (v & 63) * 2 + 2 + b; if (v & (b ? 64 : 128)) { acc |= r8(nx) << nb; nb += bits; node = root; if (nb === 32) { w32(d, acc); d += 4; done += 4; acc = 0; nb = 0; } } else node = nx; } } return;
    }
    case 20: case 21: {
      let s = R[0] >>> 0; const len = r32(s) >>> 8, o = new Uint8Array(len); s += 4; let p = 0;
      while (p < len) { const f = r8(s++); if (f & 128) { const v = r8(s++); for (let k = (f & 127) + 3; k-- && p < len;) o[p++] = v; } else for (let k = (f & 127) + 1; k-- && p < len;) o[p++] = r8(s++); } put(o, R[1] >>> 0, n === 21); return;
    }
    case 22: case 23: { let s = R[0] >>> 0; const len = r32(s) >>> 8, o = new Uint8Array(len); s += 4; let a = 0; for (let i = 0; i < len; i++) { a = a + r8(s++) & 255; o[i] = a; } put(o, R[1] >>> 0, n === 23); return; }
    case 24: { let s = R[0] >>> 0, d = R[1] >>> 0; const len = r32(s) >>> 8; s += 4; let a = 0; for (let i = 0; i < len; i += 2) { a = a + r16(s) & 0xffff; s += 2; w16(d, a); d += 2; } return; }
    case 25: io[0x44] = R[0] ? 0x200 : 0; return;
    case 31: R[0] = (r32(R[0] + 4 >>> 0) >>> 0) / Math.pow(2, (180 - (R[1] & 255) - (R[2] & 255) / 256) / 12) | 0; return;
  }
}

// ---------- control ----------
function bootRegs() {
  setMode(0x1f); R.fill(0); hiU.fill(0); hiF.fill(0); b13.fill(0); b14.fill(0); bS.fill(0); b13[2] = 0x3007fa0; b13[3] = 0x3007fe0; R[13] = 0x3007f00; fn = fz = fc = fv = fI = fF = fT = 0; halted = 0;
}
function reset() {
  ew8.fill(0); iw8.fill(0); pal8.fill(0); vr8.fill(0); oam8.fill(0); io.fill(0); fb.fill(0xff000000);
  mode = 0x1f; bootRegs(); cyc = 0; phase = 0; vcount = 0; lineT = 0; lineEv = 1006; tOvf.fill(INF); tCtl.fill(0); tVal.fill(0); tRel.fill(0); tStart.fill(0);
  ch1 = mk(); ch2 = mk(); ch3 = mk(); ch4 = mk(); fN[0] = fN[1] = fR[0] = fR[1] = ds[0] = ds[1] = 0; sndT = 0; seqN = seqS = 0; outN = 0; waveRam.fill(0);
  refX2 = refY2 = refX3 = refY3 = 0; flSt = flMode = flBank = flId = 0; eeBuf.length = 0; eeOut = -1; gpioCtl = gpioDir = gpioPin = rtStep = rtN = rtAct = 0; biosLatch = 0xE129F000 | 0;
  io[0] = 0x80; io[0x10] = io[0x13] = io[0x18] = io[0x1b] = 256; io[0x44] = 0x200; io[0x180] = 1; irqLine = 0; npc = 0x8000000; setWaits(); calcNext();
}
function load(buf) {
  const src = new Uint8Array(buf); romLen = Math.min(src.length + 3 & ~3, 0x2000000); rom8 = new Uint8Array(romLen); rom8.set(src.subarray(0, romLen)); rom16 = new Uint16Array(rom8.buffer); rom32 = new Int32Array(rom8.buffer);
  saveType = 0; flashSize = 0x10000; eeAddrBits = 0; const tag = (i, s) => { for (let k = 0; k < s.length; k++) if (rom8[i + k] !== s.charCodeAt(k)) return false; return true; };
  for (let i = 0; i < romLen - 12; i += 4) { const c = rom8[i]; if (c === 69) { if (tag(i, 'EEPROM_V')) { saveType = 3; break; } } else if (c === 83) { if (tag(i, 'SRAM_V') || tag(i, 'SRAM_F_V')) { saveType = 1; break; } } else if (c === 70) { if (tag(i, 'FLASH1M_V')) { saveType = 2; flashSize = 0x20000; break; } if (tag(i, 'FLASH_V') || tag(i, 'FLASH512_V')) { saveType = 2; break; } } }
  const s = (a, n) => { let t = ''; for (let i = 0; i < n; i++) { const c = rom8[a + i]; if (c > 31 && c < 127) t += String.fromCharCode(c); } return t.trim(); };
  const code = s(0xac, 4); rtcOn = /^(AXV|AXP|BPE|U3I|U32|U33|BR4|BKA|BLJ|BLV)/.test(code) ? 1 : 0;
  save = new Uint8Array(0x20000).fill(255); saveDirty = 0; reset(); return { title: s(0xa0, 12), code, saveType, valid: rom8[0xb2] === 0x96 };
}
const saveLen = () => saveType === 1 ? 0x8000 : saveType === 2 ? flashSize : saveType === 3 ? (eeAddrBits === 6 ? 512 : 8192) : 0;
const arrays = () => [ew8, iw8, pal8, vr8, oam8, io, R, b13, b14, bS, hiU, hiF, tRel, tVal, tStart, tOvf, tCtl, dSrc, dDst, waveRam, fifo[0], fifo[1], save, fb];
function saveState() {
  const ar = arrays(); let n = 0; for (const a of ar) n += a.byteLength; const out = new Uint8Array(n); let p = 0; for (const a of ar) { out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), p); p += a.byteLength; }
  return { v: 1, mem: out, s: [fn, fz, fc, fv, fI, fF, fT, mode, npc, cyc, halted, biosLatch, vcount, phase, lineT, lineEv, refX2, refY2, refX3, refY3, sndT, seqN, seqS, flSt, flMode, flBank, flId, eeAddrBits, eeOut, eeAddr, dLatch, gpioCtl, gpioDir, gpioPin, rtStep, rtBits, rtN, rtLeft, rtAct, rtCmd, rtRead, rtCtl, rtSio], rt: rtT.slice(), ch: [ch1, ch2, ch3, ch4].map(c => ({ ...c })), f: [...fR, ...fN, ...ds] };
}
function loadState(o) {
  let p = 0; for (const a of arrays()) { new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set(o.mem.subarray(p, p + a.byteLength)); p += a.byteLength; }
  [fn, fz, fc, fv, fI, fF, fT, mode, npc, cyc, halted, biosLatch, vcount, phase, lineT, lineEv, refX2, refY2, refX3, refY3, sndT, seqN, seqS, flSt, flMode, flBank, flId, eeAddrBits, eeOut, eeAddr, dLatch, gpioCtl, gpioDir, gpioPin, rtStep, rtBits, rtN, rtLeft, rtAct, rtCmd, rtRead, rtCtl, rtSio] = o.s;
  rtT = o.rt.slice(); [ch1, ch2, ch3, ch4] = o.ch.map(c => ({ ...c })); [fR[0], fR[1], fN[0], fN[1], ds[0], ds[1]] = o.f; eeBuf.length = 0; outN = 0; saveDirty = 1; setWaits(); calcNext();
  const p2 = io[0x100] & io[0x101]; irqLine = p2 && io[0x104] & 1 ? 1 : 0;
}
return {
  load, reset, runFrame, saveState, loadState, fb, outL, outR,
  takeAudio() { const n = outN; outN = 0; return n; },
  setKeys(m) { keys = 0x3ff & ~m; const k = io[0x99]; if (k & 0x4000) { const h = k & 0x3ff; if (k & 0x8000 ? (m & h) === h : m & h) irq(12); } },
  getSave() { return save.slice(0, saveLen()); }, setSave(d) { save.set(d.subarray(0, 0x20000)); saveDirty = 0; if (saveType === 3 && d.length <= 512 && d.length) eeAddrBits = 6; },
  get dirty() { return saveDirty; }, set dirty(v) { saveDirty = v; }, regs: () => [...R].map(x => x >>> 0), pc: () => npc >>> 0, io, r16, r32
};
}
if (typeof module !== 'undefined') module.exports = createGBA;
