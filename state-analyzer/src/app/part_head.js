/* UI for the Free42 state analyzer. Depends on makeF42Analyzer (core.js) and F42_TABLES. */
(function () {
'use strict';
const F42 = makeF42Analyzer(F42_TABLES);
let A = null;               // current analysis
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const NS = 'http://www.w3.org/2000/svg';

function h(tag, props, ...kids) {
  const e = tag.startsWith('svg:') ? document.createElementNS(NS, tag.slice(4)) : document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.setAttribute('class', v);
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
const fmt = n => Number(n).toLocaleString('en-US');
const B = n => fmt(n) + ' B';
/* ---- LCD readout: the HP-42S 5x8 pixel font (F42_TABLES.lcd), drawn as SVG ---- */
const LCDMAP = (() => { const m = {}; '÷×√∫▒Σ▶π¿≤\n≥≠↵↓→←µ£°ÅÑÄ∠ᴇÆ…␛ÖÜ▒•'.split('').forEach((c, i) => { if (!(c in m)) m[c] = i; }); m['μ'] = 17; return m; })();
function lcdCode(ch) {
  const c = ch.charCodeAt(0);
  if (c >= 32 && c < 127) return c;
  if (ch in LCDMAP) return LCDMAP[ch];
  const d = ch.normalize('NFD')[0].charCodeAt(0);
  return d >= 32 && d < 127 ? d : 63;
}
let lcdSeq = 0;
function lcdBlock(lines, scale, cols, cursor) {
  const s = scale, W = cols * 6 * s, H = lines.length * 10 * s - 2 * s, id = 'lcdg' + (++lcdSeq);
  let d = '';
  lines.forEach((line, li) => {
    [...line.slice(0, cols)].forEach((ch, ci) => {
      const g = F42_TABLES.lcd[lcdCode(ch)]; if (!g) return;
      for (let c = 0; c < 5; c++) for (let r = 0; r < 8; r++) if (g[c] & (1 << r)) d += 'M' + ((ci * 6 + c) * s) + ' ' + ((li * 10 + r) * s) + 'h' + s + 'v' + s + 'h-' + s + 'z';
    });
  });
  const cur = cursor ? '<rect class="cursor" x="' + (cursor[1] * 6 * s) + '" y="' + ((cursor[0] * 10 + 7) * s) + '" width="' + (5 * s) + '" height="' + s + '"/>' : '';
  const box = h('div', { class: 'lcd', role: 'img', 'aria-label': lines.join('. ') });
  box.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true"><defs><pattern id="' + id + '" width="' + s + '" height="' + s + '" patternUnits="userSpaceOnUse"><rect class="ghost" width="1" height="1"/></pattern></defs><rect width="' + W + '" height="' + H + '" fill="url(#' + id + ')"/><path class="on" d="' + d + '"/>' + cur + '</svg>';
  return box;
}
const lcdFit = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
function updateLCD() {
  const box = $('#lcd'); if (!box) return;
  let lines;
  if (!curState) lines = ['Free42 / DM42', 'No state loaded', 'Open a .f42 file'];
  else {
    const a = curState.A, np = a.programs.filter(p => p.instrs.length).length, nv = a.mem.variables.count;
    lines = [lcdFit(curState.name, 21), np + (np === 1 ? ' program  ' : ' programs  ') + nv + (nv === 1 ? ' var' : ' vars'),
      fmt(a.size) + ' B  v' + a.state.version + (a.state.modified ? '  edited' : '') + (a.warnings.length ? '  !' : '')];
  }
  box.replaceChildren(lcdBlock(lines.map(l => lcdFit(l, 21)), 2, 21));
}
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + ' %' : '–');
function shortNums(t) {
  return t.replace(/-?\d+(?:\.\d+)?(?:ᴇ-?\d+)?/g, tok => {
    const m = tok.replace(/[-.]/g, '').replace(/ᴇ.*$/, '').replace(/^0+/, '');
    if (m.length <= 16) return tok;
    const x = Number(tok.replace('ᴇ', 'e')); if (!isFinite(x)) return tok;
    return x.toPrecision(12).replace(/\.?0+(?=e|$)/, '').replace('e', 'ᴇ').replace('ᴇ+', 'ᴇ');
  });
}
const pname = i => A.programs[i].display;
function withA(a, fn) { const p = A; A = a; try { return fn(); } finally { A = p; } }

/* ---------------------------------------------------------------- loading */
const states = [];            // {id, name, A, pos, tab}
let curState = null;
let stateSeq = 0;
function freshPos() { return { combined: new Map(), programs: new Map(), flow: new Map() }; }
function pushState(A2, name, opt) {
  opt = opt || {};
  showLoadError();
  let nm = name, k = 2; while (states.some(s => s.name === nm)) nm = name + ' (' + k++ + ')';
  A2.file = nm;
  const st = { id: ++stateSeq, name: nm, A: A2, pos: freshPos(), tab: 'overview' };
  states.push(st);
  selectState(st);
  return st;
}
function addState(buf, name) {
  let A2;
  try { A2 = F42.analyze(buf, name); }
  catch (e) { showLoadError(name, e.message); return null; }
  return pushState(A2, name);
}
const toBuf = u8 => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.length);
const b64buf = s => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
function createEmptyState(kind, base) {
  let A2;
  if (kind === 'dm42') A2 = F42.analyze(b64buf(F42_DM42_B64), 'New DM42 state');          // as written by a freshly cleared DM42
  else if (kind === 'based') A2 = F42.analyzeS(F42.emptyState(toBuf(F42.writeState(base.A.state))), 'New state');
  else A2 = F42.analyzeS(F42.emptyState(toBuf(F42.blankState(59))), 'New Free42 state');
  return pushState(A2, kind === 'dm42' ? 'New DM42 state' : kind === 'free42' ? 'New Free42 state' : 'New state');
}
function addEmptyState() {
  let choice = 'free42';
  const sel = h('select', { 'aria-label': 'State to base the new state on', disabled: !states.length }, ...states.map(s => h('option', { value: s.id, text: s.name })));
  if (curState) sel.value = String(curState.id);
  const radio = (v, label, note, dis) => h('label', { class: 'radio block' }, h('input', { type: 'radio', name: 'newkind', checked: v === choice, disabled: !!dis, onchange: () => { choice = v; } }), h('span', null, h('b', { text: label }), h('span', { class: 'note', text: ' ' + note })));
  pushDlg(() => ({ title: 'New empty state', chips: [], body: [
    h('p', { class: 'note', text: 'All variants contain no programs (just the final .END.), a cleared stack, empty menus and 25 zeroed registers (REGS), as after a memory clear.' }),
    radio('free42', 'Free42, truly empty', '— factory defaults of the current Free42 (state version 59).'),
    radio('dm42', 'DM42, truly empty', '— the state of a freshly cleared DM42 (state version 53, includes the DM42 shell data).'),
    radio('based', 'Based on a loaded state', '— keeps its modes, flags, display format and platform data:', !states.length),
    h('div', { style: { margin: '4px 0 12px 26px' } }, sel),
    h('div', { class: 'btnrow' }, h('button', { class: 'primary', onclick: () => { const base = choice === 'based' ? states.find(s => s.id === +sel.value) : null; closeDlg(); createEmptyState(choice, base); } }, 'Create'),
      h('button', { onclick: closeDlg }, 'Cancel'))] }));
}
function reanalyze(st) { st.A = F42.analyzeS(st.A.state, st.name); st.A.file = st.name; if (st === curState) A = st.A; }
let noticeTimer = null;
function notify(msg, undo) {
  const box = $('#notice'); if (!box) return;
  clearTimeout(noticeTimer);
  box.replaceChildren(h('div', { class: 'warnbox ok', role: 'status' }, msg, undo ? [' ', h('button', { type: 'button', class: 'linkbtn', onclick: () => { undo(); box.replaceChildren(); } }, 'Undo')] : null));
  noticeTimer = setTimeout(() => box.replaceChildren(), 20000);
}
function showLoadError(name, msg) {
  const box = $('#loaderr'); if (!box) return;
  box.replaceChildren(...(msg ? [h('div', { class: 'warnbox err', role: 'alert' }, h('b', { text: 'Could not read ' + name + ': ' }), msg)] : []));
}
function selectState(st) {
  if (curState) curState.tab = curTab;
  curState = st; A = st ? st.A : null;
  renderStateList();
  if (!st) { $('#out').replaceChildren(h('div', { class: 'empty' }, lcdBlock(['No state loaded', 'Open or drop a .f42 file,', 'or start with an empty state'], 2, 28, [0, 15]))); $('#chips').replaceChildren(); $('#warn').replaceChildren(); return; }
  Object.assign(posCache, st.pos);
  render();
}
function removeState(st) {
  const i = states.indexOf(st); if (i < 0) return;
  states.splice(i, 1);
  if (curState === st) { curState = null; selectState(states[Math.min(i, states.length - 1)] || null); } else renderStateList();
}
function renderStateList() {
  updateLCD();
  const box = $('#states'); if (!box) return;
  box.replaceChildren(h('h3', { text: 'Loaded states (' + states.length + ')' }),
    ...states.map(st => h('div', { class: 'stitem' + (st === curState ? ' cur' : '') },
      h('button', { class: 'stsel', type: 'button', 'aria-pressed': String(st === curState), title: 'Analyze ' + st.name, onclick: () => st !== curState && selectState(st) },
        editingState === st ? nameEditor(st) : h('span', { class: 'stname', text: st.name, title: 'Double-click to rename', ondblclick: e => { e.stopPropagation(); editingState = st; renderStateList(); } }),
        h('span', { class: 'stsub', text: st.A.programs.length + ' programs · ' + st.A.mem.variables.count + ' variables · ' + B(st.A.size) + (st.A.warnings.length ? ' · ⚠' : '') + (st.A.state.modified ? ' · edited' : '') })),
      h('div', { class: 'stbtns' },
      icoBtn('stren', 'Rename ' + st.name, '<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/>', () => { editingState = st; renderStateList(); }),
      icoBtn('stdl', 'Download ' + st.name + ' as .f42', '<path d="M12 4v10m0 0-4-4m4 4 4-4M5 19h14"/>', () => downloadState(st)),
      icoBtn('stdel', 'Remove ' + st.name + ' from the page', '<path d="M6 6l12 12M18 6 6 18"/>', () => removeState(st))))));
}
function downloadState(st) {
  st = st || curState; if (!st) return;
  let bytes;
  try {
    bytes = F42.writeState(st.A.state);
    const chk = F42.analyze(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), st.name);
    if (chk.programs.length !== st.A.programs.length || chk.vars.length !== st.A.vars.length || chk.warnings.length > st.A.warnings.length)
      throw new Error('verification of the written file failed (re-reading it gave a different result)');
  } catch (e) { showLoadError(st.name, 'Cannot write file: ' + e.message); return; }
  let fn = st.name.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '-');
  if (!/\.f42$/i.test(fn)) fn = fn.replace(/\.[^.]*$/, '') + '.f42';
  const a = h('a', { href: URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' })), download: fn });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  notify('Downloaded “' + fn + '” (' + B(bytes.length) + ').');
}
function saveFile(data, fn, mime) {
  const a = h('a', { href: URL.createObjectURL(new Blob([data], { type: mime || 'application/octet-stream' })), download: fn });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const safeName = s => (s || 'programs').replace(/\.f42$/i, '').replace(/[^A-Za-z0-9 ._-]+/g, '_').replace(/\s+/g, '-').replace(/^[._-]+|[._-]+$/g, '') || 'programs';
let editingState = null;
function renameState(st, name) {
  editingState = null; name = (name || '').trim();
  if (name && name !== st.name) { st.name = name; st.A.file = name; if (st === curState) { $('#chips').replaceChildren(); render(); } }
  renderStateList();
}
function nameEditor(st) {
  const inp = h('input', { type: 'text', class: 'stedit', value: st.name, 'aria-label': 'State name' });
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') renameState(st, inp.value); else if (e.key === 'Escape') { editingState = null; renderStateList(); } });
  inp.addEventListener('blur', () => { if (editingState === st) renameState(st, inp.value); });
  inp.addEventListener('click', e => e.stopPropagation());
  setTimeout(() => { inp.focus(); inp.select(); }, 0);
  return inp;
}
function icoBtn(cls, title, path, fn) {
  const b = h('button', { class: 'sticon ' + cls, type: 'button', title, 'aria-label': title, onclick: e => { e.stopPropagation(); fn(); } });
  b.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + path + '</svg>';
  return b;
}
function loadFiles(files) {
  const list = [...files]; if (!list.length) return;
  let last = null;
  const next = i => {
    if (i >= list.length) return;
    const rd = new FileReader();
    rd.onload = () => { if (/\.(raw|txt|hp42s|hp42|prgm)$/i.test(list[i].name)) importRaw(rd.result, list[i].name); else addState(rd.result, list[i].name); next(i + 1); };
    rd.readAsArrayBuffer(list[i]);
  };
  next(0);
}
function loadFile(f) { loadFiles([f]); }
/* ------------------------------------------------------------ tab handling */
const TABS = [
  ['overview', 'Memory overview'], ['programs', 'Programs'], ['variables', 'Variables & registers'],
  ['deps', 'Dependencies'], ['issues', 'Findings']
];
let curTab = 'overview';
function showTab(id) {
  curTab = id;
  $$('nav.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === id)));
  $$('section.tab').forEach(s => s.classList.toggle('hidden', s.id !== 'tab-' + id));
  if (id === 'deps' && graphs.dep) requestAnimationFrame(() => { graphs.dep.reshape(); graphs.dep.fit(); });
}

/* ----------------------------------------------------------- sortable table */
function makeTable(cols, rows, opts) {
  opts = opts || {};
  let sortKey = opts.sort || null, dir = opts.dir || 1;
  const tbl = h('table'); const thead = h('thead'), tbody = h('tbody');
  const trh = h('tr');
  if (opts.reorder) trh.append(h('th', { class: 'gripcol', 'aria-label': 'Drag to reorder' }));
  cols.forEach(c => {
    const th = h('th', { class: c.num ? 'num' : '', tabindex: 0, title: 'Click to sort',
      onclick: () => { if (sortKey === c.key) dir = -dir; else { sortKey = c.key; dir = c.num ? -1 : 1; } draw(); },
      onkeydown: e => { if (e.key === 'Enter') th.click(); } }, c.label);
    c._th = th; trh.append(th);
  });
  thead.append(trh); tbl.append(thead, tbody);
  let selected = null, dragRow = null;
  function draw() {
    cols.forEach(c => c._th.setAttribute('aria-sort', c.key === sortKey ? (dir > 0 ? 'ascending' : 'descending') : 'none'));
    let list = rows.filter(r => !opts.filter || opts.filter(r));
    opts.onCount && opts.onCount(list.length, rows.length);
    if (sortKey) {
      const c = cols.find(x => x.key === sortKey);
      const val = r => (c.sortVal ? c.sortVal(r) : r[sortKey]);
      list.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
    }
    tbody.replaceChildren();
    for (const r of list) {
      const tr = h('tr', { class: (opts.onRow ? 'clickable ' : '') + (selected === r ? 'sel' : ''), tabindex: opts.onRow ? 0 : null, onkeydown: e => { if (e.key === 'Enter' && opts.onRow) opts.onRow(r); }, onclick: () => { selected = r; draw(); opts.onRow && opts.onRow(r); } });
      if (opts.reorder) {
        const ro = opts.reorder, ok = ro.canDrag(r), grip = h('td', { class: 'grip' + (ok ? '' : ' off'), text: ok ? '⠿' : '', title: ok ? 'Drag to reorder' : (ro.disabledWhy && ro.disabledWhy(r)) || '' });
        if (ok) {
          grip.addEventListener('pointerdown', () => { tr.draggable = true; }); grip.addEventListener('pointerup', () => { tr.draggable = false; });
          tr.addEventListener('dragstart', e => { dragRow = r; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'row'); tr.classList.add('dragging'); });
          tr.addEventListener('dragend', () => { dragRow = null; tr.draggable = false; tbody.querySelectorAll('.dragging,.dropbefore,.dropafter').forEach(x => x.classList.remove('dragging', 'dropbefore', 'dropafter')); });
        }
        tr.addEventListener('dragover', e => {
          if (!dragRow || dragRow === r || !ro.canDrop(dragRow, r)) return; e.preventDefault();
          const b = tr.getBoundingClientRect(), after = e.clientY > b.top + b.height / 2;
          tr.classList.toggle('dropafter', after); tr.classList.toggle('dropbefore', !after);
        });
        tr.addEventListener('dragleave', () => tr.classList.remove('dropbefore', 'dropafter'));
        tr.addEventListener('drop', e => {
          if (!dragRow || dragRow === r || !ro.canDrop(dragRow, r)) return; e.preventDefault();
          const b = tr.getBoundingClientRect(), after = e.clientY > b.top + b.height / 2; const from = dragRow; dragRow = null;
          ro.onMove(from, r, after);
        });
        tr.append(grip);
      }
      for (const c of cols) tr.append(h('td', { class: (c.num ? 'num ' : '') + (c.mono ? 'mono' : '') }, c.render ? c.render(r) : r[c.key]));
      tbody.append(tr);
    }
  }
  draw();
  const wrap = h('div', { class: 'tablewrap', style: opts.maxH ? { maxHeight: opts.maxH } : {} }, tbl);
  wrap.api = { refresh: draw };
  return wrap;
}

/* ----------------------------------------------------------------- render */
function render() {
  const out = $('#out'); out.replaceChildren();
  const S = A.state;
  $('#chips').replaceChildren(
    chip('File', A.file), chip('Size', B(A.size)), chip('State version', S.version), chip('Platform', S.platform || '?'),
    chip('Number format', S.decimal ? 'decimal (BID128)' : 'binary (double)'));
  $('#warn').replaceChildren(...(A.warnings.length ? [h('div', { class: 'warnbox', role: 'alert' }, h('b', { text: '⚠ Parse warning' }), A.warnings.map(w => h('div', { text: w })))] : []));
  const tabs = h('nav', { class: 'tabs', role: 'tablist' }, TABS.map(([id, label]) =>
    h('button', { role: 'tab', 'data-tab': id, 'aria-selected': 'false', onclick: () => showTab(id) }, label)));
  out.append(tabs);
  for (const [id] of TABS) out.append(h('section', { class: 'tab hidden' + (id === 'deps' || id === 'programs' ? ' fill' : ''), id: 'tab-' + id }));
  closeDlg(); graphs.dep = null;
  renderOverview($('#tab-overview'));
  renderPrograms($('#tab-programs'));
  renderVariables($('#tab-variables'));
  renderDeps($('#tab-deps'));
  renderIssues($('#tab-issues'));
  showTab(TABS.some(t => t[0] === curTab) ? curTab : 'overview');
}
const chip = (k, v) => h('span', { class: 'chip' }, k + ': ', h('b', { text: String(v) }));

/* --------------------------------------------------------------- overview */
function renderOverview(root) {
  const M = A.mem, total = A.size;
  const progB = M.programs.bytes;
  const cards = h('div', { class: 'cards' },
    card('Programs', M.programs.count + ' programs', B(progB) + ' · ' + fmt(M.programs.lines) + ' lines', 'raw HP-42S bytecode, incl. END'),
    card('Variables', M.variables.count + ' stored', B(M.variables.fileBytes) + ' in state file', '≈ ' + B(M.variables.payload) + ' data payload'),
    card('Registers (REGS)', M.regs + ' regs', M.regs ? '≈ ' + B(M.regs * 8) + ' payload' : 'no REGS matrix', 'R00–R' + String(Math.max(0, M.regs - 1)).padStart(2, '0')),
    card('Stack & ALPHA', A.stack.depth + ' levels', 'ALPHA: ' + (A.stack.alpha ? '"' + A.stack.alpha + '"' : 'empty'), 'LASTX = ' + A.stack.lastx),
    card('Flags set', String(A.flagsSet.length), A.flagsSet.length ? A.flagsSet.map(f => String(f).padStart(2, '0')).join(' ') : 'none', 'of 100 flags'));
  root.append(cards);

  // file-section stack
  const colors = i => `var(--s${(i % 11) + 1})`;
  const secs = M.sections;
  const stack = h('div', { class: 'stack', role: 'img', 'aria-label': 'State file bytes by section' },
    secs.map((s, i) => h('div', { style: { width: (100 * s.bytes / total) + '%', background: colors(i) }, title: s.name + ': ' + B(s.bytes) })));
  const legend = h('div', { class: 'legend' }, secs.map((s, i) =>
    h('div', null, h('span', { class: 'sw', style: { background: colors(i) } }), h('span', { class: 'nm', title: s.name, text: s.name }),
      h('span', { class: 'num', text: B(s.bytes) + ' · ' + pct(s.bytes, total) }))));
  root.append(h('div', { class: 'panel' }, h('h2', { text: 'Where the ' + B(total) + ' of the state file go' }), stack, legend,
    h('p', { class: 'note', text: 'Exact byte counts of the sections of the .f42 file (core state, format version ' + A.state.version + '). Program bytes are real HP-42S raw bytecode, so they match what the program occupies on a real HP-42S; everything else is Free42/DM42 bookkeeping (display bitmap, menus, solver state, …).' })));

  // top programs & variables
  const progs = A.programs.slice().sort((a, b) => b.size - a.size);
  const vars = A.vars.slice().sort((a, b) => b.fileBytes - a.fileBytes);
  root.append(h('div', { class: 'grid g2' },
    h('div', { class: 'panel' }, h('h2', { text: 'Program size (bytes of bytecode)' }), h('p', { class: 'note', text: 'Click a bar to open the program.' }), barList(progs.map(p => [p.display, p.size, B(p.size) + ' · ' + p.lines + ' ln', () => openProgram(p.index)]), 'var(--s1)')),
    h('div', { class: 'panel' }, h('h2', { text: 'Variable size (bytes in state file)' }), h('p', { class: 'note', text: 'Click a bar to open the variable.' }), barList(vars.map(v => [v.name, v.fileBytes, B(v.fileBytes) + ' · ' + v.kind.replace(' (with strings)', ''), () => openVar(v.name)]), 'var(--s2)'))));

  // program composition
  const cats = [['labels', 'Labels'], ['calls', 'GTO / XEQ'], ['strings', 'String literals'], ['numbers', 'Number literals'], ['vars', 'Variable access'], ['other', 'Other instructions']];
  const sum = {}; cats.forEach(([k]) => sum[k] = A.programs.reduce((a, p) => a + p.cat[k], 0));
  const ends = A.programs.reduce((a, p) => a + p.endBytes, 0), nul = A.programs.reduce((a, p) => a + p.nulls, 0);
  const tot = progB;
  const parts = cats.map(([k, l], i) => [l, sum[k], i]).concat([['END markers', ends, 6]]); if (nul) parts.push(['NULL padding', nul, 7]);
  root.append(h('div', { class: 'panel' }, h('h2', { text: 'What the program bytes consist of' }),
    h('div', { class: 'stack' }, parts.map(([l, b, i]) => h('div', { style: { width: (100 * b / tot) + '%', background: colors(i) }, title: l + ': ' + B(b) }))),
    h('div', { class: 'legend' }, parts.map(([l, b, i]) => h('div', null, h('span', { class: 'sw', style: { background: colors(i) } }), h('span', { class: 'nm', text: l }), h('span', { class: 'num', text: B(b) + ' · ' + pct(b, tot) }))))));

  const modelNote = h('div', { class: 'panel' }, h('h2', { text: 'About the memory figures' }),
    h('ul', null,
      h('li', null, h('b', { text: 'State-file bytes' }), ' are exact: they are measured from the file, section by section and variable by variable.'),
      h('li', null, h('b', { text: 'Payload' }), ' is a model: real = 8 B, complex = 16 B, matrix elements 8/16 B each, strings = their length, lists = 8 B + items. Free42 does not enforce a memory limit, so these are for relative comparison.'),
      h('li', null, 'Matrices or lists that share storage (same data referenced by two variables) are counted once; the second reference shows as shared.')));
  root.append(modelNote);
}
function card(l, v, n, n2) { return h('div', { class: 'card' }, h('div', { class: 'l', text: l }), h('div', { class: 'v', text: v }), h('div', { class: 'n', text: n }), n2 ? h('div', { class: 'n', text: n2 }) : null); }
function barList(items, color) {
  const max = Math.max(1, ...items.map(i => i[1]));
  return h('div', { class: 'bars' }, items.slice(0, 25).map(([n, v, t, go]) => h('div', { class: 'row' + (go ? ' clickable' : ''), tabindex: go ? 0 : null, role: go ? 'button' : null, onclick: go || null, onkeydown: go ? (e => { if (e.key === 'Enter') go(); }) : null },
    h('span', { class: 'nm', title: n, text: n }), h('div', { class: 'track' }, h('div', { class: 'fill', style: { width: (100 * v / max) + '%', background: color } })), h('span', { class: 'val', text: t }))));
}

