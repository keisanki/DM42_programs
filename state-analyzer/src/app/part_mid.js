/* ------------------------------------------------- categories & cross-refs */
const CATS = {
  prog: { label: 'Programs', color: 'var(--k-prog)' },
  real: { label: 'Real', color: 'var(--s1)' }, complex: { label: 'Complex', color: 'var(--s4)' }, string: { label: 'String', color: 'var(--s10)' },
  matrix: { label: 'Matrix', color: 'var(--s2)' }, list: { label: 'List', color: 'var(--s7)' },
  virtual: { label: 'DM42 virtual', color: 'var(--s11)', desc: 'Virtual variable provided by the DM42 firmware (not stored in the state)' },
  local: { label: 'Local (LSTO)', color: 'var(--s6)', desc: 'Program-local variable created with LSTO' },
  temp: { label: 'Run-time temp', color: 'var(--s3)', desc: 'Written by a program but not stored in this state right now (scratch variable)' },
  param: { label: 'MVAR parameter', color: 'var(--s9)', desc: 'Declared with MVAR for the solver / integrator / VARMENU' },
  unresolved: { label: 'Unresolved', color: 'var(--k-unresolved)', dashed: true, desc: 'Read by a program, but neither stored nor written by any program here' },
  register: { label: 'Numbered register', color: 'var(--k-register)', desc: 'A row of the REGS matrix' },
  ext: { label: 'Unresolved program', color: 'var(--k-unresolved)', dashed: true, shape: 'rect', desc: 'Referenced label that does not exist in this state' }
};
const VAR_CATS = ['real', 'complex', 'string', 'matrix', 'list', 'virtual', 'local', 'temp', 'param', 'unresolved', 'register'];
const typeCat = v => ({ real: 'real', complex: 'complex', string: 'string', realmatrix: 'matrix', complexmatrix: 'matrix', list: 'list' }[v.t] || 'real');
let _vi = null;
function varIndex() {
  if (_vi && _vi.A === A) return _vi;
  const stored = new Map(); for (const v of A.vars) if (v.scope === 'global' && !stored.has(v.name)) stored.set(v.name, v);
  const nodes = new Map(A.varNodes.map(n => [n.name, n]));
  const usage = new Map();
  for (const e of A.useEdges) {
    if (e.reg !== undefined) continue;
    let u = usage.get(e.name); if (!u) { u = { progs: new Map(), r: 0, w: 0 }; usage.set(e.name, u); }
    let p = u.progs.get(e.prog); if (!p) { p = []; u.progs.set(e.prog, p); } p.push(e);
    if (e.mode === 'r' || e.mode === 'rw') u.r += e.count; if (e.mode === 'w' || e.mode === 'rw' || e.mode === 'local') u.w += e.count;
  }
  _vi = { A, stored, nodes, usage };
  return _vi;
}
function varCat(name) {
  const { stored, nodes } = varIndex();
  if (stored.has(name)) return typeCat(stored.get(name).value);
  const n = nodes.get(name); return n ? (n.kind === 'stored' ? 'real' : n.kind) : 'unresolved';
}
const accessName = m => ({ r: 'read', w: 'write', rw: 'read + write', local: 'LSTO (local)', mvar: 'MVAR', clear: 'CLV' }[m] || m);
const catTag = cat => h('span', { class: 'tag cat', style: { '--c': CATS[cat].color }, title: CATS[cat].desc || '' }, CATS[cat].label);
const lineTxt = lines => 'line' + (lines.length > 1 ? 's ' : ' ') + lines.slice(0, 10).join(', ') + (lines.length > 10 ? ', …' : '');

const progLink = (i, line) => h('a', { class: 'xref', href: '#', title: 'Open program ' + pname(i), onclick: e => { e.preventDefault(); openProgram(i, line); } }, pname(i));
const varLink = name => h('a', { class: 'xref mono', href: '#', title: 'Open ' + name, onclick: e => { e.preventDefault(); /^R\d\d$/.test(name) && !varIndex().stored.has(name) ? openReg(+name.slice(1)) : openVar(name); } }, name);
const lineLinks = (prog, lines) => lines.slice(0, 12).map((l, k) => [k ? ', ' : '', h('a', { class: 'xref', href: '#', title: 'Show line ' + l + ' in the listing', onclick: e => { e.preventDefault(); openProgram(prog, l); } }, String(l))]);

