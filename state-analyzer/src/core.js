/* Free42 / DM42 state-file analyzer — core (no DOM).
 * Format knowledge ported from the Free42 sources (core_globals.cc, core_main.cc,
 * core_display.cc, core_math1.cc), state version 59 (older versions >= 33 mostly work too).
 * Tables (command names, opcode maps) are generated from core_tables.cc / core_main.cc.
 */
(function (root) {
'use strict';

function makeAnalyzer(T) {

/* ------------------------------------------------------------------ charset */
const HPCTRL = ['÷','×','√','∫','▒','Σ','▶','π','¿','≤','\n','≥','≠','↵','↓','→','←','µ','£','°','Å','Ñ','Ä','∠','ᴇ','Æ','…','␛','Ö','Ü','▒','•'];
function hpch(c) {
  c &= 255;
  if (c >= 128) c -= 128;
  if (c < 32) return HPCTRL[c];
  if (c === 127) return '⊢';
  return String.fromCharCode(c);
}
function hpstr(bytes) { let s = ''; for (const b of bytes) s += hpch(b); return s; }

/* ---------------------------------------------------------- number decoding */
function fmtDec(digits, e10, neg) {
  digits = digits.replace(/^0+(?=\d)/, '');
  if (/^0*$/.test(digits)) return (neg ? '-' : '') + '0';
  let t = 0;
  while (digits.length > 1 && digits[digits.length - 1] === '0') { digits = digits.slice(0, -1); t++; }
  e10 += t;
  const sci = digits.length - 1 + e10;
  let s;
  if (sci >= -5 && sci <= 15) {
    if (e10 >= 0) s = digits + '0'.repeat(e10);
    else if (-e10 >= digits.length) s = '0.' + '0'.repeat(-e10 - digits.length) + digits;
    else s = digits.slice(0, digits.length + e10) + '.' + digits.slice(digits.length + e10);
  } else {
    s = digits[0] + (digits.length > 1 ? '.' + digits.slice(1) : '') + 'ᴇ' + sci;
  }
  return (neg ? '-' : '') + s;
}
function bid128(dv, o) {
  const lo = dv.getBigUint64(o, true), hi = dv.getBigUint64(o + 8, true);
  const neg = (hi >> 63n) === 1n;
  if (((hi >> 61n) & 3n) === 3n) {
    const top5 = (hi >> 58n) & 0x1fn;
    if (top5 === 0x1en) return (neg ? '-' : '') + '∞';
    if (top5 === 0x1fn) return 'NaN';
    return (neg ? '-' : '') + '0'; // non-canonical
  }
  const exp = Number((hi >> 49n) & 0x3fffn);
  const coef = ((hi & ((1n << 49n) - 1n)) << 64n) | lo;
  return fmtDec(coef.toString(), exp - 6176, neg);
}
function dbl(dv, o) {
  const x = dv.getFloat64(o, true);
  if (Number.isNaN(x)) return 'NaN';
  if (!Number.isFinite(x)) return x < 0 ? '-∞' : '∞';
  let s = x.toPrecision(15);
  if (s.indexOf('e') >= 0) { const [m, e] = s.split('e'); s = m.replace(/\.?0+$/, '') + 'ᴇ' + parseInt(e, 10); }
  else if (s.indexOf('.') >= 0) s = s.replace(/\.?0+$/, '');
  return s;
}

/* ------------------------------------------------------------------- reader */
class Reader {
  constructor(buf) {
    this.u8 = new Uint8Array(buf);
    this.dv = new DataView(this.u8.buffer, this.u8.byteOffset, this.u8.byteLength);
    this.pos = 0; this.decimal = true; this.sections = [];
  }
  need(n) { if (this.pos + n > this.u8.length) throw new Error('Unexpected end of file at offset ' + this.pos); }
  u(n) { this.need(n); const r = this.u8.subarray(this.pos, this.pos + n); this.pos += n; return r; }
  char() { this.need(1); return this.dv.getInt8(this.pos++); }
  byte() { this.need(1); return this.u8[this.pos++]; }
  bool() { return this.byte() !== 0; }
  i2() { this.need(2); const v = this.dv.getInt16(this.pos, true); this.pos += 2; return v; }
  i4() { this.need(4); const v = this.dv.getInt32(this.pos, true); this.pos += 4; return v; }
  i8() { this.need(8); const v = this.dv.getBigInt64(this.pos, true); this.pos += 8; return v; }
  phloat() {
    const n = this.decimal ? 16 : 8; this.need(n);
    const s = this.decimal ? bid128(this.dv, this.pos) : dbl(this.dv, this.pos);
    this.pos += n; return s;
  }
  section(name) {
    if (this.sections.length) this.sections[this.sections.length - 1].end = this.pos;
    this.sections.push({ name, start: this.pos, end: this.pos });
  }
  closeSections() { if (this.sections.length) this.sections[this.sections.length - 1].end = this.pos; }
}

/* ---------------------------------------------------------------- constants */
const C = T.consts;
const CMDS = T.cmds;
const NCMD = CMDS.length;
const sym = i => (i >= 0 && i < NCMD ? CMDS[i].sym : '?');
const AT = { NONE: 0, NUM: 1, NEG: 2, STK: 3, STR: 4, IND_NUM: 5, IND_STK: 6, IND_STR: 7, LCLBL: 9, DOUBLE: 10 };
const ARGN = T.args; // number -> 'ARG_xxx'
const cmdName = i => hpstr(CMDS[i].name);

// reverse lookup code1/code2 -> first matching cmd index (for XROM decoding)
const codeMap = new Map();
for (let i = 0; i < NCMD; i++) {
  const c = CMDS[i];
  const k = (c.code1 << 8) | c.code2;
  if (c.code1 !== 0 && !codeMap.has(k)) codeMap.set(k, i);
}

/* ------------------------------------------------------ raw program decoder */
function decodeSuffix(cmd, suffix, arg) {
  const ind = (suffix & 0x80) !== 0;
  suffix &= 0x7f;
  const lblish = cmd === C.CMD_LBL || cmd === C.CMD_GTO || cmd === C.CMD_XEQ ||
    (cmd >= C.CMD_KEY1G && cmd <= C.CMD_KEYn6X);
  if (!ind && lblish && suffix >= 102 && suffix <= 111) {
    arg.type = AT.LCLBL; arg.val = String.fromCharCode(65 + suffix - 102);
  } else if (!ind && lblish && suffix >= 123) {
    arg.type = AT.LCLBL; arg.val = String.fromCharCode(97 + suffix - 123);
  } else if (suffix >= 112 && suffix <= 116) {
    arg.type = ind ? AT.IND_STK : AT.STK; arg.val = 'TZYXL'[suffix - 112];
  } else {
    arg.type = ind ? AT.IND_NUM : AT.NUM; arg.val = suffix;
  }
}
function decodeXrom(b1, b2, st) {
  const code = (b1 << 8) | b2;
  if (code >= 0xa679 && code <= 0xa67e) {
    st.cmd = [C.CMD_X_EQ_NN, C.CMD_X_NE_NN, C.CMD_X_LT_NN, C.CMD_X_LE_NN, C.CMD_X_GT_NN, C.CMD_X_GE_NN][(code & 0xf) - 9];
    st.arg = { type: AT.IND_STK, val: 'Y' }; return;
  }
  const i = codeMap.get(code);
  if (i !== undefined && (CMDS[i].flags & 4) === 0) { st.cmd = i; st.arg = { type: AT.NONE }; return; }
  st.cmd = C.CMD_XROM; st.arg = { type: AT.NUM, val: code & 0x07ff };
}
function decodeString(buf, xs) {
  // returns {cmd, arg}; cmd may be CMD_NONE (continue)
  const B = i => (i < buf.length ? buf[i] : 0);
  let pos = 0;
  let byte1 = B(pos++);
  let byte2 = B(pos++);
  let strLen = 0, extra = false, assign = false;
  let cmd = 0; const arg = { type: AT.NONE };
  let phase; // 'string_2' | 'xrom_string' | 'do_string' | 'done'

  const doString = () => {
    const txt = [];
    for (let i = 0; i < strLen; i++) txt.push(B(pos++));
    if (extra) { txt.unshift(0xa7); strLen++; }
    arg.text = txt; arg.length = strLen;
    if (assign) {
      assign = false;
      const key = B(pos++);
      if (key > 35) { cmd = C.CMD_STRING; arg.text = [0xc0, ...txt, key]; arg.length += 2; arg.type = AT.STR; }
      else cmd += key;
    }
    if (cmd === C.CMD_XSTR) {
      xs.buf = xs.buf.concat(arg.text);
      if (arg.type === AT.IND_STR) return { cmd: C.CMD_NONE, arg };
      arg.type = 12; arg.text = xs.buf.slice(); arg.length = xs.buf.length;
    }
    return { cmd, arg };
  };
  const xromString = () => {
    cmd = C.CMD_XROM; strLen = byte1 - 0xf0; pos--; arg.type = AT.STR; return doString();
  };

  if ((byte2 & 0x80) === 0) {
    cmd = C.CMD_STRING; strLen = byte1 - 0xf0; pos--; arg.type = AT.STR; return doString();
  }
  if (byte1 === 0xf1) {
    const m = { 0xd5: [C.CMD_FIX, 10], 0xd6: [C.CMD_SCI, 10], 0xd7: [C.CMD_ENG, 10], 0xe5: [C.CMD_FIX, 11], 0xe6: [C.CMD_SCI, 11], 0xe7: [C.CMD_ENG, 11] }[byte2];
    if (!m) return xromString();
    arg.type = AT.NUM; arg.val = m[1]; return { cmd: m[0], arg };
  }
  if (byte2 === 0xa7) { byte2 = B(pos++); byte1--; extra = true; }
  const e = T.hp42ext[byte2];
  cmd = e[0]; const flag = e[1];
  if (flag === 0 || flag === 1) {
    arg.type = flag === 0 ? AT.STR : AT.IND_STR; strLen = byte1 - 0xf1; extra = false; return doString();
  } else if (flag === 2) {
    if (byte1 !== 0xf2) return xromString();
    decodeSuffix(cmd, B(pos++), arg); return { cmd, arg };
  } else if (flag === 3) {
    if (byte2 === 0xc0) {
      strLen = byte1 - 0xf2; assign = true; cmd = C.CMD_ASGN01; arg.type = AT.STR; return doString();
    } else if (byte2 === 0xc2 || byte2 === 0xc3 || byte2 === 0xca || byte2 === 0xcb) {
      strLen = byte1 - 0xf2;
      if (strLen === 0) return xromString();
      cmd = (byte2 === 0xc2 || byte2 === 0xca) ? C.CMD_KEY1X : C.CMD_KEY1G;
      const key = B(pos++);
      if (key < 1 || key > 15) {
        arg.type = AT.STR; arg.length = strLen + 2; arg.text = [byte2, key];
        for (let i = 2; i < arg.length; i++) arg.text.push(B(pos++));
        return { cmd: C.CMD_STRING, arg };
      }
      cmd += key - 1;
      arg.type = (byte2 === 0xc2 || byte2 === 0xc3) ? AT.STR : AT.IND_STR;
      return doString();
    } else if (byte2 === 0xe2 || byte2 === 0xe3) {
      if (byte1 !== 0xf3) return xromString();
      const key = B(pos++);
      if (key < 1 || key > 15) {
        arg.type = AT.STR; arg.text = [byte2, key, B(pos++)]; arg.length = 3; return { cmd: C.CMD_STRING, arg };
      }
      cmd = (byte2 === 0xe2 ? C.CMD_KEY1X : C.CMD_KEY1G) + key - 1;
      decodeSuffix(cmd, B(pos++), arg); return { cmd, arg };
    } else { // 0xf7 SIZE
      if (byte1 !== 0xf3) return xromString();
      const hi = B(pos++), lo = B(pos++);
      arg.type = AT.NUM; arg.val = (hi << 8) | lo; return { cmd: C.CMD_SIZE, arg };
    }
  }
  return xromString();
}

/* Decode `nprogs` programs from the raw byte stream starting at r.pos.
 * Mirrors core_import_programs(). Returns an array of programs. */
function decodeStream(r, nprogs) {
  const u8 = r.u8; const programs = [];
  let cur = { start: r.pos, instrs: [], nulls: 0 };
  const xs = { buf: [] };
  const P = () => r.pos;
  const get = () => (r.pos < u8.length ? u8[r.pos++] : -1);
  let remaining = nprogs;
  let instStart = r.pos;
  outer:
  while (remaining > 0) {
    if (!xs.buf || !xs.buf.length) instStart = r.pos;   // a long XSTR arrives in several chunks: keep the first chunk as start
    let b1 = get();
    if (b1 < 0) break;
    let [cmd, flag] = T.hp42tofree42[b1];
    let arg = { type: AT.NONE };
    if (flag === 0) {
      // simple
    } else if (flag === 1) {
      arg = { type: AT.NUM, val: b1 & 15 };
      if (cmd === C.CMD_LBL) arg.val--;
    } else if (flag === 2) {
      const s = get(); if (s < 0) break;
      decodeSuffix(cmd, s, arg);
    } else { // flag 3: special
      if (b1 === 0x00) { cur.nulls++; continue; }
      else if (b1 >= 0x10 && b1 <= 0x1c) {
        let txt = '';
        do {
          txt += b1 === 0x1a ? '.' : b1 === 0x1b ? 'E' : b1 === 0x1c ? '-' : String.fromCharCode(48 + b1 - 0x10);
          b1 = get();
        } while (b1 >= 0x10 && b1 <= 0x1c);
        if (b1 >= 0 && b1 !== 0x00) r.pos--;
        cmd = C.CMD_NUMBER; arg = { type: AT.DOUBLE, val: txt };
      } else if (b1 === 0x1d || b1 === 0x1e) {
        cmd = b1 === 0x1d ? C.CMD_GTO : C.CMD_XEQ;
        const l = get(); if (l < 0) break;
        if (l < 0xf1) { r.pos--; cur.nulls++; continue; }
        const n = l - 0xf0; const txt = [];
        for (let i = 0; i < n; i++) { const c = get(); if (c < 0) break outer; txt.push(c); }
        arg = { type: AT.STR, text: txt, length: n };
      } else if (b1 === 0x1f) { cur.nulls++; continue; }
      else if (b1 >= 0xa0 && b1 <= 0xa7) {
        const b2 = get(); if (b2 < 0) break;
        const st = {}; decodeXrom(b1, b2, st); cmd = st.cmd; arg = st.arg;
      } else if (b1 === 0xae) {
        let s = get(); if (s < 0) break;
        if (s & 0x80) cmd = C.CMD_XEQ; else { cmd = C.CMD_GTO; s |= 0x80; }
        decodeSuffix(cmd, s, arg);
      } else if (b1 === 0xaf || b1 === 0xb0) { cur.nulls++; continue; }
      else if (b1 >= 0xb1 && b1 <= 0xbf) {
        const b2 = get(); if (b2 < 0) break;
        cmd = C.CMD_GTO; arg = { type: AT.NUM, val: (b1 & 15) - 1 };
      } else if (b1 >= 0xc0 && b1 <= 0xcd) {
        const b2 = get(); if (b2 < 0) break;
        const l = get(); if (l < 0) break;
        if (l < 0xf1) { cmd = C.CMD_END; arg = { type: AT.NONE }; }
        else {
          const n = l - 0xf1; const k = get(); if (k < 0) break;
          const txt = [];
          for (let i = 0; i < n; i++) { const c = get(); if (c < 0) break outer; txt.push(c); }
          cmd = C.CMD_LBL; arg = { type: AT.STR, text: txt, length: n, keyByte: k };
        }
      } else if (b1 >= 0xd0 && b1 <= 0xef) {
        const b2 = get(); if (b2 < 0) break;
        const s = get(); if (s < 0) break;
        cmd = b1 <= 0xdf ? C.CMD_GTO : C.CMD_XEQ;
        decodeSuffix(cmd, s & 0x7f, arg);
      } else { // f1..ff
        const n = b1 - 0xf0; const buf = [b1];
        for (let i = 0; i < n; i++) { const c = get(); if (c < 0) break outer; buf.push(c); }
        const res = decodeString(buf, xs);
        cmd = res.cmd; arg = res.arg;
        if (cmd === C.CMD_CANCELLED) break;
        if (cmd === C.CMD_NONE) { cur.nulls++; continue; }
      }
    }
    if (cmd === C.CMD_END) {
      cur.end = r.pos; cur.endOff = instStart;
      programs.push(cur);
      remaining--;
      cur = { start: r.pos, instrs: [], nulls: 0 };
    } else {
      const ins = { off: instStart, roff: instStart - cur.start, len: r.pos - instStart, cmd, arg };
      cur.instrs.push(ins);
      xs.buf = [];
    }
  }
  if (r.allowTail && cur.instrs.length) { cur.end = r.pos; cur.endOff = r.pos; cur.noEnd = true; programs.push(cur); }
  return programs;
}

/* --------------------------------------------------------- instruction text */
const two = n => (n < 10 ? '0' : '') + n;
function strArg(arg) { return '"' + hpstr(arg.text || []) + '"'; }
function argText(cmd, arg) {
  switch (arg.type) {
    case AT.NONE: return '';
    case AT.NUM: return two(arg.val);
    case AT.STK: return 'ST ' + arg.val;
    case AT.STR: return strArg(arg);
    case AT.IND_NUM: return 'IND ' + two(arg.val);
    case AT.IND_STK: return 'IND ST ' + arg.val;
    case AT.IND_STR: return 'IND ' + strArg(arg);
    case AT.LCLBL: return arg.val;
    case 12: return strArg(arg);
    default: return String(arg.val);
  }
}
function insText(ins) {
  const { cmd, arg } = ins; const s = sym(cmd);
  if (cmd === C.CMD_NUMBER) return arg.val.replace(/E/g, 'ᴇ');
  if (cmd === C.CMD_STRING) {
    const t = arg.text || [];
    if (t[0] === 0x7f) return '⊢"' + hpstr(t.slice(1)) + '"';
    return '"' + hpstr(t) + '"';
  }
  if (cmd === C.CMD_LBL) return 'LBL ' + argText(cmd, arg);
  if (cmd >= C.CMD_ASGN01 && cmd <= C.CMD_ASGNn18) return 'ASSIGN ' + strArg(arg) + ' TO ' + s.replace('ASGN', '');
  if ((cmd >= C.CMD_KEY1G && cmd <= C.CMD_KEYn6G) || (cmd >= C.CMD_KEY1X && cmd <= C.CMD_KEYn6X)) {
    const m = /^KEY(n?)(\d)([GX])$/.exec(s);
    const a = argText(cmd, arg);
    return m ? 'KEY ' + m[2] + (m[1] ? ' ⇧' : '') + (m[3] === 'G' ? ' GTO ' : ' XEQ ') + a : s + ' ' + a;
  }
  if (cmd === C.CMD_XROM) return 'XROM ' + (arg.type === AT.NUM ? two(arg.val >> 6) + ',' + two(arg.val & 63) : strArg(arg));
  if (cmd === C.CMD_SIZE) return 'SIZE ' + String(arg.val).padStart(4, '0');
  if (cmd === C.CMD_XSTR) return 'XSTR ' + strArg(arg);
  const n = cmdName(cmd);
  const a = argText(cmd, arg);
  return a ? n + ' ' + a : n;
}

/* ----------------------------------------------------------- state parsing */
const VTYPE = { 0: 'null', 1: 'real', 2: 'complex', 3: 'string', 4: 'realmatrix', 5: 'complexmatrix', 6: 'list' };
function readVartype(r, ctx) {
  const t = r.char();
  const start = r.pos - 1;
  switch (t) {
    case 0: return { t: 'null' };
    case 1: return { t: 'real', x: r.phloat() };
    case 2: { const re = r.phloat(), im = r.phloat(); return { t: 'complex', re, im }; }
    case 5: { const n = r.i4(); if (n < 0 || n > 1e7) throw new Error('Bad string length'); return { t: 'string', bytes: Array.from(r.u(n)) }; }
    case 3: {
      let rows = r.i4(); const cols = r.i4();
      if (rows === 0) { const src = ctx.shared[cols]; return Object.assign({}, src, { sharedRef: true }); }
      const shared = rows < 0; if (shared) rows = -rows;
      if (rows * cols > 5e6) throw new Error('Bad matrix size');
      const n = rows * cols; const flags = Array.from(r.u(n)); const el = [];
      for (let i = 0; i < n; i++) {
        const p0 = r.pos;
        if (flags[i] === 0) { const x = r.phloat(); el.push({ x, raw: r.u8.slice(p0, r.pos) }); }
        else { const l = r.i4(); el.push({ s: Array.from(r.u(l)), raw: r.u8.slice(p0, r.pos) }); }
      }
      const m = { t: 'realmatrix', rows, cols, el };
      if (shared) { m.sharedDef = true; ctx.shared.push(m); }
      return m;
    }
    case 4: {
      let rows = r.i4(); const cols = r.i4();
      if (rows === 0) { const src = ctx.shared[cols]; return Object.assign({}, src, { sharedRef: true }); }
      const shared = rows < 0; if (shared) rows = -rows;
      if (rows * cols > 5e6) throw new Error('Bad matrix size');
      const el = [];
      for (let i = 0; i < rows * cols; i++) { const re = r.phloat(), im = r.phloat(); el.push({ re, im }); }
      const m = { t: 'complexmatrix', rows, cols, el };
      if (shared) { m.sharedDef = true; ctx.shared.push(m); }
      return m;
    }
    case 6: {
      const size = r.i4(); const di = r.i4();
      if (di >= 0) return Object.assign({}, ctx.shared[di], { sharedRef: true });
      const L = { t: 'list', items: [] };
      if (di === -2) { L.sharedDef = true; ctx.shared.push(L); }
      for (let i = 0; i < size; i++) L.items.push(readVartype(r, ctx));
      return L;
    }
    default: throw new Error('Unknown variable type ' + t + ' at offset ' + start);
  }
}
function readArg(r) {
  const type = r.char();
  switch (type) {
    case 0: return { type };
    case 1: case 2: case 5: case 11: return { type, val: r.i4() };
    case 3: case 6: return { type, val: String.fromCharCode(r.byte()) };
    case 4: case 7: { const n = r.byte(); return { type, text: Array.from(r.u(n)), length: n }; }
    case 9: return { type, val: String.fromCharCode(r.byte()) };
    case 10: return { type, val: r.phloat() };
    default: throw new Error('Bad arg type ' + type + ' at ' + r.pos);
  }
}

function parseState(buf) {
  const r = new Reader(buf);
  const u8 = r.u8;
  if (u8.length < 16) throw new Error('File too small to be a Free42 state file.');
  const S = { warnings: [], u8 };
  r.section('Header, version, platform');
  const magic = r.i4();
  if (magic !== 0x466b3432) throw new Error('Not a Free42 state file (magic "24kF" missing).');
  const ver = r.i4(); S.version = ver;
  if (ver < 33) throw new Error('State version ' + ver + ' is too old for this analyzer (need >= 33).');
  if (ver > 59) S.warnings.push('State version ' + ver + ' is newer than the supported version 59; results may be wrong.');
  let plat = ''; for (;;) { const c = r.byte(); if (!c) break; plat += String.fromCharCode(c); }
  S.platform = plat;
  r.decimal = r.bool(); S.decimal = r.decimal;
  r.bool(); r.bool(); r.bool();

  r.section('Calculator modes & input/editor state');
  S.mode = {};
  S.mode.clall = r.bool(); r.bool(); r.char(); r.bool(); r.bool();
  r.i4(); r.i4(); r.bool(); r.i4(); r.i4(); r.i4();
  S.mode.running = r.bool();
  if (ver >= 46) r.bool();
  r.bool(); r.bool(); r.bool();
  r.phloat(); r.i4(); r.u(15);              // entered number/string
  r.i4(); readArg(r); r.i4();               // pending command
  r.i4(); r.bool(); r.bool(); r.i4(); r.i4(); r.i4(); r.i4(); r.u(22); r.i4(); r.i4(); // incomplete cmd
  r.u(100); r.i4(); r.i4();                 // cmdline
  r.i4();                                   // matedit_mode
  if (ver >= 47) r.i4();
  r.u(7); r.i4();                           // matedit name
  const ctx0 = { shared: [] };
  S.mateditX = readVartype(r, ctx0);
  r.i4(); r.i4(); r.i4();
  if (ver >= 48) { const d = r.i4(); for (let i = 0; i < d; i++) r.i4(); r.bool(); }
  r.u(11); r.i4(); readArg(r);              // input
  if (ver >= 39) { r.i4(); r.i4(); r.u(22); }
  r.i4();                                   // baseapp
  r.i8(); r.i8();                           // RNG
  r.i4();                                   // deferred_print
  r.i4(); r.i4(); for (let i = 0; i < 16; i++) r.i4();

  r.section('Display, menus & custom menu');
  for (let i = 0; i < 5; i++) { r.i4(); r.i4(); r.i4(); for (let j = 0; j < 6; j++) r.i4(); }
  S.customMenu = []; const cmStart = r.pos;
  const nrows = ver < 57 ? 3 : 6;
  for (let i = 0; i < nrows; i++) {
    const row = [];
    for (let j = 0; j < 6; j++) { const l = r.i4(); const t = Array.from(r.u(7)); row.push(l > 0 && l <= 7 ? hpstr(t.slice(0, l)) : ''); }
    S.customMenu.push(row);
  }
  S.customMenuPos = [cmStart, r.pos];
  const np = ver < 57 ? 9 : 15;
  S.progMenu = [];
  for (let i = 0; i < np; i++) S.progMenu.push(readArg(r));
  S.progMenuGto = []; for (let i = 0; i < np; i++) S.progMenuGto.push(r.bool());
  const nl = ver < 57 ? 6 : 12;
  for (let i = 0; i < nl; i++) { r.i4(); r.u(7); }
  r.u(272);
  r.i4();
  if (ver >= 44) r.u(6);

  r.section('Stack, LASTX & ALPHA');
  const ctx = { shared: [] };
  S.sp = r.i4();
  S.stack = [];
  for (let i = 0; i <= S.sp; i++) S.stack.push(readVartype(r, ctx));
  S.lastx = readVartype(r, ctx);
  S.alphaLen = r.i4(); S.alpha = Array.from(r.u(44)).slice(0, S.alphaLen);
  r.section('Modes (Σ register, base, menus) & 100 flags');
  S.sigmaReg = r.i4();
  r.i4(); r.bool(); r.bool(); r.i4();
  if (ver >= 52) { for (let i = 0; i < 6; i++) r.bool(); }
  if (ver >= 42) r.bool();
  if (ver >= 53) r.bool();
  S.flags = Array.from(r.u(100));

  r.section('Programs (HP-42S raw bytecode)');
  S.nprogs = r.i4();
  const progStart = r.pos;
  const progs = decodeStream(r, S.nprogs);
  if (progs.length !== S.nprogs) S.warnings.push('Only ' + progs.length + ' of ' + S.nprogs + ' programs could be decoded.');
  r.pos = progs.length ? progs[progs.length - 1].end : progStart;
  S.progBytes = r.pos - progStart;
  S.progs = progs;
  r.section('Program metadata (locks, current program, pc)');
  S.locked = []; for (let i = 0; i < S.nprogs; i++) S.locked.push(ver >= 49 ? r.bool() : false);
  S.currentPrgm = r.i4(); S.pcLine = r.i4(); S.highlightRow = r.i4();

  r.section('Variables');
  const vc = r.i4(); S.vars = [];
  if (vc < 0 || vc > 100000) throw new Error('Implausible variable count ' + vc + ' — the file layout was not understood.');
  for (let i = 0; i < vc; i++) {
    const start = r.pos;
    const nl2 = r.char(); if (nl2 < 0 || nl2 > 7) throw new Error('Bad variable name length at offset ' + start);
    const name = hpstr(Array.from(r.u(nl2)));
    const level = r.i2(); const flags = r.i2();
    const vstart = r.pos;
    const value = readVartype(r, ctx);
    S.vars.push({ name, level, flags, value, off: start, len: r.pos - start, valueLen: r.pos - vstart });
  }
  r.section('Variable menu, return stack & error trapping');
  r.i4(); r.u(7); r.i4(); r.i4(); for (let i = 0; i < 6; i++) { const c = r.char(); r.u(c); } r.i4();
  const rtn = r.i4(); S.rtnLevel = rtn;
  r.bool(); r.bool();
  S.rtnStack = []; S.rtnPos = r.pos;
  if (ver >= 47) for (let i = 0; i < rtn; i++) { const p = r.i4(); const line = r.i4(); S.rtnStack.push({ prgm: ((p & 0x03ffffff) << 6) >> 6, line, p }); }
  r.bool(); r.bool();
  if (ver >= 55) { r.i4(); r.i4(); r.i4(); r.bool(); }
  if (ver >= 56) S.trapTrace = readVartype(r, ctx);
  r.section('Solver & integrator state');
  const mathStart = r.pos;
  r.closeSections();
  const total = u8.length;
  // sanity checks: trailer
  // The core state ends with magic+version; DM42 (and others) may append platform data after it.
  let trailer = total - 8;
  const isTrailer = o => o >= mathStart && o + 8 <= total && r.dv.getInt32(o, true) === 0x466b3432 && r.dv.getInt32(o + 4, true) === ver;
  if (!isTrailer(trailer)) {
    const exp = trailer - 1; // search backwards from the end for the magic+version
    for (let o = total - 8; o >= mathStart + 1000; o--) if (isTrailer(o)) { trailer = o; break; }
  }
  S.mathBytes = trailer - mathStart;
  S.sections = r.sections;
  S.sections[S.sections.length - 1].end = trailer;
  S.sections.push({ name: 'Trailer (magic + version)', start: trailer, end: trailer + 8 });
  S.shellBytes = total - (trailer + 8);
  if (S.shellBytes > 0) S.sections.push({ name: 'Platform data after core state (DM42 shell)', start: trailer + 8, end: total });
  if (!isTrailer(trailer))
    S.warnings.push('Trailer magic/version not found where expected — parsing may have drifted.');
  const expectMath = r.decimal ? 1048 : 1048 - (15 + 10 + 24) * 8 - 0; // decimal: 1048
  if (r.decimal && S.mathBytes !== expectMath) S.warnings.push('Solver/integrator block is ' + S.mathBytes + ' bytes (expected ' + expectMath + ').');
  S.size = total;
  return S;
}

/* -------------------------------------------------------------- memory model */
function payloadOf(v) {
  switch (v.t) {
    case 'null': return 0;
    case 'real': return 8;
    case 'complex': return 16;
    case 'string': return v.bytes.length;
    case 'realmatrix': { let n = 8 * v.rows * v.cols; for (const e of v.el) if (e.s) n += Math.max(0, e.s.length - 6); return n; }
    case 'complexmatrix': return 16 * v.rows * v.cols;
    case 'list': return 8 + v.items.reduce((a, b) => a + payloadOf(b), 0);
  }
  return 0;
}
function describe(v) {
  switch (v.t) {
    case 'real': return 'real';
    case 'complex': return 'complex';
    case 'string': return 'string[' + v.bytes.length + ']';
    case 'realmatrix': return v.rows + '×' + v.cols + ' real matrix' + (v.el.some(e => e.s) ? ' (with strings)' : '');
    case 'complexmatrix': return v.rows + '×' + v.cols + ' complex matrix';
    case 'list': return 'list[' + v.items.length + ']';
    default: return v.t;
  }
}
function valueText(v, max) {
  max = max || 400;
  let s;
  switch (v.t) {
    case 'real': s = v.x; break;
    case 'complex': s = v.re + ' + ' + v.im + 'i'; break;
    case 'string': s = '"' + hpstr(v.bytes) + '"'; break;
    case 'realmatrix': {
      const rows = [];
      for (let i = 0; i < Math.min(v.rows, 12); i++) {
        const row = [];
        for (let j = 0; j < Math.min(v.cols, 8); j++) { const e = v.el[i * v.cols + j]; row.push(e.s ? '"' + hpstr(e.s) + '"' : e.x); }
        rows.push(row.join('  ') + (v.cols > 8 ? '  …' : ''));
      }
      if (v.rows > 12) rows.push('…');
      s = rows.join('\n'); break;
    }
    case 'complexmatrix': s = v.rows + '×' + v.cols + ' (first: ' + (v.el[0] ? v.el[0].re + ' + ' + v.el[0].im + 'i' : '') + ')'; break;
    case 'list': s = '{ ' + v.items.slice(0, 8).map(x => valueText(x, 40)).join(', ') + (v.items.length > 8 ? ', …' : '') + ' }'; break;
    default: s = '';
  }
  return s.length > max && v.t !== 'realmatrix' ? s.slice(0, max) + '…' : s;
}

/* ------------------------------------------------------------------ analysis */
const VIRTUAL = {
  DevID: 'DM42 hardware type (read-only)',
  GrMod: 'Graphics mode 0/2/3 (read/write)',
  ResX: 'X resolution of the LCD (read-only)',
  ResY: 'Y resolution of the LCD (read-only)',
  Vbat: 'Battery voltage (read-only)',
  RefLCD: 'LCD refresh bit mask (write-controlled)'
};
// role of each command's variable argument
const R = 'r', W = 'w', RW = 'rw';
const VARROLE = {
  STO: W, ASTO: W, XASTO: W, HEAD: W, INPUT: W, DIM: W,
  RCL: R, ARCL: R, VIEW: R, PRV: R, INDEX: R,
  STO_ADD: RW, STO_SUB: RW, STO_MUL: RW, STO_DIV: RW,
  RCL_ADD: RW, RCL_SUB: RW, RCL_MUL: RW, RCL_DIV: RW,
  X_SWAP: RW, ISG: RW, DSE: RW, EDITN: RW, SOLVE: RW, INTEG: RW,
  X_EQ_NN: R, X_NE_NN: R, X_LT_NN: R, X_GT_NN: R, X_LE_NN: R, X_GE_NN: R,
  '0_EQ_NN': R, '0_NE_NN': R, '0_LT_NN': R, '0_GT_NN': R, '0_LE_NN': R, '0_GE_NN': R,
  GETMI: R, PUTMI: RW, GETLI: R, PUTLI: RW,
  LSTO: 'local', LASTO: 'local', LXASTO: 'local',
  CLV: 'clear', LCLV: 'clear', MVAR: 'mvar'
};
const PRGREF = { CLP: 'clp', PRP: 'prp', PGMSLV: 'pgmslv', PGMINT: 'pgmint', PGMSLVi: 'pgmslv', PGMINTi: 'pgmint', PGMVAR: 'pgmvar', VARMENU: 'varmenu', VARMNU1: 'varmenu' };

function analyze(buf, filename) { return analyzeS(parseState(buf), filename); }
function analyzeS(S, filename) {
  const A = { file: filename || '', size: S.size, state: S, warnings: S.warnings.slice() };

  /* ---- programs ---- */
  const nameToProg = new Map();
  const programs = S.progs.map((p, idx) => {
    const labels = [], locals = [];
    p.instrs.forEach((ins, k) => {
      ins.line = k + 1; ins.text = insText(ins);
      if (ins.cmd === C.CMD_LBL && ins.arg.type === AT.STR) labels.push({ name: hpstr(ins.arg.text), line: ins.line });
      else if (ins.cmd === C.CMD_LBL) locals.push({ name: argText(ins.cmd, ins.arg), line: ins.line });
    });
    const catSize = { labels: 0, calls: 0, strings: 0, numbers: 0, vars: 0, other: 0 };
    let instBytes = 0;
    for (const ins of p.instrs) {
      instBytes += ins.len;
      const s = sym(ins.cmd);
      if (ins.cmd === C.CMD_LBL) catSize.labels += ins.len;
      else if (ins.cmd === C.CMD_GTO || ins.cmd === C.CMD_XEQ) catSize.calls += ins.len;
      else if (ins.cmd === C.CMD_STRING || ins.cmd === C.CMD_XSTR) catSize.strings += ins.len;
      else if (ins.cmd === C.CMD_NUMBER) catSize.numbers += ins.len;
      else if (VARROLE[s] || ARGN[CMDS[ins.cmd].arg] === 'ARG_VAR') catSize.vars += ins.len;
      else catSize.other += ins.len;
    }
    const prog = {
      index: idx, start: p.start, size: p.end - p.start, endBytes: p.end - p.endOff, nulls: p.nulls,
      instrs: p.instrs, labels, localLabels: locals, lines: p.instrs.length, cat: catSize,
      locked: !!S.locked[idx], name: labels.length ? labels[0].name : null
    };
    for (const l of labels) if (!nameToProg.has(l.name)) nameToProg.set(l.name, idx);
    return prog;
  });
  programs.forEach((p, i) => {
    if (!p.name) p.display = i === programs.length - 1 ? '.END.' : '(unnamed ' + (i + 1) + ')';
    else p.display = p.name;
  });
  A.programs = programs;

  /* ---- variables ---- */
  const varByName = new Map();
  const vars = S.vars.map((v, i) => {
    const o = { index: i, name: v.name, level: v.level, flags: v.flags, value: v.value, fileBytes: v.len, kind: describe(v.value), shared: !!v.value.sharedRef };
    o.payload = v.value.sharedRef ? 0 : payloadOf(v.value);
    o.nameBytes = v.name.length + 1;
    o.scope = v.level >= 0 ? 'local' : 'global';
    o.hidden = (v.flags & 1) !== 0; o.private = (v.flags & 4) !== 0; o.hiding = (v.flags & 2) !== 0;
    if (v.level < 0 || !varByName.has(v.name)) varByName.set(v.name, o);
    return o;
  });
  A.vars = vars;

  /* ---- references ---- */
  const builtin = new Set(); for (let i = 0; i < NCMD; i++) { const n = cmdName(i); if (n) builtin.add(n); }
  const callEdges = new Map();   // key src|dst|kind -> {src,dst,kind,count,lines}
  const useEdges = new Map();    // key prog|var|mode -> ...
  const progExt = [];            // unresolved program refs
  const unresolvedProgs = new Map();
  const varNodes = new Map();    // name -> {name, kind}
  const registers = new Map();   // register number -> {reads,writes}
  const localDefs = new Set();
  const dynamic = [];
  const mvars = new Map();       // prog -> [names]
  const addEdge = (map, key, o, line) => {
    let e = map.get(key); if (!e) { e = Object.assign({ count: 0, lines: [] }, o); map.set(key, e); }
    e.count++; if (e.lines.length < 40) e.lines.push(line); return e;
  };
  for (const p of programs) {
    p.refs = { calls: 0, internal: 0, dynamic: 0, regs: new Set() };
    for (const ins of p.instrs) {
      const s = sym(ins.cmd), a = ins.arg, c = ins.cmd;
      const isLblRef = c === C.CMD_GTO || c === C.CMD_XEQ ||
        (c >= C.CMD_KEY1G && c <= C.CMD_KEYn6X) || (c >= C.CMD_ASGN01 && c <= C.CMD_ASGNn18);
      if (isLblRef) {
        let kind = c === C.CMD_XEQ ? 'call' : c === C.CMD_GTO ? 'goto' : (c >= C.CMD_ASGN01 && c <= C.CMD_ASGNn18) ? 'assign' : 'key';
        if (a.type === AT.STR) {
          const nm = hpstr(a.text); const tgt = nameToProg.get(nm);
          ins.ref = tgt !== undefined ? { t: 'prog', i: tgt, label: nm } : { t: 'ext', name: nm };
          if (tgt !== undefined) {
            if (tgt === p.index && (kind === 'call' || kind === 'goto')) { p.refs.internal++; }
            addEdge(callEdges, p.index + '|' + tgt + '|' + kind, { src: p.index, dst: tgt, kind }, ins.line);
            p.refs.calls++;
          } else {
            const ext = builtin.has(nm) ? 'builtin' : 'unresolved';
            addEdge(callEdges, p.index + '|x:' + nm + '|' + kind, { src: p.index, dst: 'x:' + nm, kind, ext, extName: nm }, ins.line);
            if (!unresolvedProgs.has(nm)) unresolvedProgs.set(nm, { name: nm, ext, from: [] });
            unresolvedProgs.get(nm).from.push({ prog: p.index, line: ins.line, kind });
          }
        } else if (a.type === AT.IND_STR || a.type === AT.IND_NUM || a.type === AT.IND_STK) {
          p.refs.dynamic++; dynamic.push({ prog: p.index, line: ins.line, text: ins.text });
          if (a.type === AT.IND_STR) noteVar(p, ins, hpstr(a.text), R, 'ind');
          else if (a.type === AT.IND_NUM) noteReg(p, ins, a.val, R);
        } else {
          p.refs.internal++;
          if ((c === C.CMD_GTO || c === C.CMD_XEQ) && (a.type === AT.NUM || a.type === AT.LCLBL)) ins.ref = { t: 'local', name: argText(c, a) };
        }
        continue;
      }
      if (PRGREF[s] !== undefined && (a.type === AT.STR || a.type === AT.IND_STR)) {
        const nm = hpstr(a.text);
        if (a.type === AT.IND_STR) { noteVar(p, ins, nm, R, 'ind'); p.refs.dynamic++; continue; }
        const tgt = nameToProg.get(nm); const kind = PRGREF[s];
        ins.ref = tgt !== undefined ? { t: 'prog', i: tgt, label: nm } : { t: 'ext', name: nm };
        if (tgt !== undefined) addEdge(callEdges, p.index + '|' + tgt + '|' + kind, { src: p.index, dst: tgt, kind }, ins.line);
        else {
          addEdge(callEdges, p.index + '|x:' + nm + '|' + kind, { src: p.index, dst: 'x:' + nm, kind, ext: 'unresolved', extName: nm }, ins.line);
          if (!unresolvedProgs.has(nm)) unresolvedProgs.set(nm, { name: nm, ext: 'unresolved', from: [] });
          unresolvedProgs.get(nm).from.push({ prog: p.index, line: ins.line, kind });
        }
        continue;
      }
      const role = VARROLE[s];
      const isVarArg = role || ARGN[CMDS[c].arg] === 'ARG_VAR';
      if (!isVarArg) continue;
      const rr = role && role !== 'local' && role !== 'clear' && role !== 'mvar' ? role : null;
      const mode = rr || (role === 'local' ? 'local' : role === 'clear' ? 'clear' : role === 'mvar' ? 'mvar' : R);
      if (a.type === AT.STR) noteVar(p, ins, hpstr(a.text), mode);
      else if (a.type === AT.IND_STR) { noteVar(p, ins, hpstr(a.text), R, 'ind'); p.refs.dynamic++; }
      else if (a.type === AT.NUM && ARGN[CMDS[c].arg] !== 'ARG_NUM9' && (ARGN[CMDS[c].arg] === 'ARG_VAR' || ARGN[CMDS[c].arg] === 'ARG_REAL')) noteReg(p, ins, a.val, mode);
      else if (a.type === AT.IND_NUM) { noteReg(p, ins, a.val, R); p.refs.dynamic++; }
    }
  }
  function noteVar(p, ins, name, mode, via) {
    ins.ref = { t: 'var', name };
    if (mode === 'local') localDefs.add(p.index + '|' + name);
    if (mode === 'mvar') { if (!mvars.has(p.index)) mvars.set(p.index, []); mvars.get(p.index).push(name); }
    addEdge(useEdges, p.index + '|v:' + name + '|' + mode + (via ? '|ind' : ''), { prog: p.index, name, mode, via }, ins.line);
    if (!varNodes.has(name)) varNodes.set(name, { name });
  }
  function noteReg(p, ins, n, mode) {
    const name = 'R' + two(n);
    ins.ref = { t: 'reg', n };
    p.refs.regs.add(n);
    if (!registers.has(n)) registers.set(n, { n, r: 0, w: 0 });
    const g = registers.get(n); if (mode === R || mode === RW) g.r++; if (mode === W || mode === RW) g.w++;
    addEdge(useEdges, p.index + '|r:' + name + '|' + mode, { prog: p.index, name, mode, reg: n }, ins.line);
  }

  // classify variable nodes
  const locals = new Set([...localDefs].map(x => x.split('|').slice(1).join('|')));
  const writtenNames = new Set(); for (const e of useEdges.values()) if (e.reg === undefined && (e.mode === 'w' || e.mode === 'rw')) writtenNames.add(e.name);
  const mvarNames = new Set(); for (const l of mvars.values()) l.forEach(n => mvarNames.add(n));
  const classify = name => {
    if (varByName.has(name)) return 'stored';
    if (VIRTUAL[name] !== undefined) return 'virtual';
    if (locals.has(name)) return 'local';
    if (mvarNames.has(name)) return 'param';
    if (writtenNames.has(name)) return 'temp';
    return 'unresolved';
  };
  A.varNodes = [...varNodes.values()].map(v => Object.assign(v, { kind: classify(v.name) }));
  const vk = new Map(A.varNodes.map(v => [v.name, v.kind]));
  // usage summary per stored var
  const usage = new Map();
  for (const e of useEdges.values()) {
    if (e.reg !== undefined) continue;
    if (!usage.has(e.name)) usage.set(e.name, { r: 0, w: 0, progs: new Set(), modes: new Set() });
    const u = usage.get(e.name); u.progs.add(e.prog); u.modes.add(e.mode);
    if (e.mode === R || e.mode === RW) u.r += e.count;
    if (e.mode === W || e.mode === RW) u.w += e.count;
  }
  for (const v of vars) {
    const u = usage.get(v.name);
    v.usedBy = u ? [...u.progs] : [];
    v.reads = u ? u.r : 0; v.writes = u ? u.w : 0;
    v.referenced = !!u;
  }
  A.callEdges = [...callEdges.values()];
  A.useEdges = [...useEdges.values()];
  A.registers = [...registers.values()].sort((a, b) => a.n - b.n);
  A.unresolvedProgs = [...unresolvedProgs.values()];
  A.dynamic = dynamic;
  A.virtual = VIRTUAL;
  A.mvars = mvars;

  /* ---- who calls whom ---- */
  const calledBy = programs.map(() => new Set());
  for (const e of A.callEdges) if (typeof e.dst === 'number' && e.src !== e.dst) calledBy[e.dst].add(e.src);
  programs.forEach((p, i) => {
    p.calledBy = [...calledBy[i]];
    p.calls = [...new Set(A.callEdges.filter(e => e.src === i && typeof e.dst === 'number' && e.dst !== i && (e.kind === 'call' || e.kind === 'goto')).map(e => e.dst))];
  });

  /* ---- custom menu entries (entry points) ---- */
  A.customMenu = [];
  S.customMenu.forEach((row, ri) => row.forEach((t, ci) => {
    if (!t) return;
    const prog = nameToProg.get(t);
    A.customMenu.push({ row: ri + 1, key: ci + 1, label: t, prog: prog === undefined ? null : prog });
  }));
  (S.progMenu || []).forEach((a, i) => {
    if (a.type !== AT.STR || !a.length) return;
    const t = hpstr(a.text); const prog = nameToProg.get(t);
    A.customMenu.push({ row: 0, key: i + 1, label: t, prog: prog === undefined ? null : prog, kind: S.progMenuGto[i] ? 'prog-menu GTO' : 'prog-menu XEQ' });
  });
  for (const m of A.customMenu) if (m.prog !== null) { programs[m.prog].menu = programs[m.prog].menu || []; programs[m.prog].menu.push(m); }

  /* ---- variable → variable dependencies ---- */
  const vv = new Map();
  const byProg = new Map();
  for (const e of A.useEdges) {
    if (e.reg !== undefined) continue;
    if (!byProg.has(e.prog)) byProg.set(e.prog, { r: new Set(), w: new Set() });
    const g = byProg.get(e.prog);
    if (e.mode === R || e.mode === RW) g.r.add(e.name);
    if (e.mode === W || e.mode === RW || e.mode === 'local') g.w.add(e.name);
  }
  for (const [pi, g] of byProg) for (const a of g.r) for (const b of g.w) {
    if (a === b) continue;
    const k = a + '→' + b; let e = vv.get(k); if (!e) { e = { src: a, dst: b, progs: [] }; vv.set(k, e); }
    e.progs.push(pi);
  }
  // pointer variables: a stored string naming another stored variable
  const ptrs = [];
  for (const v of vars) if (v.value.t === 'string' && v.scope === 'global') {
    const t = hpstr(v.value.bytes);
    if (t !== v.name && varByName.has(t)) ptrs.push({ src: v.name, dst: t });
  }
  A.varDeps = [...vv.values()]; A.varPointers = ptrs;

  /* ---- memory summary ---- */
  const progPayload = programs.reduce((a, p) => a + p.size, 0);
  A.mem = {
    sections: S.sections.map(s => ({ name: s.name, bytes: s.end - s.start, start: s.start })),
    programs: { bytes: progPayload, count: programs.length, lines: programs.reduce((a, p) => a + p.lines, 0) },
    variables: {
      count: vars.length, fileBytes: vars.reduce((a, v) => a + v.fileBytes, 0),
      payload: vars.reduce((a, v) => a + v.payload, 0), nameBytes: vars.reduce((a, v) => a + v.nameBytes, 0)
    },
    regs: (() => { const rg = varByName.get('REGS'); return rg && rg.value.t === 'realmatrix' ? rg.value.rows * rg.value.cols : 0; })()
  };
  A.stack = { depth: S.sp + 1, items: S.stack.map(x => valueText(x)), lastx: valueText(S.lastx), alpha: hpstr(S.alpha) };
  A.current = { prgm: S.currentPrgm, line: S.pcLine };
  const STATSYM = new Set(['SIGMAADD','SIGMASUB','CLSIGMA','MEAN','WMEAN','SDEV','SLOPE','YINT','CORR','FCSTX','FCSTY','LINF','LOGF','EXPF','PWRF','BEST','SUM','SIGMAREG','SIGMAREG?','LINSIGMA','ALLSIGMA','SX','SY']);
  A.statsUse = programs.filter(p => p.instrs.some(i => STATSYM.has(sym(i.cmd)))).map(p => p.index);
  A.sigmaReg = S.sigmaReg;
  A.flagsSet = S.flags.map((f, i) => (f ? i : -1)).filter(i => i >= 0);
  A.helpers = { valueText, describe, hpstr, payloadOf };
  return A;
}

/* ===================================================================== transfer model */
const DEPKINDS = new Set(['call', 'goto', 'varmenu', 'pgmint', 'pgmslv', 'pgmvar', 'key', 'assign']);
const deepEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const globalVar = (A, n) => A.vars.find(v => v.scope === 'global' && v.name === n);

/** Everything the given programs / variables need (dir 'down') or everything that needs them (dir 'up'). */
function closure(A, rootProgs, rootVars, dir) {
  const progs = new Set(), vars = new Set(), regs = new Set(), ext = new Set();
  const pq = [...rootProgs]; for (const p of pq) progs.add(p);
  const vq = [...rootVars]; for (const v of vq) vars.add(v);
  if (dir === 'up') {
    const users = new Map(); for (const e of A.useEdges) if (e.reg === undefined) { if (!users.has(e.name)) users.set(e.name, new Set()); users.get(e.name).add(e.prog); }
    for (const v of rootVars) for (const p of users.get(v) || []) if (!progs.has(p)) { progs.add(p); pq.push(p); }
    while (pq.length) { const p = pq.pop(); for (const e of A.callEdges) if (e.dst === p && DEPKINDS.has(e.kind) && !progs.has(e.src)) { progs.add(e.src); pq.push(e.src); } }
    for (const m of A.varPointers) if (vars.has(m.dst) && !vars.has(m.src)) vars.add(m.src);
    return { progs, vars, regs, ext };
  }
  while (pq.length) {
    const p = pq.pop();
    for (const e of A.callEdges) if (e.src === p && DEPKINDS.has(e.kind)) {
      if (typeof e.dst === 'number') { if (!progs.has(e.dst)) { progs.add(e.dst); pq.push(e.dst); } } else ext.add(e.extName);
    }
    for (const e of A.useEdges) if (e.prog === p) { if (e.reg !== undefined) regs.add(e.reg); else if (!vars.has(e.name)) { vars.add(e.name); vq.push(e.name); } }
  }
  while (vq.length) { const v = vq.pop(); for (const m of A.varPointers) if (m.src === v && !vars.has(m.dst)) { vars.add(m.dst); vq.push(m.dst); } }
  return { progs, vars, regs, ext };
}
/** Names that are really stored global variables (excludes virtual, local, temp, ...). */
function storedNames(A, names) { return [...names].filter(n => globalVar(A, n)).sort(); }

function progKeyNames(p) { return p.labels.map(l => l.name); }
const progSig = p => JSON.stringify([p.labels.map(l => l.name), p.instrs.map(i => i.text)]);

function emptyState(templateBuf) {
  const S = parseState(templateBuf);
  S.warnings = [];
  S.progs = [{ start: 0, end: 3, endOff: 0, nulls: 0, instrs: [], raw: new Uint8Array([0xC0, 0x00, 0x0D]) }];
  S.nprogs = 1; S.locked = [false]; S.vars = [];
  { const dv = { name: 'REGS', level: -1, flags: 0, value: { t: 'realmatrix', rows: 25, cols: 1, el: Array.from({ length: 25 }, () => zeroRegElem(S.decimal)) }, raw: new Uint8Array(0), off: 0, len: 0 }; S.vars.push(dv); serializeRegs(S, dv); }
  S.customMenu = S.customMenu.map(row => row.map(() => ''));
  S.progMenu = S.progMenu.map(() => ({ type: AT.NONE })); S.progMenuGto = S.progMenuGto.map(() => false);
  S.sp = S.sp; S.lastx = { t: 'real', x: '0' }; S.alpha = []; S.alphaLen = 0;
  S.currentPrgm = 0; S.pcLine = 0; S.highlightRow = 0;
  S.mode.running = false; S.rtnLevel = 0; S.rtnStack = [];
  S.modified = true; S.empty = true; S.cleanStack = true; S.cleanMenus = true;
  S.stack = S.stack.map(() => ({ t: 'real', x: '0' }));
  relayout(S);
  return S;
}

/** Keep raw bytes of every program / variable, then recompute offsets, section sizes, total size. */
function relayout(S) {
  prepSections(S);
  for (const p of S.progs) if (!p.raw) p.raw = S.u8.slice(p.start, p.end);
  for (const v of S.vars) if (!v.raw) v.raw = S.u8.slice(v.off, v.off + v.len);
  let pos = 0;
  for (const sec of S.sections) {
    sec.start = pos;
    if (sec.name.startsWith('Programs')) {
      let q = pos + 4; for (const p of S.progs) { p.start = q; q += p.raw.length; p.end = q; p.endOff = q - (p.endBytes3 || 3); }
      sec.end = q; S.progBytes = q - pos - 4;
    } else if (sec.name === 'Variables') {
      let q = pos + 4; for (const v of S.vars) { v.off = q; v.len = v.raw.length; q += v.len; }
      sec.end = q;
    } else if (sec.name.startsWith('Program metadata')) sec.end = pos + 12 + (S.version >= 49 ? S.progs.length : 0);
    else sec.end = pos + sec.len;
    pos = sec.end;
  }
  S.size = pos; S.nprogs = S.progs.length;
}
function prepSections(S) { for (const sec of S.sections) if (sec.len === undefined) { sec.len = sec.end - sec.start; sec.o0 = sec.start; } }

function cloneProg(S, p) {
  return { instrs: structuredClone(p.instrs), nulls: p.nulls, raw: new Uint8Array(p.raw || S.u8.subarray(p.start, p.end)), endBytes3: p.end - p.endOff, start: 0, end: 0, endOff: 0, locked: false };
}

/** Plan for moving/copying the roots (and everything they need) from srcA to dstA. */
function planTransfer(srcA, dstA, rootProgs, rootVars) {
  const cl = closure(srcA, rootProgs, rootVars, 'down');
  const items = [];
  const dstLabels = new Map(); dstA.programs.forEach(p => p.labels.forEach(l => { if (!dstLabels.has(l.name)) dstLabels.set(l.name, p.index); }));
  for (const i of [...cl.progs].sort((a, b) => a - b)) {
    const p = srcA.programs[i]; let hit = null;
    for (const n of progKeyNames(p)) if (dstLabels.has(n)) { hit = dstLabels.get(n); break; }
    let status = 'new', dstIndex = null;
    if (hit !== null) { dstIndex = hit; status = progSig(srcA.programs[i]) === progSig(dstA.programs[hit]) ? 'identical' : 'conflict'; }
    items.push({ kind: 'prog', key: 'p:' + i, srcIndex: i, name: p.display, status, dstIndex, root: rootProgs.includes(i), bytes: p.size });
  }
  const names = storedNames(srcA, cl.vars);
  for (const n of names) {
    const sv = globalVar(srcA, n), dv = globalVar(dstA, n);
    const status = !dv ? 'new' : deepEq(sv.value, dv.value) ? 'identical' : 'conflict';
    items.push({ kind: 'var', key: 'v:' + n, name: n, status, root: rootVars.includes(n), bytes: sv.fileBytes, info: sv.kind });
  }
  const notes = [];
  if (cl.regs.size) {
    const dsz = (() => { const v = regsVar(dstA); return v ? v.value.rows * v.value.cols : 0; })();
    for (const n of [...cl.regs].sort((a, b) => a - b)) {
      const se = regValue(srcA, n), de = regValue(dstA, n);
      if (!se) continue;
      const nm = 'R' + String(n).padStart(2, '0');
      let status = 'new';
      if (de) status = elemKey(de) === elemKey(se) ? 'identical' : (elemKey(de) === 'x:0' ? 'new' : 'conflict');
      else if (elemKey(se) === 'x:0') status = 'identical';
      items.push({ kind: 'reg', key: 'r:' + n, regIndex: n, name: nm, status, root: false, bytes: 0, info: se.s ? '"' + hpstr(se.s) + '"' : se.x, dstInfo: de ? (de.s ? '"' + hpstr(de.s) + '"' : de.x) : '(not allocated)' });
    }
    const mx = Math.max(...[...cl.regs]) + 1;
    if (mx > dsz) notes.push('REGS in the target ' + (dsz ? 'grows from ' + dsz + ' to ' + mx : 'is created with ' + mx) + ' registers if the register values are copied.');
    notes.push('Only the register entries used (' + [...cl.regs].sort((a, b) => a - b).map(n => 'R' + String(n).padStart(2, '0')).join(', ') + ') are transferred, not the whole REGS matrix.');
  }
  if (!!srcA.state.decimal !== !!dstA.state.decimal) notes.push('The two states use different number formats (decimal vs binary); values are compared and shown correctly, but writing a state file would need a conversion.');
  const nonStored = [...cl.vars].filter(n => !globalVar(srcA, n)).sort();
  if (nonStored.length) notes.push('Referenced but not stored in the source (not transferred): ' + nonStored.join(', '));
  if (cl.ext.size) notes.push('Calls programs that do not exist in the source either: ' + [...cl.ext].sort().join(', '));
  const unresolvedInDst = [];
  return { items, notes, closure: cl };
}

/** Which items may be removed from the source after a move / delete? Items still needed by staying items are kept.
 *  forceRoots: explicitly selected items are removed even if still needed (delete); then `dangling` lists what breaks. */
function planRemoval(srcA, items, actions, forceRoots) {
  const cand = items.filter(it => { const a = actions[it.key]; return it.status === 'identical' ? true : (a === 'copy' || a === 'overwrite'); });
  const progs = new Set(cand.filter(i => i.kind === 'prog').map(i => i.srcIndex));
  const vars = new Set(cand.filter(i => i.kind === 'var').map(i => i.name));
  const kept = new Map();
  const rootP = new Set(items.filter(i => i.kind === 'prog' && i.root).map(i => i.srcIndex));
  const rootV = new Set(items.filter(i => i.kind === 'var' && i.root).map(i => i.name));
  const dropP = (i, why) => { if (forceRoots && rootP.has(i)) return false; progs.delete(i); kept.set('p:' + i, why); return true; };
  const dropV = (n, why) => { if (forceRoots && rootV.has(n)) return false; vars.delete(n); kept.set('v:' + n, why); return true; };
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of srcA.callEdges) if (DEPKINDS.has(e.kind) && typeof e.dst === 'number' && progs.has(e.dst) && !progs.has(e.src) && e.src !== e.dst)
      if (dropP(e.dst, 'still called by ' + srcA.programs[e.src].display)) changed = true;
    for (const m of srcA.customMenu) if (m.prog !== null && progs.has(m.prog) && !rootP.has(m.prog))
      if (dropP(m.prog, 'assigned to a menu key')) changed = true;
    for (const e of srcA.useEdges) if (e.reg === undefined && vars.has(e.name) && !progs.has(e.prog))
      if (dropV(e.name, 'still used by ' + srcA.programs[e.prog].display)) changed = true;
    for (const m of srcA.varPointers) if (vars.has(m.dst) && !vars.has(m.src))
      if (dropV(m.dst, 'still pointed to by ' + m.src)) changed = true;
  }
  const dangling = [];
  if (forceRoots) {
    for (const i of progs) if (rootP.has(i)) {
      for (const e of srcA.callEdges) if (DEPKINDS.has(e.kind) && e.dst === i && !progs.has(e.src)) dangling.push(srcA.programs[i].display + ' is still called by ' + srcA.programs[e.src].display);
      for (const m of srcA.customMenu) if (m.prog === i) dangling.push(srcA.programs[i].display + ' is still assigned to a menu key');
    }
    for (const n of vars) if (rootV.has(n)) for (const e of srcA.useEdges) if (e.reg === undefined && e.name === n && !progs.has(e.prog)) { dangling.push(n + ' is still used by ' + srcA.programs[e.prog].display); break; }
  }
  return { progs, vars, kept, dangling: [...new Set(dangling)] };
}

/** Items for a delete: the selection and, optionally, everything it needs. */
function planDelete(A, rootProgs, rootVars, withDeps) {
  const cl = withDeps ? closure(A, rootProgs, rootVars, 'down') : { progs: new Set(rootProgs), vars: new Set(rootVars) };
  const items = [];
  for (const i of [...cl.progs].sort((a, b) => a - b)) items.push({ kind: 'prog', key: 'p:' + i, srcIndex: i, name: A.programs[i].display, status: 'new', root: rootProgs.includes(i), bytes: A.programs[i].size });
  for (const n of storedNames(A, cl.vars)) { const v = globalVar(A, n); items.push({ kind: 'var', key: 'v:' + n, name: n, status: 'new', root: rootVars.includes(n), bytes: v.fileBytes, info: v.kind }); }
  return { items };
}
function applyDelete(A, items, actions) {
  const S = A.state; prepSections(S);
  const rem = planRemoval(A, items, actions, true);
  for (const i of [...rem.progs].sort((a, b) => b - a)) {
    S.progs.splice(i, 1); S.locked.splice(i, 1);
    if (S.currentPrgm > i) S.currentPrgm--; else if (S.currentPrgm === i) S.currentPrgm = 0;
  }
  if (S.progs.length === 0) { S.progs.push({ instrs: [], nulls: 0, raw: new Uint8Array([0xC0, 0x00, 0x0D]), start: 0, end: 3, endOff: 0 }); S.locked.push(false); }
  S.vars = S.vars.filter(v => !(v.level < 0 && rem.vars.has(v.name)));
  S.modified = true; relayout(S);
  return rem;
}

/* ---- numbered registers (rows of the REGS matrix) ---- */
const zeroRegElem = decimal => { const raw = new Uint8Array(decimal ? 16 : 8); if (decimal) { raw[14] = 0x40; raw[15] = 0x30; } return { x: '0', raw }; };
const zeroElem = decimal => { const raw = new Uint8Array(decimal ? 16 : 8); if (decimal) { raw[14] = 0x40; raw[15] = 0x30; } return { x: '0', raw }; };
const elemKey = e => e ? (e.s ? 's:' + e.s.join(',') : 'x:' + e.x) : 'x:0';
const regsVar = A => A.vars.find(v => v.scope === 'global' && v.name === 'REGS' && v.value.t === 'realmatrix');
function regValue(A, n) { const v = regsVar(A); return v && n < v.value.rows * v.value.cols ? v.value.el[n] : null; }
function serializeRegs(S, v) {
  const m = v.value, n = m.rows * m.cols;
  const head = new Uint8Array(1 + v.name.length + 4 + 1 + 8); let p = 0;
  head[p++] = v.name.length; for (const ch of v.name) head[p++] = ch.charCodeAt(0);
  head[p++] = v.level & 255; head[p++] = (v.level >> 8) & 255; head[p++] = v.flags & 255; head[p++] = (v.flags >> 8) & 255;
  head[p++] = 3; const dv = new DataView(head.buffer); dv.setInt32(p, m.rows, true); dv.setInt32(p + 4, m.cols, true);
  const flags = new Uint8Array(n); m.el.forEach((e, i) => flags[i] = e.s ? 1 : 0);
  let tot = head.length - 0 + n; for (const e of m.el) tot += e.raw.length;
  const out = new Uint8Array(tot); out.set(head.subarray(0, p + 8), 0); let q = p + 8; out.set(flags, q); q += n;
  for (const e of m.el) { out.set(e.raw, q); q += e.raw.length; }
  v.raw = out.subarray(0, q); v.len = q; v.valueLen = q - (1 + v.name.length + 4);
}

/** Apply plan to the *states* (mutates S objects). actions: key -> 'copy' | 'overwrite' | 'skip'. */
function applyTransfer(srcA, dstA, items, actions, move) {
  const D = dstA.state; prepSections(D);
  const Sx = srcA.state;
  const conv = Sx.decimal !== D.decimal; const convRaw = new Map();
  {
    for (const it of items) {
      if (it.kind !== 'var') continue;
      const act = actions[it.key] || (it.status === 'new' ? 'copy' : 'skip');
      if (act === 'skip' || it.status === 'identical') continue;
      const sv = Sx.vars.find(v => v.level < 0 && v.name === it.name); if (!sv) continue;
      if (!conv && !hasShared(sv.value)) continue;
      try { convRaw.set(it.name, convertVarRaw(sv.raw || Sx.u8.subarray(sv.off, sv.off + sv.len), sv.valueLen, sv.value, D.decimal)); }
      catch (e) { throw new Error('Cannot convert variable ' + it.name + ' to the target number format (' + e.message + ')'); }
    }
  }
  for (const it of items) {
    if (it.kind === 'reg') continue;
    const act = actions[it.key] || (it.status === 'new' ? 'copy' : 'skip');
    if (act === 'skip' || (it.status === 'identical')) continue;
    if (it.kind === 'prog') {
      const np = cloneProg(Sx, Sx.progs[it.srcIndex]);
      if (it.status === 'conflict' && act === 'overwrite') {
        np.locked = !!D.locked[it.dstIndex]; D.progs[it.dstIndex] = np;
      } else {
        const last = D.progs[D.progs.length - 1]; const atEnd = last && !last.instrs.length;
        const at = atEnd ? D.progs.length - 1 : D.progs.length;
        D.progs.splice(at, 0, np); D.locked.splice(at, 0, false);
        if (D.currentPrgm >= at) D.currentPrgm++;
      }
    } else {
      const sv = Sx.vars.find(v => v.level < 0 && v.name === it.name); if (!sv) continue;
      const nv = { name: sv.name, level: sv.level, flags: sv.flags, value: structuredClone(sv.value), raw: new Uint8Array(convRaw.get(it.name) || sv.raw || Sx.u8.subarray(sv.off, sv.off + sv.len)), off: 0, len: sv.len, valueLen: sv.valueLen };
      if (convRaw.has(it.name)) { nv.len = nv.raw.length; nv.valueLen = nv.raw.length - (sv.len - sv.valueLen); }
      delete nv.value.sharedRef; delete nv.value.sharedDef;
      const di = D.vars.findIndex(v => v.level < 0 && v.name === it.name);
      if (di >= 0) D.vars[di] = nv; else D.vars.push(nv);
    }
  }
  const regItems = items.filter(it => it.kind === 'reg' && ['copy', 'overwrite'].includes(actions[it.key]) && it.status !== 'identical');
  if (regItems.length) {
    const mx = Math.max(...regItems.map(i => i.regIndex)) + 1;
    let dv = D.vars.find(v => v.level < 0 && v.name === 'REGS' && v.value.t === 'realmatrix');
    if (!dv) { dv = { name: 'REGS', level: -1, flags: 0, value: { t: 'realmatrix', rows: 0, cols: 1, el: [] }, raw: new Uint8Array(0), off: 0, len: 0 }; D.vars.push(dv); }
    const m = dv.value;
    if (m.cols === 1) {
      while (m.el.length < mx) m.el.push(zeroElem(D.decimal));
      m.rows = m.el.length;
      for (const it of regItems) { const se = regValue(srcA, it.regIndex); if (se) { const ne = structuredClone(se); if (conv) ne.raw = elemRaw(ne, D.decimal); m.el[it.regIndex] = ne; } }
      serializeRegs(D, dv);
    }
  }
  D.modified = true; D.empty = false; relayout(D);
  let removed = null;
  if (move) {
    const rem = planRemoval(srcA, items, actions); prepSections(Sx);
    removed = rem;
    const dropIdx = [...rem.progs].sort((a, b) => b - a);
    for (const i of dropIdx) {
      Sx.progs.splice(i, 1); Sx.locked.splice(i, 1);
      if (Sx.currentPrgm > i) Sx.currentPrgm--; else if (Sx.currentPrgm === i) Sx.currentPrgm = 0;
    }
    if (Sx.progs.length === 0) { Sx.progs.push({ instrs: [], nulls: 0, raw: new Uint8Array([0xC0, 0x00, 0x0D]), start: 0, end: 3, endOff: 0 }); Sx.locked.push(false); }
    Sx.vars = Sx.vars.filter(v => !(v.level < 0 && rem.vars.has(v.name)));
    Sx.modified = true; relayout(Sx);
  }
  return removed;
}


/* ------------------------------------------------------ program files (.raw / .txt) */
/** Raw bytes of program i of a state (HP-42S raw format, ending with END — identical to what a .raw file holds). */
function progBytes(S, p) { return p.raw || S.u8.slice(p.start, p.end); }
/** Concatenated raw bytes of the given programs. */
function exportRaw(S, idxs) { return cat(idxs.map(i => progBytes(S, S.progs[i]))); }
/** Plain-text listing of the given programs (one instruction per line, same wording as the disassembly). */
function exportText(A, idxs) {
  const out = [];
  for (const i of idxs) {
    const p = A.programs[i]; const pad = n => String(n).padStart(2, '0');
    out.push(pad(0) + ' { ' + p.size + '-Byte Prgm }');
    for (const ins of p.instrs) out.push(pad(ins.line) + ' ' + ins.text.replace(/\n/g, '[LF]'));
    out.push(pad(p.instrs.length + 1) + ' .END.');
    out.push('');
  }
  return out.join('\n');
}
/** Build a throw-away state (cloned from the template's settings) that holds exactly the programs of a .raw file,
 *  so that the normal transfer machinery can import them. */
/** Decode raw bytes into program objects (each ends with END; a final program without END gets one). */
function progsFromRaw(rawBuf) {
  const u8 = new Uint8Array(rawBuf);
  const r = new Reader(u8.slice().buffer); r.allowTail = true;
  const progs = decodeStream(r, Infinity);
  const real = progs.filter(p => p.instrs.length || !p.noEnd);
  const END = [0xC0, 0x00, 0x0D];
  const raw = u8.slice();
  return { progs: real.map(p => ({ instrs: p.instrs, nulls: p.nulls, raw: p.noEnd ? cat([raw.subarray(p.start, p.end), new Uint8Array(END)]) : raw.slice(p.start, p.end),
    endBytes3: p.noEnd ? 3 : p.end - p.endOff, start: 0, end: 0, endOff: 0 })), tail: progs.some(p => p.noEnd) };
}
function rawToState(templateBuf, rawBuf) {
  const { progs: real, tail } = progsFromRaw(rawBuf);
  if (!real.length) throw new Error('No programs found in this file (is it really a .raw program file?)');
  const S = emptyState(templateBuf);
  const END = [0xC0, 0x00, 0x0D];
  S.progs = real.slice();
  S.progs.push({ instrs: [], nulls: 0, raw: new Uint8Array(END), start: 0, end: 3, endOff: 0 });
  S.locked = S.progs.map(() => false); S.currentPrgm = 0;
  relayout(S);
  S.importCount = real.length; S.importTail = tail;
  return S;
}


/* ------------------------------------------------------ text assembler (.txt -> raw bytecode) */
/* The inverse of decodeStream()/insText(): turns a listing in the notation of the disassembly into HP-42S raw
 * program bytes. The byte layouts follow Free42's export_hp42s() (core_main.cc). */
const UNI2HP = new Map();
for (let c = 0; c < 128; c++) { const ch = hpch(c); if (!UNI2HP.has(ch)) UNI2HP.set(ch, c); }
UNI2HP.set('μ', 17); UNI2HP.set('↑', 94); UNI2HP.set('├', 127); UNI2HP.set('▒', 4);
const symIdx = new Map(); CMDS.forEach((c, i) => { if (!symIdx.has(c.sym)) symIdx.set(c.sym, i); });
const SCODE = new Map(), INDCODE = new Map();
for (let b = 0; b < T.hp42ext.length; b++) { const e = T.hp42ext[b]; if (!e) continue; if (e[1] === 0 && !SCODE.has(e[0])) SCODE.set(e[0], b); else if (e[1] === 1 && !INDCODE.has(e[0])) INDCODE.set(e[0], b); }
const normName = s => s.toUpperCase().replace(/SIGMA/g, 'Σ').replace(/÷/g, '/').replace(/×/g, '*').replace(/↑/g, '^').replace(/↓/g, 'V').replace(/→/g, '->').replace(/←/g, '<-')
  .replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/≠|!=/g, '#').replace(/π/g, 'PI').replace(/[►▸▶▷◆◇]/g, '');
