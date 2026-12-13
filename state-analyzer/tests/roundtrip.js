// Self-check of the program assembler / disassembler:  node tests/roundtrip.js
// For every command and many argument forms: assemble -> decode -> text -> assemble must give identical bytes,
// and an exported text listing must re-import to the identical raw bytes.
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..', 'src');
const T = JSON.parse(fs.readFileSync(path.join(src, 'tables.json')));
const F = require(path.join(src, 'core.js'))(T);
const ab = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
const blank = ab(F.blankState(59));
const names = [...new Set(T.cmds.filter(c => c.name.length && !(c.flags & 0x44)).map(c => F.hpstr(c.name)))];
const args = ['', '05', 'IND 05', 'ST X', 'IND ST Y', '"AB"', 'IND "AB"', 'A', 'e', '10', '11', '99', '100'];
const lines = [];
for (const n of names) for (const a of args) lines.push(n + (a ? ' ' + a : ''));
lines.push('STO + 05', 'LBL "FOO"', 'LBL 03', 'LBL 20', 'GTO "FOO"', 'GTO 03', 'GTO 20', 'GTO IND 05', 'XEQ IND ST X', 'XEQ IND "AB"', 'KEY 3 GTO 05', 'KEY 1 XEQ "ABC"',
  'KEY 2 ⇧ GTO A', 'KEY 4 GTO IND "ZZ"', 'ASSIGN "ABC" TO 05', 'ASSIGN "ABC" TO n18', 'XROM 05,12', 'XROM "ABC"', 'SIZE 0025', 'XSTR "HELLO WORLD, THIS IS LONG TEXT"',
  '"HELLO"', '⊢"APPEND"', '1', '-1.5', '1.5ᴇ-3', 'FIX 11', 'INPUT IND 05');
let n = 0, bad = [];
for (const l of lines) {
  if (/^(END|\.END\.)$/.test(l)) continue;
  let r; try { r = F.asmLine(l); } catch (e) { continue; } n++;
  const S = F.rawToState(blank, ab(Uint8Array.from([...r.bytes, 0xC0, 0, 0x0D])));
  const back = F.analyzeS(S, 'x').programs[0].instrs.map(i => i.text);
  let again; try { again = F.asmLine(back.join('\n')); } catch (e) { bad.push(l + ' -> ' + back + ': ' + e); continue; }
  if (back.length !== 1 || !Buffer.from(again.bytes).equals(Buffer.from(r.bytes))) bad.push(l + ' -> ' + back.join(' | '));
}
const prog = ['LBL "ALL"', ...lines.filter(l => { try { F.asmLine(l); return !/^(END|\.END\.)$/.test(l); } catch (e) { return false; } }), 'END'];
const a1 = F.assembleText(prog.join('\n'));
const S = F.rawToState(blank, ab(a1.bytes));
const idx = Array.from({ length: S.importCount }, (_, i) => i);
const a2 = F.assembleText(F.exportText(F.analyzeS(S, 'x'), idx));
const whole = Buffer.from(a1.bytes).equals(Buffer.from(a2.bytes)) && Buffer.from(F.exportRaw(S, idx)).equals(Buffer.from(a1.bytes)) && !a1.errors.length && !a2.errors.length;
const cm = F.assembleText('; a\n// b\n@ c\nLBL "A;B" ; t\n"X//Y" // c\n1.5 @ n\nEND'), cr = F.assembleText('LBL "A;B"\n"X//Y"\n1.5\nEND');
if (cm.errors.length || !Buffer.from(cm.bytes).equals(Buffer.from(cr.bytes))) { bad.push('comment handling'); }
console.log(n + ' instruction forms checked, ' + bad.length + ' problems; whole-listing round trip ' + (whole ? 'OK' : 'FAILED'));
bad.slice(0, 20).forEach(b => console.log('  ' + b));
process.exit(bad.length || !whole ? 1 : 0);