/* ------------------------------------------------------------ dialog window */
const dlgStack = [];
let dlgActiveA = null;
let dlgEl = null;
function ensureDialog() {
  if (dlgEl) return dlgEl;
  dlgEl = h('dialog', { id: 'dlg', 'aria-labelledby': 'dlgTitle' });
  dlgEl.addEventListener('click', e => { if (e.target === dlgEl) closeDlg(); });
  dlgEl.addEventListener('close', () => { dlgStack.length = 0; dlgActiveA = null; dlgGuard = null; });
  dlgEl.addEventListener('cancel', e => { if (dlgGuard && dlgGuard()) e.preventDefault(); });
  document.body.append(dlgEl); return dlgEl;
}
let dlgGuard = null;   // set while the program editor holds unsaved changes: returns true to block leaving
function closeDlg(force) { if (!force && dlgGuard && dlgGuard()) return; if (dlgEl && dlgEl.open) dlgEl.close(); dlgStack.length = 0; dlgActiveA = null; dlgGuard = null; }
function openWith(a, fn) { dlgActiveA = a; fn(); }
function pushDlg(builder, after) {
  if (dlgGuard && dlgGuard()) return;
  const d = ensureDialog(); dlgStack.push({ builder, after, a: dlgActiveA || A }); showTop(); if (!d.open) d.showModal();
  const b = $('.dlg-body', d); if (b) b.scrollTop = 0; if (after) after(d);
}
function showTop() {
  const d = ensureDialog(); const top = dlgStack[dlgStack.length - 1]; dlgActiveA = top.a;
  const { title, chips, body, right } = withA(top.a, top.builder);
  d.classList.toggle('wide', !!right);
  d.replaceChildren(
    h('div', { class: 'dlg-head' },
      dlgStack.length > 1 ? h('button', { class: 'dlgback', title: 'Back', onclick: () => { if (dlgGuard && dlgGuard()) return; dlgStack.pop(); showTop(); const t = dlgStack[dlgStack.length - 1]; t.after && t.after(d); } }, '‹ Back') : null,
      h('div', { class: 'grow' }, h('h2', { id: 'dlgTitle', class: 'mono', text: title }), h('div', { class: 'chips', style: { margin: '6px 0 0' } }, chips || [])),
      h('button', { class: 'dlgclose', 'aria-label': 'Close', title: 'Close (Esc)', onclick: closeDlg }, '✕')),
    right ? h('div', { class: 'dlg-body cols' }, h('div', null, body), h('div', null, right)) : h('div', { class: 'dlg-body' }, body));
}
function kv(pairs) { return h('dl', { class: 'kv' }, pairs.filter(Boolean).map(([k, v]) => [h('dt', { text: k }), h('dd', null, v)])); }
const sect = (t, ...c) => [h('h3', { text: t }), ...c];
const none = t => h('p', { class: 'note', text: t || 'None.' });