const NAMEIDX = new Map();
CMDS.forEach((c, i) => { if (!c.name.length || (c.flags & 0x44)) return; const n = normName(hpstr(c.name)); if (!NAMEIDX.has(n)) NAMEIDX.set(n, i); });
for (const [a, b] of [['RDN', 'R↓'], ['RUP', 'R↑'], ['CHS', '+/-'], ['SWAP', 'X<>Y'], ['SQRT', '√X'], ['LSTX', 'LASTX'], ['STOX', 'STO×'], ['RCLX', 'RCL×']]) { const k = NAMEIDX.get(normName(b)); if (k !== undefined && !NAMEIDX.has(normName(a))) NAMEIDX.set(normName(a), k); }
const SY = n => symIdx.get(n);
const STKB = { T: 0x70, Z: 0x71, Y: 0x72, X: 0x73, L: 0x74 };

function asmStr(s, max, what) {
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith('[LF]', i)) { out.push(10); i += 3; continue; }
    const m = /^\\x([0-9a-fA-F]{2})/.exec(s.slice(i)); if (m) { out.push(parseInt(m[1], 16)); i += 3; continue; }
    const b = UNI2HP.get(s[i]); if (b === undefined) throw 'Character “' + s[i] + '” is not in the HP-42S character set';
    out.push(b);
  }
  if (max !== undefined && out.length > max) throw (what || 'String') + ' is too long (' + out.length + ' characters, at most ' + max + ')';
  return out;
}
function asmArg(s) {
  s = s.trim(); if (!s) return null;
  let ind = false, m;
  if ((m = /^IND\s+(.*)$/i.exec(s))) { ind = true; s = m[1].trim(); }
  if (s[0] === '"') { if (s.length < 2 || s[s.length - 1] !== '"') throw 'Unterminated string'; return { t: 'str', v: s.slice(1, -1), ind }; }
  if ((m = /^ST\s*([XYZTL])$/i.exec(s))) return { t: 'stk', v: m[1].toUpperCase(), ind };
  if (/^\d+$/.test(s)) return { t: 'num', v: +s, ind };
  if (/^[A-Ja-e]$/.test(s)) { if (ind) throw 'A local label cannot be indirect'; return { t: 'lbl', v: s, ind }; }
  throw 'Cannot read the argument “' + s + '”';
}
function asmSuffix(a, allowLbl) {
  const i = a.ind ? 0x80 : 0;
  if (a.t === 'num') { if (a.v > 127) throw 'Number out of range (' + a.v + ')'; return i + a.v; }
  if (a.t === 'stk') return i + STKB[a.v];
  if (a.t === 'lbl') { if (!allowLbl) throw 'A local label is not allowed here'; return a.v <= 'J' ? a.v.charCodeAt(0) - 65 + 0x66 : a.v.charCodeAt(0) - 97 + 0x7b; }
  throw 'A name is not allowed here';
}
const NUMTXT = /^-?(\d+[.,]?\d*|[.,]\d+)?([ᴇEe]-?\d*)?$/;
function asmNumber(s) {
  if (!NUMTXT.test(s) || !/[\dᴇ]/.test(s)) return null;
  const b = []; for (const ch of s) b.push(ch === '.' || ch === ',' ? 0x1a : /[ᴇEe]/.test(ch) ? 0x1b : ch === '-' ? 0x1c : 0x10 + (+ch));
  b.push(0); return b;
}
const ARGKIND = { NONE: 0, NUM9: 4, NUM11: 5, NUM99: 6, NAMED: 3, PRGM: 12, RVAR: 13, MAT: 14 };
/** One instruction -> bytes. Throws a message string. */
function asmLine(s) {
  s = s.trim(); let m;
  if (/^\.?END\.?$/i.test(s)) return { bytes: [0xc0, 0x00, 0x0d], end: true };
  if ((m = /^(?:⊢|├|\|-)?"(.*)"$/.exec(s)) && /^(?:⊢|├|\|-)?"/.test(s)) {
    const app = !s.startsWith('"'); const b = [...(app ? [127] : []), ...asmStr(m[1])];
    if (b.length > 15) throw 'String is too long (' + b.length + ' characters, at most 15)';
    return { bytes: [0xf0 + b.length, ...b] };
  }
  const num = asmNumber(s); if (num) return { bytes: num };
  if ((m = /^KEY\s*(\d)\s*(⇧|\^|SHIFT)?\s+(GTO|XEQ)\s+(.+)$/i.exec(s))) {
    const d = +m[1], shift = !!m[2], g = m[3].toUpperCase() === 'GTO';
    if (d < 1 || d > (shift ? 6 : 9)) throw shift ? 'Shifted keys are 1–6' : 'Keys are 1–9';
    const a = asmArg(m[4]); const keynum = (shift ? 9 : 0) + d;
    if (a.t === 'str') { const b = asmStr(a.v, 13, 'Name'); if (!b.length) throw 'Empty name'; return { bytes: [0xf2 + b.length, (g ? 0xc3 : 0xc2) + (a.ind ? 8 : 0), keynum, ...b] }; }
    return { bytes: [0xf3, g ? 0xe3 : 0xe2, keynum, asmSuffix(a, true)] };
  }
  if ((m = /^ASSIGN\s+"(.*)"\s+TO\s+(n|-|⇧)?\s*(\d+)$/i.exec(s))) {
    const n = +m[3], shift = !!m[2]; if (n < 1 || n > 18) throw 'ASSIGN key must be 01–18';
    const b = asmStr(m[1], 13, 'Name'); if (!b.length) throw 'Empty name';
    return { bytes: [0xf2 + b.length, 0xc0, ...b, (shift ? 18 : 0) + n - 1] };
  }
  if ((m = /^XROM\s+(\d+)\s*,\s*(\d+)$/i.exec(s))) {
    const a = +m[1], b = +m[2]; if (a > 31 || b > 63) throw 'XROM numbers out of range (0–31, 0–63)';
    const v = (a << 6) | b; return { bytes: [0xa0 + ((v >> 8) & 7), v & 255] };
  }
  if ((m = /^XROM\s+"(.*)"$/i.exec(s))) { const b = asmStr(m[1], 15, 'Name'); return { bytes: [0xf0 + b.length, ...b] }; }
  if ((m = /^SIZE\s+(\d+)$/i.exec(s))) { const n = +m[1]; if (n > 9999) throw 'SIZE out of range'; return { bytes: [0xf3, 0xf7, n >> 8, n & 255] }; }
  if ((m = /^XSTR\s+"(.*)"$/i.exec(s))) {
    const b = asmStr(m[1]); if (!b.length) return { bytes: [0xf2, 0xa7, 0x41] };
    const out = []; for (let i = 0; i < b.length; i += 13) { const ch = b.slice(i, i + 13); out.push(0xf2 + ch.length, 0xa7, i + 13 < b.length ? 0x49 : 0x41, ...ch); }
    return { bytes: out };
  }
  m = /^(\S+)\s*(.*)$/.exec(s);
  let name = m[1], rest = m[2];
  const ar = /^([-+×÷*\/xX])\s+(\S.*)$/.exec(rest);
  if (ar && /^(STO|RCL)$/i.test(name)) { name += ar[1]; rest = ar[2]; }
  const cmd = NAMEIDX.get(normName(name));
  if (cmd === undefined) throw 'Unknown instruction “' + name + '”';
  const C0 = CMDS[cmd], sym0 = C0.sym; const a = asmArg(rest);
  const need = () => { if (!a) throw sym0 + ' needs an argument'; };
  if (cmd === SY('LBL')) {
    need(); if (a.ind) throw 'LBL cannot be indirect';
    if (a.t === 'str') { const b = asmStr(a.v, 14, 'Label'); if (!b.length) throw 'Empty label'; return { bytes: [0xc0, 0x00, 0xf1 + b.length, 0x00, ...b] }; }
    if (a.t === 'num' && a.v <= 14) return { bytes: [0x01 + a.v] };
    if (a.t === 'stk') throw 'LBL cannot take a stack register';
    return { bytes: [0xcf, asmSuffix(a, true)] };
  }
  if (cmd === SY('GTO') || cmd === SY('XEQ')) {
    need(); const x = cmd === SY('XEQ');
    if (a.t === 'str' && !a.ind) { const b = asmStr(a.v, 14, 'Label'); if (!b.length) throw 'Empty label'; return { bytes: [x ? 0x1e : 0x1d, 0xf0 + b.length, ...b] }; }
    if (a.t === 'str') { const ic = INDCODE.get(cmd); const b = asmStr(a.v, 14, 'Name'); if (!b.length) throw 'Empty name'; return { bytes: [0xf0 + b.length + 1, ic, ...b] }; }
    if (a.ind) return { bytes: x ? [0xae, asmSuffix(a, false)] : [0xae, asmSuffix({ ...a, ind: false }, false)] };
    if (!x && a.t === 'num' && a.v <= 14) return { bytes: [0xb1 + a.v, 0x00] };
    return { bytes: [x ? 0xe0 : 0xd0, 0x00, asmSuffix(a, true)] };
  }
  if (cmd === SY('STO') || cmd === SY('RCL')) {
    need(); const sto = cmd === SY('STO');
    if (a.t === 'num' && !a.ind && a.v <= 15) return { bytes: [(sto ? 0x30 : 0x20) + a.v] };
  }
  if (cmd === SY('FIX') || cmd === SY('SCI') || cmd === SY('ENG')) {
    need(); if (a.t === 'num' && !a.ind && a.v >= 10) { if (a.v > 11) throw sym0 + ' needs 0–11'; return { bytes: [0xf1, { FIX: 0xd5, SCI: 0xd6, ENG: 0xd7 }[sym0] + (a.v === 11 ? 0x10 : 0)] }; }
  }
  if (sym0 === 'END' || sym0 === 'NUMBER' || sym0 === 'STRING' || sym0 === 'SIZE' || sym0 === 'XSTR' || sym0 === 'XROM' || /^(KEY|ASGN)/.test(sym0))
    throw 'Cannot read this ' + sym0 + ' instruction (see the notation used by the disassembly)';
  /* normal commands */
  const kind = C0.arg;
  if (kind === ARGKIND.NONE) { if (a) throw sym0 + ' takes no argument'; }
  else {
    need();
    if (kind === ARGKIND.NUM9 && !a.ind && a.t === 'num' && a.v > 9) throw sym0 + ' needs 0–9';
    if (kind === ARGKIND.NUM11 && !a.ind && a.t === 'num' && a.v > 11) throw sym0 + ' needs 0–11';
    if (kind === ARGKIND.NUM99 && !a.ind && a.t === 'num' && a.v > 99) throw sym0 + ' needs 0–99';
    if ((kind === ARGKIND.NAMED || kind === ARGKIND.PRGM || kind === ARGKIND.RVAR || kind === ARGKIND.MAT) && !a.ind && a.t !== 'str') throw sym0 + ' needs a name or an IND argument';
  }
  let c1 = C0.code1, c2 = C0.code2;
  if (cmd === SY('INPUT') && a && a.ind && a.t !== 'str') c2 = 0xee;
  if (a && a.t === 'str') {
    const sc = a.ind ? INDCODE.get(cmd) : SCODE.get(cmd);
    if (sc === undefined) throw sym0 + (a.ind ? ' cannot take an IND name' : ' does not take a name');
    const b = asmStr(a.v, 14, 'Name'); if (!b.length) throw 'Empty name';
    if (b.length + ((sc & 0x80) ? 1 : 2) > 15) throw 'Name is too long for ' + sym0;
    return { bytes: (sc & 0x80) ? [0xf0 + b.length + 1, sc, ...b] : [0xf0 + b.length + 2, 0xa7, sc, ...b] };
  }
  const out = [];
  if (c1 !== 0) { if (c1 === 0xf2 && (c2 & 0x80) === 0) out.push(0xf3, 0xa7); else out.push(c1); }
  else if (c2 === 0) throw sym0 + ' cannot be entered as a program line';
  out.push(c2);
  if (a) out.push(asmSuffix(a, false));
  return { bytes: out };
}
/** Cut a trailing comment (`;`, `//` or `@`) off a listing line, ignoring those characters inside "quoted" text. */
function stripComment(raw) {
  const isC = (s, i) => s[i] === ';' || s[i] === '@' || (s[i] === '/' && s[i + 1] === '/');
  let q = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (q) { if (ch === '"') { const n = raw[i + 1]; if (n === undefined || /\s/.test(n) || (isC(raw, i + 1) && raw.indexOf('"', i + 1) < 0)) q = false; } continue; }
    if (ch === '"') { q = true; continue; }
    if (isC(raw, i)) return raw.slice(0, i);
  }
  return raw;
}
/** The code lines of a listing: comments, line numbers, headers and blank lines removed. [{ k: file line, code, src }] */
function listingLines(text) {
  const out = [];
  text.replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n').forEach((raw, k) => {
    let s = stripComment(raw).trim();
    if (!s) return;
    const mm = /^(\d+)(?:\s*[▸►▶▷◆◇•]\s*|\s+)(\S.*)$/.exec(s); if (mm) s = mm[2];
    if (/^\{.*\}$/.test(s)) return;
    out.push({ k: k + 1, code: s, src: raw.trim() });
  });
  return out;
}
/** Assemble a listing. Returns { bytes, errors:[{line,msg,src}], nprogs }. */
function assembleText(text) {
  const bytes = [], errors = []; let open = false, nprogs = 0;
  for (const l of listingLines(text)) {
    try {
      const r = asmLine(l.code); bytes.push(...r.bytes);
      if (r.end) { open = false; nprogs++; } else open = true;
    } catch (e) { errors.push({ line: l.k, msg: String(e && e.message || e), src: l.src }); }
  }
  if (open) { bytes.push(0xc0, 0x00, 0x0d); nprogs++; }
  return { bytes: Uint8Array.from(bytes), errors, nprogs };
}
/** Text listing -> throw-away state (like rawToState). */
function textToState(templateBuf, text) {
  const r = assembleText(text);
  if (r.errors.length) { const e = new Error(r.errors.length + ' line' + (r.errors.length === 1 ? '' : 's') + ' could not be read'); e.errors = r.errors; throw e; }
  if (!r.bytes.length) throw new Error('No instructions found in this text file.');
  return rawToState(templateBuf, r.bytes.buffer);
}