function openProgram(i, line) {
  pushDlg(() => {
    const p = A.programs[i];
    const outc = A.callEdges.filter(e => e.src === i);
    const vs = new Map();
    for (const e of A.useEdges) if (e.prog === i && e.reg === undefined) { const o = vs.get(e.name) || { modes: new Set(), n: 0, lines: [] }; o.modes.add(e.mode); o.n += e.count; o.lines.push(...e.lines); vs.set(e.name, o); }
    const regs = new Map();
    for (const e of A.useEdges) if (e.prog === i && e.reg !== undefined) { const o = regs.get(e.reg) || { modes: new Set(), n: 0, lines: [] }; o.modes.add(e.mode); o.n += e.count; o.lines.push(...e.lines); regs.set(e.reg, o); }
    const mem = x => '0x' + x.toString(16).padStart(4, '0');
    const lst = h('div', { class: 'listing', id: 'lst' });
    const jumpTo = ln => { const row = $(`.lrow[data-line="${ln}"]`, lst); if (!row) return; row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash'); row.scrollIntoView({ block: 'center' }); };
    let extra = 0, bodyLvl = 1;
    for (const ins of p.instrs) {
      const row = h('div', { class: 'lrow', 'data-line': ins.line }, h('span', { class: 'ln', text: ins.line }));
      const isLbl = ins.cmd === F42_TABLES.consts.CMD_LBL, tok = (/^\S+/.exec(ins.text) || [''])[0];
      let lvl;
      if (isLbl) { const glob = ins.text.startsWith('LBL "'); lvl = glob ? 0 : 1; bodyLvl = lvl + 1; extra = 0; }
      else { lvl = bodyLvl + extra; extra = (/\?C?$/.test(tok) || tok === 'ISG' || tok === 'DSE') ? extra + 1 : 0; }
      const indent = { style: { paddingLeft: (lvl * 1.4) + 'ch' } };
      let txt = ins.text; const r = ins.ref;
      const label = ins.cmd === F42_TABLES.consts.CMD_LBL;
      if (r) {
        let needle = '', k = -1;
        if (r.t === 'reg') { const m = /(\d\d)(?!.*\d\d)/.exec(txt); if (m) { needle = m[1]; k = m.index; } }
        else if (r.t === 'local') { k = txt.lastIndexOf(' ') + 1; needle = txt.slice(k); }
        else { const k0 = txt.lastIndexOf('"'), k1 = k0 > 0 ? txt.lastIndexOf('"', k0 - 1) : -1; if (k1 >= 0) { needle = txt.slice(k1, k0 + 1); k = k1; } }
        if (k >= 0) {
          const lblLine = r.t === 'prog' && r.label ? (A.programs[r.i].labels.find(l => l.name === r.label) || {}).line : undefined;
          const go = r.t === 'local' ? () => { const ls = p.localLabels.filter(l => l.name === r.name); const t = ls.find(l => l.line > ins.line) || ls[0]; if (t) jumpTo(t.line); }
            : r.t === 'prog' ? () => { if (r.i === i && lblLine) jumpTo(lblLine); else openProgram(r.i, lblLine); }
            : r.t === 'ext' ? () => openExt(r.name) : r.t === 'reg' ? () => openReg(r.n) : () => openVar(r.name);
          const a = h('a', { class: 'xref', href: '#', title: r.t === 'local' ? 'Go to local label ' + r.name : r.t === 'prog' ? (r.i === i ? 'Go to label in this program' : 'Open program at its label') : r.t === 'ext' ? 'Unresolved program reference' : r.t === 'reg' ? 'Open register' : 'Open variable',
            onclick: e => { e.preventDefault(); go(); } }, needle);
          row.append(h('span', Object.assign({ class: 'ins' }, indent), txt.slice(0, k), a, txt.slice(k + needle.length)));
        } else row.append(h('span', Object.assign({ class: 'ins', text: txt }, indent)));
      } else row.append(h('span', Object.assign({ class: label ? 'ins lbl' : 'ins', text: txt }, indent)));
      lst.append(row);
    }
    lst.append(h('div', { class: 'lrow' }, h('span', { class: 'ln' }), h('span', { class: 'ins lbl', text: 'END' })));
    const body = [
      h('div', { class: 'btnrow' }, h('button', { title: 'Save this program (and, optionally, what it calls) as a .raw or .txt file', onclick: () => openExport(states.find(s => s.A === A) || curState, [i], false) }, 'Export…')),
      kv([['File range', mem(p.start) + ' – ' + mem(p.start + p.size) + '  (' + B(p.size) + ' incl. 3-byte END)'],
        ['Global labels', p.labels.map(l => l.name + ' (line ' + l.line + ')').join(', ') || '—'],
        ['Local labels', p.localLabels.map(l => l.name).join(', ') || '—'],
        p.locked ? ['Locked', 'yes'] : null,
        A.current.prgm === i ? ['Current program', 'program counter at line ' + A.current.line] : null]),
      ...sect('Calls & references (' + outc.length + ')', outc.length ? h('ul', null, outc.map(e => h('li', null, h('span', { class: 'tag', text: e.kind }),
        typeof e.dst === 'number' ? progLink(e.dst) : h('a', { class: 'xref mono', href: '#', onclick: ev => { ev.preventDefault(); openExt(e.extName); } }, e.extName),
        e.ext ? h('span', { class: 'tag cat', style: { '--c': 'var(--k-unresolved)' }, text: e.ext }) : null, ' ×' + e.count + ' · ', lineLinks(i, e.lines)))) : none()),
      ...sect('Called / referenced by', (p.calledBy.length || p.menu) ? h('ul', null,
        A.callEdges.filter(e => e.dst === i && e.src !== i).map(e => h('li', null, h('span', { class: 'tag', text: e.kind }), progLink(e.src), ' ×' + e.count + ' · ', lineLinks(e.src, e.lines))),
        (p.menu || []).map(m => h('li', null, h('span', { class: 'tag', text: m.kind || 'CUSTOM menu' }), ' row ' + m.row + ', key ' + m.key + ' (“' + m.label + '”)'))) : none('Nothing — an entry point, or unused.')),
      ...sect('Named variables (' + vs.size + ')', vs.size ? h('div', { class: 'tablewrap', style: { maxHeight: '240px' } }, h('table', null,
        h('thead', null, h('tr', null, ['Variable', 'Category', 'Access', 'Count', 'Lines'].map(t => h('th', { text: t, style: { cursor: 'default' } })))),
        h('tbody', null, [...vs].map(([n, o]) => h('tr', null, h('td', null, varLink(n)), h('td', null, catTag(varCat(n))), h('td', { text: [...o.modes].map(accessName).join(' / ') }), h('td', { class: 'num', text: o.n }), h('td', null, lineLinks(i, o.lines.sort((a, b) => a - b)))))))) : none()),
      ...sect('Numbered registers (' + regs.size + ')', regs.size ? h('div', null, [...regs].sort((a, b) => a[0] - b[0]).map(([n, o]) =>
        h('span', { class: 'tag' }, h('a', { class: 'xref mono', href: '#', onclick: e => { e.preventDefault(); openReg(n); } }, 'R' + String(n).padStart(2, '0')), ' ' + [...o.modes].join('/') + ' ×' + o.n))) : none()),
    ];
    const note = h('p', { class: 'note', text: 'Underlined names are links: variables, registers and programs open their dialog; GTO/XEQ jump to the label.' });
    const holder = h('div', null, note, lst);
    const stP = states.find(s => s.A === A) || curState;
    const editBtn = h('button', { disabled: !p.instrs.length, title: p.instrs.length ? 'Change the instructions of this program as text' : 'The final .END. has no code to edit', onclick: () => {
      editBtn.disabled = true;
      holder.replaceChildren(programEditor(stP, i, () => {
        const col = holder.parentElement; return col ? col.clientHeight : 0; }, () => { holder.replaceChildren(note, lst); editBtn.disabled = false; }));
    } }, 'Edit…');
    const right = sect('Disassembly', h('div', { class: 'btnrow' }, editBtn), holder);
    return { title: p.display, chips: [chip('Program', '#' + (i + 1)), chip('Bytes', fmt(p.size)), chip('Lines', p.lines)], body, right };
  }, d => { if (line) { const row = $(`.lrow[data-line="${line}"]`, d); if (row) { row.classList.add('flash'); row.scrollIntoView({ block: 'center' }); } } });
}

/** Text editor for one program. Unchanged lines keep their exact original bytes; Apply replaces the program (undoable). */
function programEditor(st, i, colH, leave) {
  const S = st.A.state, p = st.A.programs[i];
  const orig = F42.programText(S, i).join('\n');
  const ta = h('textarea', { class: 'edtext', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': 'Program text, one instruction per line' });
  ta.value = orig;
  const gut = h('pre', { class: 'edgutter', 'aria-hidden': 'true' });
  const status = h('div', { class: 'edstatus', role: 'status' });
  const errs = h('ul', { class: 'ederrs' });
  const applyBtn = h('button', { class: 'primary', title: 'Replace the program (Ctrl+Enter)' }, 'Apply');
  const dirty = () => ta.value !== orig;
  let res = null, nagged = false;
  const drawGutter = bad => {
    const n = ta.value.split('\n').length;
    gut.replaceChildren(...Array.from({ length: n }, (_, k) => h('span', { class: bad.has(k + 1) ? 'bad' : '', text: k + 1 + '\n' })));
    gut.scrollTop = ta.scrollTop;
  };
  const goLine = ln => { const L = ta.value.split('\n'); let pos = 0; for (let k = 0; k < ln - 1; k++) pos += L[k].length + 1; ta.focus(); ta.setSelectionRange(pos, pos + (L[ln - 1] || '').length); };
  function check() {
    res = F42.assembleEdit(S, i, ta.value);
    const bad = new Set(res.errors.map(e => e.line));
    drawGutter(bad);
    errs.replaceChildren(...res.errors.slice(0, 8).map(e => h('li', null, ...(e.line ? [h('a', { href: '#', class: 'xref', onclick: ev => { ev.preventDefault(); goLine(e.line); } }, 'Line ' + e.line), ': '] : []), e.msg, ...(e.src ? [h('span', { class: 'mono dim', text: '   ' + e.src })] : []))),
      ...(res.errors.length > 8 ? [h('li', { class: 'note', text: '… and ' + (res.errors.length - 8) + ' more' })] : []));
    const oldB = p.size, newB = res.bytes.length, d = newB - oldB;
    const same = !res.errors.length && res.changed === 0 && res.nprogs === 1;
    if (res.errors.length) status.textContent = res.errors.length + ' problem' + (res.errors.length === 1 ? '' : 's') + ' — nothing can be applied until they are fixed.';
    else if (same) status.textContent = dirty() ? 'Only comments or spacing changed; the code is identical.' : 'No changes yet.';
    else status.textContent = res.changed + ' line' + (res.changed === 1 ? '' : 's') + ' changed. ' + fmt(oldB) + ' → ' + fmt(newB) + ' bytes (' + (d >= 0 ? '+' : '−') + Math.abs(d) + ')' + (res.nprogs > 1 ? ' — splits into ' + res.nprogs + ' programs.' : '.');
    applyBtn.disabled = !!res.errors.length || same;
    status.classList.toggle('err', !!res.errors.length);
  }
  let timer = null;
  ta.addEventListener('input', () => { nagged = false; clearTimeout(timer); timer = setTimeout(check, 150); });
  ta.addEventListener('scroll', () => { gut.scrollTop = ta.scrollTop; });
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); apply(); } });
  const stopEditing = () => { dlgGuard = null; leave(); };
  dlgGuard = () => { if (!dirty()) return false; status.textContent = 'You have unsaved changes. Apply them or press Cancel first.'; status.classList.add('err'); return true; };
  function apply() {
    clearTimeout(timer); check(); if (applyBtn.disabled) return;
    const snap = structuredClone(S), before = st.A, e = res, name = p.display;
    if (!F42.applyEdit(S, i, e.bytes, e.oldToNew)) return;
    dlgGuard = null;
    reanalyze(st); renderStateList(); render();
    const undo = () => { st.A = before; st.A.state = snap; reanalyze(st); renderStateList(); render(); };
    notify('Program ' + name + ' updated (' + e.changed + ' line' + (e.changed === 1 ? '' : 's') + ' changed).', undo);
    const k = Math.min(i, st.A.programs.length - 1);
    if (st === curState) openProgram(k); else openWith(st.A, () => openProgram(k));
  }
  applyBtn.addEventListener('click', apply);
  const edw = h('div', { class: 'edwrap' }, gut, ta);
  const wrap = h('div', null,
    h('p', { class: 'note', text: 'One instruction per line, in the notation of the disassembly. Line numbers, comments (; // @) and indentation are ignored. Lines you do not touch keep their exact bytes. An END line starts a new program.' }),
    edw, status, errs,
    h('div', { class: 'btnrow' }, applyBtn,
      h('button', { onclick: () => { ta.value = orig; check(); ta.focus(); } }, 'Revert'),
      h('button', { onclick: stopEditing }, 'Cancel')));
  check();
  // initial height: what the disassembly list shows, i.e. the visible column minus the editor's own note, status and buttons
  edw.style.height = '300px';
  queueMicrotask(() => { const H = colH(); if (H) edw.style.height = Math.max(200, H - (wrap.offsetHeight - 300) - 150) + 'px'; });
  setTimeout(() => ta.focus(), 0);
  return wrap;
}

/** Full, untruncated rendering of a stored value; matrices become a grid inside a scrollable box. */
function valueView(v) {
  const hp = A.helpers.hpstr;
  const cell = e => e.s ? '"' + hp(e.s) + '"' : e.re !== undefined ? e.re + ' + ' + e.im + 'i' : e.x;
  switch (v.t) {
    case 'real': return h('pre', { class: 'valbox', text: v.x });
    case 'complex': return h('pre', { class: 'valbox', text: v.re + ' + ' + v.im + 'i' });
    case 'string': return h('pre', { class: 'valbox wrap', text: '"' + hp(v.bytes) + '"' });
    case 'realmatrix': case 'complexmatrix': {
      const head = h('tr', null, h('th', { class: 'corner', text: v.rows + '×' + v.cols }), ...Array.from({ length: v.cols }, (_, j) => h('th', { text: j + 1 })));
      const body = Array.from({ length: v.rows }, (_, i) => h('tr', null, h('th', { text: i + 1 }), ...Array.from({ length: v.cols }, (_, j) => { const e = v.el[i * v.cols + j]; return h('td', { class: e && e.s ? 'str' : '', text: e ? cell(e) : '' }); })));
      return h('div', { class: 'vmat' }, h('table', null, h('thead', null, head), h('tbody', null, body)));
    }
    case 'list': return h('div', { class: 'vlist' }, v.items.length ? v.items.map((x, i) => h('div', { class: 'vitem' }, h('span', { class: 'idx', text: '[' + (i + 1) + ']' }), valueView(x))) : h('span', { class: 'note', text: 'empty list' }));
    default: return h('pre', { class: 'valbox', text: A.helpers.valueText(v, 4000) });
  }
}
function openVar(name) {
  pushDlg(() => {
    const { stored, usage } = varIndex(); const v = stored.get(name); const cat = varCat(name); const u = usage.get(name);
    const deps = A.varDeps.filter(d => d.dst === name), feeds = A.varDeps.filter(d => d.src === name);
    const ptrIn = A.varPointers.filter(p => p.dst === name), ptrOut = A.varPointers.filter(p => p.src === name);
    const body = [];
    body.push(kv([
      ['Category', [catTag(cat), ' ', CATS[cat].desc && !v ? CATS[cat].desc : '']],
      v ? ['Type', v.kind] : null, v ? ['Bytes in state file', fmt(v.fileBytes)] : null,
      v ? ['Payload (model)', v.shared ? 'shared with another variable' : B(v.payload)] : null,
      v ? ['Scope', v.scope + (v.private ? ' · private' : '') + (v.hidden ? ' · hidden' : '')] : null,
      !v && A.virtual[name] ? ['DM42 manual', A.virtual[name]] : null]));
    if (v) body.push(...sect('Value', valueView(v.value)));
    body.push(...sect('Used by programs (' + (u ? u.progs.size : 0) + ')', u ? h('div', { class: 'tablewrap', style: { maxHeight: '260px' } }, h('table', null,
      h('thead', null, h('tr', null, ['Program', 'Access', 'Count', 'Lines'].map(t => h('th', { text: t, style: { cursor: 'default' } })))),
      h('tbody', null, [...u.progs].map(([pi, es]) => h('tr', null, h('td', null, progLink(pi)), h('td', { text: [...new Set(es.map(e => accessName(e.mode) + (e.via ? ' (indirect)' : '')))].join(' / ') }),
        h('td', { class: 'num', text: es.reduce((a, e) => a + e.count, 0) }), h('td', null, lineLinks(pi, es.flatMap(e => e.lines).sort((a, b) => a - b)))))))) : none(v ? 'No program refers to this variable by name (it may still be used indirectly, or interactively).' : 'None.')));
    body.push(...sect('Depends on (read by a program that writes it)', deps.length ? h('ul', null, deps.map(d => h('li', null, varLink(d.src), ' via ', d.progs.map((p, k) => [k ? ', ' : '', progLink(p)])))) : none()));
    body.push(...sect('Feeds (written by a program that reads it)', feeds.length ? h('ul', null, feeds.map(d => h('li', null, varLink(d.dst), ' via ', d.progs.map((p, k) => [k ? ', ' : '', progLink(p)])))) : none()));
    if (ptrIn.length || ptrOut.length) body.push(...sect('Pointer links', h('ul', null, ptrOut.map(p => h('li', null, 'holds the name of ', varLink(p.dst))), ptrIn.map(p => h('li', null, 'named by pointer ', varLink(p.src))))));
    return { title: name, chips: [chip('Category', CATS[cat].label), v ? chip('Type', v.kind) : null, v ? chip('File bytes', fmt(v.fileBytes)) : null], body };
  });
}
function openReg(n) {
  pushDlg(() => {
    const rg = varIndex().stored.get('REGS'); let val = '—';
    if (rg && rg.value.t === 'realmatrix' && rg.value.el[n]) { const e = rg.value.el[n]; val = e.s ? '"' + A.helpers.hpstr(e.s) + '"' : e.x; }
    const es = A.useEdges.filter(e => e.reg === n); const byProg = new Map(); for (const e of es) { if (!byProg.has(e.prog)) byProg.set(e.prog, []); byProg.get(e.prog).push(e); }
    const stat = A.sigmaReg >= 0 && n >= A.sigmaReg && n < A.sigmaReg + 6;
    const name = 'R' + String(n).padStart(2, '0');
    const body = [kv([['Value', h('span', { class: 'mono', text: val })], ['Storage', 'Row ' + n + ' of the REGS matrix (' + (rg ? rg.value.rows : 0) + ' registers)'],
      stat ? ['Statistics', 'Part of the Σ registers (start R' + String(A.sigmaReg).padStart(2, '0') + ')'] : null]),
      ...sect('Used by programs (' + byProg.size + ')', byProg.size ? h('ul', null, [...byProg].map(([pi, l]) => h('li', null, progLink(pi), ' — ' + [...new Set(l.map(e => accessName(e.mode)))].join(' / ') + ' · ', lineLinks(pi, l.flatMap(e => e.lines).sort((a, b) => a - b))))) : none('No program uses this register by number.'))];
    return { title: name, chips: [chip('Category', 'Numbered register')], body };
  });
}
function openExt(name) {
  pushDlg(() => {
    const u = A.unresolvedProgs.find(x => x.name === name);
    const body = [kv([['Status', 'No program or label named “' + name + '” exists in this state.'],
      ['Possible reasons', 'A library program in another state, an XROM, or a firmware function that this analyzer does not know.']]),
      ...sect('Referenced from', u && u.from.length ? h('ul', null, u.from.map(f => h('li', null, h('span', { class: 'tag', text: f.kind }), progLink(f.prog, f.line), ' line ' + f.line))) : none())];
    return { title: name, chips: [chip('Category', 'Unresolved program')], body };
  });
}