/* ------------------------------------------------------ program editor */
/** The program as editable text (one instruction per line, END left out). */
function programText(S, idx) { if (!S.progs[idx].raw) S.progs[idx].raw = S.u8.slice(S.progs[idx].start, S.progs[idx].end); return S.progs[idx].instrs.map(i => insText(i).replace(/\n/g, '[LF]')); }
/** Match unchanged lines between two string arrays (common prefix/suffix + LCS of the middle). Returns, for each new line, the old index or -1. */
function matchLines(oldL, newL) {
  const n = oldL.length, m = newL.length, map = new Array(m).fill(-1);
  let a = 0; while (a < n && a < m && oldL[a] === newL[a]) { map[a] = a; a++; }
  let b = 0; while (b < n - a && b < m - a && oldL[n - 1 - b] === newL[m - 1 - b]) { map[m - 1 - b] = n - 1 - b; b++; }
  const N = n - a - b, M = m - a - b;
  if (N > 0 && M > 0 && N * M <= 4e6) {
    const w = M + 1, L = new Uint16Array((N + 1) * w);
    for (let i = N - 1; i >= 0; i--) for (let j = M - 1; j >= 0; j--)
      L[i * w + j] = oldL[a + i] === newL[a + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < N && j < M) {
      if (oldL[a + i] === newL[a + j]) { map[a + j] = a + i; i++; j++; }
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++; else j++;
    }
  }
  return map;
}
/** Assemble edited text for program idx. Lines that are unchanged keep their exact original bytes; only changed lines are assembled.
 *  Returns { bytes, errors, nprogs, size, oldToNew }; does not modify S. */
function assembleEdit(S, idx, text) {
  const p = S.progs[idx];
  const oldT = programText(S, idx);  // also makes sure p.raw exists
  const lines = listingLines(text);
  const map = matchLines(oldT, lines.map(l => l.code));
  const bytes = [], errors = []; let open = false, nprogs = 0;
  const oldToNew = new Array(oldT.length).fill(-1); let newCount = 0;
  lines.forEach((l, j) => {
    try {
      let r;
      if (map[j] >= 0) { const ins = p.instrs[map[j]]; r = { bytes: p.raw.subarray(ins.roff, ins.roff + ins.len) }; oldToNew[map[j]] = newCount; }
      else r = asmLine(l.code);
      for (const b of r.bytes) bytes.push(b);
      newCount++;
      if (r.end) { open = false; nprogs++; newCount = 0; } else open = true;
    } catch (e) { errors.push({ line: l.k, msg: String(e && e.message || e), src: l.src }); }
  });
  if (open) { bytes.push(0xc0, 0x00, 0x0d); nprogs++; }
  if (!errors.length && !nprogs) errors.push({ line: 0, msg: 'The program is empty. Use Delete to remove a program.', src: '' });
  return { bytes: Uint8Array.from(bytes), errors, nprogs, size: bytes.length, oldToNew, changed: Math.max(map.filter(x => x < 0).length, oldT.length - map.filter(x => x >= 0).length) };
}
/** Replace program idx by the program(s) in the assembled bytes. Fixes up the current program, program counter and return stack. */
function applyEdit(S, idx, bytes, oldToNew) {
  relayout(S);
  const { progs: np } = progsFromRaw(bytes); const k = np.length; if (!k) return false;
  const wasLocked = !!S.locked[idx], shift = k - 1;
  const newLines = np[0].instrs.length;
  const mapLine = l => (l <= 0 || !oldToNew) ? l : (oldToNew[l - 1] >= 0 ? oldToNew[l - 1] + 1 : Math.min(l, newLines));
  S.progs.splice(idx, 1, ...np);
  S.locked.splice(idx, 1, wasLocked, ...new Array(shift).fill(false));
  if (S.currentPrgm > idx) S.currentPrgm += shift; else if (S.currentPrgm === idx) S.pcLine = mapLine(S.pcLine);
  let dirty = false;
  for (const e of S.rtnStack) { if (e.prgm > idx) { e.prgm += shift; dirty = true; } else if (e.prgm === idx) { e.line = mapLine(e.line); dirty = true; } }
  if (dirty) S.rtnDirty = true;
  S.modified = true; relayout(S); return true;
}