/* ----------------------------------------------------- filterable tables */
function toggleChip(label, color, on, onChange, count) {
  const b = h('button', { type: 'button', class: 'tgl', 'aria-pressed': String(on) },
    h('span', { class: 'swd', style: { background: color } }), label, count != null ? h('span', { class: 'cnt', text: String(count) }) : null);
  b.addEventListener('click', () => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(v)); onChange(v); });
  return b;
}

/* --------------------------------------------------------------- programs */
function renderPrograms(root) {
  const rows = A.programs.map(p => {
    const vs = new Set(); for (const e of A.useEdges) if (e.prog === p.index && e.reg === undefined) vs.add(e.name);
    return Object.assign({}, p, { nvars: vs.size, nregs: p.refs.regs.size, ncalls: p.calls.length, ncalledBy: p.calledBy.length });
  });
  const cols = [
    { key: 'index', label: '#', num: true, render: r => r.index + 1 },
    { key: 'display', label: 'Program', mono: true, render: r => h('span', { class: 'rowname', text: r.display }) },
    { key: 'size', label: 'Bytes', num: true, render: r => fmt(r.size) },
    { key: 'lines', label: 'Lines', num: true },
    { key: 'labels', label: 'Global labels', sortVal: r => r.labels.length, render: r => r.labels.map(l => l.name).join(', ') },
    { key: 'ncalls', label: 'Calls →', num: true }, { key: 'ncalledBy', label: '← Called by', num: true },
    { key: 'nvars', label: 'Named vars', num: true }, { key: 'nregs', label: 'Registers', num: true },
    { key: 'menu', label: 'Entry via', sortVal: r => (r.menu ? 1 : 0), render: r => r.menu ? r.menu.map(m => h('span', { class: 'tag', text: m.kind || 'CUSTOM menu' })) : (r.calledBy.length ? '' : h('span', { class: 'tag warn', text: 'not called' })) },
    { key: '_', label: '', render: () => h('span', { class: 'chev', text: '›' }), nosort: true }
  ];
  const f = { q: '', show: 'all' };
  const count = h('span', { class: 'note' });
  const lastEmpty = () => { const L = A.programs[A.programs.length - 1]; return L && !L.instrs.length; };
  const isEnd = r => lastEmpty() && r.index === A.programs.length - 1;
  const tbl = makeTable(cols, rows, { onRow: r => openProgram(r.index), sort: 'index', dir: 1, maxH: '620px',
    reorder: {
      canDrag: r => !isEnd(r), disabledWhy: r => isEnd(r) ? 'The final .END. always stays last' : '',
      canDrop: (from, to) => true,
      onMove: (from, to, after) => {
        const st = curState; const snap = structuredClone(st.A.state), before = st.A;
        let dest = to.index + (after ? 1 : 0); if (from.index < dest) dest--;
        if (!F42.moveProgram(st.A.state, from.index, dest)) return;
        reanalyze(st); renderStateList(); render();
        const undo = () => { st.A = before; st.A.state = snap; reanalyze(st); renderStateList(); render(); };
        notify('Moved program ' + from.display + ' to position ' + (Math.min(dest, st.A.programs.length - 1) + 1) + '.', undo);
      } },
    filter: r => (!f.q || (r.display + ' ' + r.labels.map(l => l.name).join(' ')).toLowerCase().includes(f.q)) &&
      (f.show === 'all' || (f.show === 'called' && r.calledBy.length) || (f.show === 'uncalled' && !r.calledBy.length) || (f.show === 'menu' && r.menu) || (f.show === 'vars' && r.nvars)),
    onCount: (a, b) => { count.textContent = a === b ? b + ' programs' : a + ' of ' + b + ' programs'; } });
  const q = h('input', { type: 'search', placeholder: 'Filter programs by name…', 'aria-label': 'Filter programs', oninput: () => { f.q = q.value.trim().toLowerCase(); tbl.api.refresh(); } });
  const sel = h('select', { 'aria-label': 'Program filter', onchange: () => { f.show = sel.value; tbl.api.refresh(); } },
    ...[['all', 'All programs'], ['called', 'Called by other programs'], ['uncalled', 'Not called by any program'], ['menu', 'Reachable from a menu'], ['vars', 'Using named variables']].map(([v, t]) => h('option', { value: v, text: t })));
  const fileBtns = h('span', { class: 'btnrow', style: { marginLeft: 'auto' } }, h('button', { title: 'Save programs as a .raw or .txt file', onclick: () => openExport(curState, [], true) }, 'Export…'), h('button', { title: 'Import programs from a .raw file or a .txt listing (or drop the file onto the page)', onclick: pickRawFile }, 'Import…'));
  root.append(h('div', { class: 'panel' }, h('h2', { text: 'Programs' }), h('div', { class: 'toolbar' }, q, sel, count, fileBtns),
    tbl, h('p', { class: 'note', text: 'Drag the ⠿ handle to reorder programs in the state (the final .END. stays last). Export saves programs as .raw or .txt; Import reads a .raw file or a .txt listing (also by dropping it on the page). Click a row to open the program: disassembly, calls, and every variable it uses (all cross-referenced). A program is the code between two END instructions; its name is its first global label.' })));
}