/* 5×8 glyphs (column bitmaps) of the characters needed for the initial display, from Free42's core_display.cc */
const BLANK_FONT = {"32": [0, 0, 0, 0, 0], "46": [0, 96, 96, 0, 0], "48": [62, 81, 73, 69, 62], "67": [62, 65, 65, 65, 34], "77": [127, 2, 12, 2, 127], "97": [32, 84, 84, 84, 120], "101": [56, 84, 84, 84, 88], "108": [0, 65, 127, 64, 0], "109": [124, 4, 56, 4, 124], "111": [56, 68, 68, 68, 56], "114": [124, 8, 4, 4, 4], "120": [68, 40, 16, 40, 68], "121": [28, 160, 160, 160, 124], "128": [40, 0, 0, 0, 0]};
/** A pristine Free42 state (default version 59; decimal build), laid out field by field like Free42's own
 *  memory clear (hard_reset): 4-level zero stack, no variables, one empty program, default flags and modes. */
function blankState(V) {
  V = V || 59;
  const out = [];
  const b = (...a) => out.push(...a);
  const i4 = n => { const o = new Uint8Array(4); new DataView(o.buffer).setInt32(0, n, true); out.push(...o); };
  const zeros = n => { for (let i = 0; i < n; i++) out.push(0); };
  i4(0x466b3432); i4(V); for (const c of 'Free42 State Analyzer') out.push(c.charCodeAt(0)); out.push(0);
  b(1, 0, 0, 0);                                           // decimal build + legacy bools
  /* calculator modes & input/editor state */
  b(0, 0, 0, 0, 0);                                        // clall, command entry, number entry, alpha entry, shift
  i4(-1); i4(-1); b(0); i4(-1); i4(-1); i4(-1);            // menus: none
  b(0, 0, 0, 0, 0);                                        // running, caller stack lift, varmenu, updown, getkey
  zeros(16); i4(0); zeros(15);                             // entered number + string
  i4(-1); b(0); i4(0);                                     // pending command (none), its argument, xeq_invisible
  i4(0); b(0, 0); i4(0); i4(0); i4(0); i4(0); zeros(22); i4(1); i4(0);   // incomplete command
  zeros(100); i4(0); i4(0);                                // command line
  i4(0); i4(0); zeros(7); i4(0); b(0);                     // matrix editor: mode, level, name, length, X
  i4(0); i4(0); i4(0); i4(0); b(0);                        // i, j, prev appmenu, stack depth, is_list
  zeros(11); i4(0); b(0);                                  // input name, length, argument
  i4(0); i4(0); zeros(22);                                 // last error
  i4(0); zeros(16); i4(0);                                 // baseapp, RNG, deferred print
  i4(0); i4(0); for (let i = 0; i < 16; i++) i4(0);        // key buffer
  /* display, menus & custom menu */
  const np = V < 57 ? 9 : 15, nrows = V < 57 ? 3 : 6, nl = V < 57 ? 6 : 12;
  zeros(5 * 9 * 4); zeros(nrows * 6 * 11); zeros(np); zeros(np); zeros(nl * 11);
  {   // the LCD as Free42 shows it right after a memory clear: "Memory Clear" / "x: 0.0000"
    const lcd = new Uint8Array(272);
    const text = (row, str) => { [...str].forEach((ch, x) => { const g = BLANK_FONT[ch === '\x80' ? 128 : ch.charCodeAt(0)]; for (let v = 0; v < 8; v++) for (let hh = 0; hh < 5; hh++) if (g[hh] & (1 << v)) { const X = x * 6 + hh, Y = row * 8 + v; lcd[Y * 17 + (X >> 3)] |= 1 << (X & 7); } }); };
    text(0, 'Memory Clear'); text(1, 'x\x800.0000');
    out.push(...lcd);
  }
  i4(0); zeros(6);
  /* stack, LASTX & ALPHA */
  const z = encodePhloat('0', true);
  i4(3); for (let i = 0; i < 4; i++) { b(1); out.push(...z); }
  b(1); out.push(...z); i4(0); zeros(44);
  /* modes & flags */
  i4(11); i4(-1); b(0, 0); i4(36); zeros(6); b(0); b(0);
  const flags = new Array(100).fill(0); for (const f of [26, 28, 29, 37, 40, 50, 56, 60, 78]) flags[f] = 1; b(...flags);
  /* programs: one empty program (.END.) */
  i4(1); b(0xC0, 0x00, 0x0D);
  b(0); i4(0); i4(0); i4(0);                               // program lock, current program, pc line, highlight row
  i4(1);                                                   // variables: REGS (25 zero registers), as after a memory clear
  b(4, 0x52, 0x45, 0x47, 0x53, 0xff, 0xff, 0, 0, 3); i4(25); i4(1); zeros(25); for (let i = 0; i < 25; i++) { out.push(...z); }
  /* variable menu, return stack & error trapping */
  i4(0); zeros(7); i4(0); i4(0); zeros(6); i4(0); i4(0); b(0, 0, 0, 0); if (V >= 55) { i4(0); i4(0); i4(0); b(0); } if (V >= 56) b(0);
  zeros(1048);                                             // solver & integrator
  i4(0x466b3432); i4(V);
  return Uint8Array.from(out);
}

/** Move program `from` to position `to` (final index). The trailing empty .END. stays last. */
function moveProgram(S, from, to) {
  relayout(S);
  const n = S.progs.length; const lastEmpty = !S.progs[n - 1].instrs.length; const max = lastEmpty ? n - 2 : n - 1;
  if (from < 0 || from > max) return false;
  to = Math.max(0, Math.min(max, to)); if (from === to) return false;
  const order = [...S.progs.keys()]; const [m] = order.splice(from, 1); order.splice(to, 0, m);
  const newOf = new Array(n); order.forEach((o, ni) => newOf[o] = ni);
  const oldProgs = S.progs, oldLocked = S.locked;
  S.progs = order.map(o => oldProgs[o]); S.locked = order.map(o => !!oldLocked[o]);
  if (newOf[S.currentPrgm] !== undefined) S.currentPrgm = newOf[S.currentPrgm];
  for (const e of S.rtnStack) if (newOf[e.prgm] !== undefined) e.prgm = newOf[e.prgm];
  if (S.rtnStack.length) S.rtnDirty = true;
  S.modified = true; relayout(S); return true;
}

/* ===================================================================== writing state files */
/** Encode a number given as text into a Free42 phloat (BID128 or double). */
function encodePhloat(x, decimal) {
  let t = String(x).replace(/ᴇ/g, 'e').trim();
  const out = new Uint8Array(decimal ? 16 : 8); const dv = new DataView(out.buffer);
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) {
    const inf = /∞|inf/i.test(t), neg0 = t[0] === '-';
    if (!inf && !/nan/i.test(t)) throw new Error('cannot encode number "' + x + '"');
    if (!decimal) dv.setFloat64(0, inf ? (neg0 ? -Infinity : Infinity) : NaN, true);
    else out[15] = (neg0 && inf ? 0x80 : 0) | (inf ? 0x78 : 0x7c);
    return out;
  }
  if (!decimal) { dv.setFloat64(0, Number(t), true); return out; }
  let neg = false; if (t[0] === '-') { neg = true; t = t.slice(1); } else if (t[0] === '+') t = t.slice(1);
  let [mant, ex = '0'] = t.toLowerCase().split('e'); let e10 = parseInt(ex, 10);
  const dot = mant.indexOf('.'); if (dot >= 0) { e10 -= mant.length - dot - 1; mant = mant.replace('.', ''); }
  mant = mant.replace(/^0+/, '');
  if (mant.length > 34) { const cut = mant.length - 34; const keep = BigInt(mant.slice(0, 34)); const rnd = Number(mant[34]) >= 5 ? 1n : 0n; mant = (keep + rnd).toString(); e10 += cut; if (mant.length > 34) { mant = mant.slice(0, 34); e10 += 1; } }
  let coef = mant ? BigInt(mant) : 0n; let be = e10 + 6176;
  if (coef === 0n) { be = Math.max(0, Math.min(12287, be)); }
  while (be < 0 && coef > 0n) { coef /= 10n; be++; }
  while (be > 12287 && coef * 10n < 10n ** 34n) { coef *= 10n; be--; }
  if (be < 0) be = 0; if (be > 12287) be = 12287;
  const bits = (neg ? 1n << 127n : 0n) | (BigInt(be) << 113n) | coef;
  for (let i = 0; i < 16; i++) out[i] = Number((bits >> BigInt(8 * i)) & 0xffn);
  return out;
}
function elemRaw(e, decimal) {
  if (e.s) { const o = new Uint8Array(4 + e.s.length); new DataView(o.buffer).setInt32(0, e.s.length, true); o.set(e.s, 4); return o; }
  return encodePhloat(e.x, decimal);
}
function cat(parts) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let q = 0; for (const p of parts) { o.set(p, q); q += p.length; } return o; }
const i4b = n => { const o = new Uint8Array(4); new DataView(o.buffer).setInt32(0, n, true); return o; };
/** Serialize a value (type byte + payload) for the given number format. */
/** True if a value uses Free42's shared-object references (not self-contained in the file). */
function hasShared(v) { return !!(v.sharedRef || v.sharedDef || (v.t === 'list' && v.items.some(hasShared))); }
function serializeValue(v, decimal) {
  switch (v.t) {
    case 'null': return new Uint8Array([0]);
    case 'real': return cat([new Uint8Array([1]), encodePhloat(v.x, decimal)]);
    case 'complex': return cat([new Uint8Array([2]), encodePhloat(v.re, decimal), encodePhloat(v.im, decimal)]);
    case 'string': return cat([new Uint8Array([5]), i4b(v.bytes.length), Uint8Array.from(v.bytes)]);
    case 'realmatrix': {
      const n = v.rows * v.cols;
      return cat([new Uint8Array([3]), i4b(v.rows), i4b(v.cols), Uint8Array.from(v.el.map(e => e.s ? 1 : 0)), ...v.el.map(e => elemRaw(e, decimal))]);
    }
    case 'complexmatrix': {
      return cat([new Uint8Array([4]), i4b(v.rows), i4b(v.cols), ...v.el.flatMap(e => [encodePhloat(e.re, decimal), encodePhloat(e.im, decimal)])]);
    }
    case 'list': {
      return cat([new Uint8Array([6]), i4b(v.items.length), i4b(-1), ...v.items.map(x => serializeValue(x, decimal))]);
    }
    default: throw new Error('unsupported value type ' + v.t);
  }
}
/** Re-encode a variable record's value for another number format, keeping name/level/flags bytes. */
function convertVarRaw(raw, valueLen, value, decimal) {
  return cat([raw.subarray(0, raw.length - valueLen), serializeValue(value, decimal)]);
}
/** Name bytes in the file are HP-charset codes, while v.name is already converted to text; only plain ASCII names can be rebuilt. */