/* -------------------------------------------------------------- variables */
function renderVariables(root) {
  const { stored, nodes, usage } = varIndex();
  const rows = [];
  const add = (name, cat, v) => {
    const u = usage.get(name);
    rows.push({ name, cat, stored: !!v, kind: v ? v.kind : '—', fileBytes: v ? v.fileBytes : 0, payload: v ? (v.shared ? 0 : v.payload) : 0, shared: v && v.shared,
      nused: u ? u.progs.size : 0, reads: u ? u.r : 0, writes: u ? u.w : 0, catLabel: CATS[cat].label,
      preview: v ? shortNums(A.helpers.valueText(v.value, 60).replace(/\n/g, ' ⏎ ')).slice(0, 90) : (CATS[cat].desc || '') });
  };
  for (const v of A.vars) if (v.scope === 'global') add(v.name, typeCat(v.value), v);
  for (const v of A.vars) if (v.scope === 'local') add(v.name, typeCat(v.value), v);
  for (const n of A.varNodes) if (!stored.has(n.name)) add(n.name, n.kind, null);
  const cols = [
    { key: 'name', label: 'Name', mono: true, render: r => h('span', { class: 'rowname', text: r.name }) },
    { key: 'catLabel', label: 'Category', render: r => catTag(r.cat) },
    { key: 'kind', label: 'Type / size' },
    { key: 'fileBytes', label: 'File bytes', num: true, render: r => r.stored ? fmt(r.fileBytes) : '' },
    { key: 'payload', label: 'Payload B', num: true, render: r => !r.stored ? '' : r.shared ? 'shared' : fmt(r.payload) },
    { key: 'nused', label: 'Used by', num: true, render: r => r.nused ? r.nused + ' prog' + (r.nused > 1 ? 's' : '') : (r.stored ? h('span', { class: 'tag warn', text: 'unused' }) : '') },
    { key: 'reads', label: 'Reads', num: true }, { key: 'writes', label: 'Writes', num: true },
    { key: 'preview', label: 'Value / note', mono: true },
    { key: '_', label: '', render: () => h('span', { class: 'chev', text: '›' }), nosort: true }
  ];
  const f = { q: '', off: new Set(), use: 'all', stored: 'all' };
  const count = h('span', { class: 'note' });
  const tbl = makeTable(cols, rows, { onRow: r => openVar(r.name), sort: 'fileBytes', dir: -1, maxH: '620px',
    filter: r => !f.off.has(r.cat) && (!f.q || r.name.toLowerCase().includes(f.q)) && (f.use === 'all' || (f.use === 'used' ? r.nused > 0 : r.nused === 0)) &&
      (f.stored === 'all' || (f.stored === 'stored' ? r.stored : !r.stored)),
    onCount: (a, b) => { count.textContent = a === b ? b + ' names' : a + ' of ' + b + ' names'; } });
  const q = h('input', { type: 'search', placeholder: 'Filter variables by name…', 'aria-label': 'Filter variables', oninput: () => { f.q = q.value.trim().toLowerCase(); tbl.api.refresh(); } });
  const use = h('select', { 'aria-label': 'Usage filter', onchange: () => { f.use = use.value; tbl.api.refresh(); } }, ...[['all', 'Used or unused'], ['used', 'Used by programs'], ['unused', 'Not used by any program']].map(([v, t]) => h('option', { value: v, text: t })));
  const st = h('select', { 'aria-label': 'Stored filter', onchange: () => { f.stored = st.value; tbl.api.refresh(); } }, ...[['all', 'Stored or referenced only'], ['stored', 'Stored in this state'], ['ref', 'Referenced only (not stored)']].map(([v, t]) => h('option', { value: v, text: t })));
  const chips = h('div', { class: 'toolbar' }, h('span', { class: 'note', text: 'Type / category:' }),
    VAR_CATS.filter(c => rows.some(r => r.cat === c)).map(c => toggleChip(CATS[c].label, CATS[c].color, true, on => { on ? f.off.delete(c) : f.off.add(c); tbl.api.refresh(); }, rows.filter(r => r.cat === c).length)));
  root.append(h('div', { class: 'panel' }, h('h2', { text: 'Variables' }), h('div', { class: 'toolbar' }, q, use, st, count), chips, tbl,
    h('p', { class: 'note', text: 'Lists every stored variable plus every name that programs reference (DM42 virtual, local, run-time, unresolved). Click a row for the value and a cross-reference to all programs that read or write it.' })));

  const regs = stored.get('REGS');
  if (regs && regs.value.t === 'realmatrix') {
    const m = regs.value; const use2 = new Map(A.registers.map(r => [r.n, r])); const rr = [];
    for (let i = 0; i < m.rows * m.cols; i++) {
      const e = m.el[i]; const u = use2.get(i) || { r: 0, w: 0 };
      const progs = new Set(); for (const ed of A.useEdges) if (ed.reg === i) progs.add(ed.prog);
      rr.push({ n: i, name: 'R' + String(i).padStart(2, '0'), val: shortNums(e.s ? '"' + A.helpers.hpstr(e.s) + '"' : e.x), r: u.r, w: u.w, progs: progs.size, stat: A.sigmaReg >= 0 && i >= A.sigmaReg && i < A.sigmaReg + 6 });
    }
    root.append(h('div', { class: 'panel' }, h('h2', { text: 'Numbered registers (REGS, ' + rr.length + ' registers)' }),
      makeTable([{ key: 'name', label: 'Register', mono: true, render: r => [h('span', { class: 'rowname', text: r.name }), r.stat ? h('span', { class: 'tag', text: 'Σ' }) : null] }, { key: 'val', label: 'Value', mono: true },
        { key: 'r', label: 'Static reads', num: true }, { key: 'w', label: 'Static writes', num: true },
        { key: 'progs', label: 'Programs', num: true, render: r => r.progs || h('span', { class: 'tag', text: 'unused' }) }, { key: '_', label: '', render: () => h('span', { class: 'chev', text: '›' }), nosort: true }],
      rr, { maxH: '340px', sort: 'name', dir: 1, onRow: r => openReg(r.n) }),
      h('p', { class: 'note', text: 'Numbered registers are the rows of the REGS matrix (SIZE = ' + rr.length + '). “Static” counts are instructions in program code; indirect accesses (STO IND …) are not resolved. Σ marks the 6 statistics registers starting at R' + String(A.sigmaReg).padStart(2, '0') + '.' + (A.statsUse.length && rr.some(r => r.stat && (r.r || r.w)) ? ' Programs using statistics functions (' + A.statsUse.map(pname).join(', ') + ') and R-registers in that range may collide.' : '') })));
  }
  root.append(h('div', { class: 'panel' }, h('h2', { text: 'Stack, LASTX, ALPHA' }),
    h('dl', { class: 'kv' }, h('dt', { text: 'Stack depth' }), h('dd', { text: String(A.stack.depth) }),
      A.stack.items.slice().reverse().map((t, i) => [h('dt', { text: i < 4 ? 'XYZT'[i] : 'Level ' + (i + 1) }), h('dd', { class: 'mono', text: shortNums(t) })]),
      h('dt', { text: 'LASTX' }), h('dd', { class: 'mono', text: A.stack.lastx }), h('dt', { text: 'ALPHA' }), h('dd', { class: 'mono', text: A.stack.alpha || '(empty)' }))));
}