function serializeStack(S) {
  const z = encodePhloat('0', S.decimal);
  const parts = [i4b(S.sp)];
  for (let i = 0; i <= S.sp; i++) parts.push(new Uint8Array([1]), z);
  parts.push(new Uint8Array([1]), z, i4b(0), new Uint8Array(44));
  return cat(parts);
}
function writeState(S) {
  if (!S.modified) return new Uint8Array(S.u8);
  relayout(S);
  const parts = [];
  for (const sec of S.sections) {
    const orig = S.u8.subarray(sec.o0, sec.o0 + sec.len);
    if (sec.name.startsWith('Programs')) parts.push(i4b(S.progs.length), ...S.progs.map(p => p.raw));
    else if (sec.name.startsWith('Program metadata')) parts.push(Uint8Array.from(S.version >= 49 ? S.progs.map((p, i) => S.locked[i] ? 1 : 0) : []), i4b(S.currentPrgm), i4b(S.pcLine), i4b(S.highlightRow));
    else if (sec.name === 'Variables') parts.push(i4b(S.vars.length), ...S.vars.map(v => v.raw));
    else if (sec.name.startsWith('Variable menu') && S.rtnDirty) {
      const c = orig.slice(); const dv = new DataView(c.buffer, c.byteOffset, c.byteLength);
      S.rtnStack.forEach((e, i) => { dv.setInt32(S.rtnPos - sec.o0 + 8 * i, (e.p & ~0x03ffffff) | (e.prgm & 0x03ffffff), true); dv.setInt32(S.rtnPos - sec.o0 + 8 * i + 4, e.line, true); });
      parts.push(c);
    }
    else if (sec.name.startsWith('Stack') && S.cleanStack) parts.push(serializeStack(S));
    else if (sec.name.startsWith('Display') && S.cleanMenus) {
      const c = orig.slice(); const [a, b] = S.customMenuPos; c.fill(0, a - sec.o0, b - sec.o0); parts.push(c);
    } else parts.push(orig);
  }
  return cat(parts);
}

return { programText, assembleEdit, applyEdit, assembleText, textToState, asmLine, exportRaw, exportText, rawToState, blankState, moveProgram, writeState, encodePhloat, convertVarRaw, serializeValue, analyze, analyzeS, planDelete, applyDelete, parseState, hpstr, insText, VIRTUAL, closure, emptyState, planTransfer, planRemoval, applyTransfer, storedNames };
} // makeAnalyzer

if (typeof module !== 'undefined' && module.exports) module.exports = makeAnalyzer;
else root.makeF42Analyzer = makeAnalyzer;
})(typeof globalThis !== 'undefined' ? globalThis : this);
