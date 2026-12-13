/* ----------------------------------------------------------- dependencies */
const ECATS = {
  call: { label: 'Calls (XEQ)', c: 'var(--e-call)', kinds: ['call'] },
  goto: { label: 'Jumps (GTO)', c: 'var(--e-call)', dash: '6 3', kinds: ['goto'] },
  ref: { label: 'Program refs', c: 'var(--e-ref)', kinds: ['varmenu', 'pgmint', 'pgmslv', 'pgmvar', 'clp', 'prp'], desc: 'VARMENU, PGMINT, PGMSLV, PGMVAR, CLP, PRP' },
  menu: { label: 'Menus & keys', c: 'var(--e-key)', dash: '2 3', kinds: ['key', 'assign', 'menu'], desc: 'CUSTOM menu, KEY n XEQ/GTO, ASSIGN' },
  read: { label: 'Reads', c: 'var(--e-r)', desc: 'variable → program' },
  write: { label: 'Writes', c: 'var(--e-w)', desc: 'program → variable' },
  rw: { label: 'Read + write', c: 'var(--e-rw)', desc: 'program ⇄ variable' },
  use: { label: 'Declarations', c: 'var(--e-misc)', dash: '2 3', desc: 'MVAR, CLV' },
  ptr: { label: 'Pointers', c: 'var(--e-misc)', dash: '5 3', desc: 'string variable holding another variable’s name' },
  dep: { label: 'Data flow', c: 'var(--e-rw)', desc: 'variable → variable, via a program' }
};
const ecatOfKind = k => Object.keys(ECATS).find(c => ECATS[c].kinds && ECATS[c].kinds.includes(k));
const edgeSw = (c, dash) => h('span', { class: 'sw2', style: { borderColor: c, borderTopStyle: dash ? 'dashed' : 'solid' } });
const GROUPS = [
  { id: 'prog', label: 'Programs', color: 'var(--k-prog)', cats: ['prog'] },
  { id: 'var', label: 'Variables', color: 'var(--s1)', cats: ['real', 'complex', 'string', 'matrix', 'list'], desc: 'Stored variables of any type (real, complex, string, matrix, list)' },
  { id: 'virtual', label: 'DM42 virtual', color: CATS.virtual.color, cats: ['virtual'] },
  { id: 'local', label: 'Local (LSTO)', color: CATS.local.color, cats: ['local'] },
  { id: 'temp', label: 'Run-time temp', color: CATS.temp.color, cats: ['temp'] },
  { id: 'param', label: 'MVAR parameter', color: CATS.param.color, cats: ['param'] },
  { id: 'unresolved', label: 'Unresolved', color: CATS.unresolved.color, cats: ['unresolved'] },
  { id: 'register', label: 'Numbered register', color: CATS.register.color, cats: ['register'] },
  { id: 'ext', label: 'Unresolved program', color: CATS.ext.color, cats: ['ext'] }
];
const groupOf = c => GROUPS.find(g => g.cats.includes(c));
const PROG_VIEWS = { combined: ['call', 'goto', 'ref', 'menu', 'read', 'write', 'rw', 'use', 'ptr'], programs: ['call', 'goto', 'ref', 'menu'], flow: ['dep', 'ptr'] };

let compareId = null, splitOn = false;
function nodeRoots(n) { return n.kind === 'prog' ? { progs: [n.ref], vars: [] } : (n.kind === 'var' && n.stored) ? { progs: [], vars: [n.ref] } : null; }

const depPersist = { view: 'combined', nodeOff: new Set(['register']), edgeOff: new Set(), unref: false, hl: 'near' };
function renderDeps(root) {
  const ui = { label: null, q: '' };
  for (const k of Object.keys(depPersist)) Object.defineProperty(ui, k, { get: () => depPersist[k], set: v => { depPersist[k] = v; }, enumerable: true });
  const cmpState = () => {
    if (!splitOn) return null;
    let s = states.find(x => x.id === compareId && x !== curState);
    if (!s) { s = states.find(x => x !== curState) || null; compareId = s ? s.id : null; }
    return s;
  };
  const panes = [];   // {st, box, host, g, title}
  const st0 = curState;
  const counts = {};
  withA(st0.A, () => {
    const { stored, nodes: vnodes } = varIndex();
    const inc = c => counts[c] = (counts[c] || 0) + 1;
    A.programs.forEach(() => inc('prog'));
    new Set([...stored.keys(), ...vnodes.keys()]).forEach(n => inc(varCat(n)));
    counts.register = new Set(A.registers.map(r => r.n)).size;
    A.unresolvedProgs.forEach(() => inc('ext'));
    ui.label = (A.programs.length + counts.real + (counts.complex || 0) + (counts.string || 0) + (counts.matrix || 0) > 50) ? 'prog' : 'all';
  });

  const nodeBox = h('div', { class: 'fchips' }), edgeBox = h('div', { class: 'fchips' });
  const panesEl = h('div', { class: 'panes' });
  const insp = h('div', { class: 'insp' });
  const info = h('span', { class: 'note' });
  const hits = h('div', { class: 'note', style: { marginTop: '4px' } });
  let sel = null;   // {pane, n}

  const viewSel = h('select', { 'aria-label': 'Graph view', onchange: () => { ui.view = viewSel.value; fillChips(); rebuildAll(); } },
    h('option', { value: 'combined', text: 'Programs + variables' }), h('option', { value: 'programs', text: 'Programs only (call graph)' }), h('option', { value: 'flow', text: 'Variable data flow' }));
  const lblSel = h('select', { 'aria-label': 'Labels', onchange: () => { ui.label = lblSel.value; panes.forEach(p => p.g && p.g.setLabelMode(ui.label)); } },
    h('option', { value: 'all', text: 'Labels: all' }), h('option', { value: 'prog', text: 'Labels: programs + focus' }), h('option', { value: 'focus', text: 'Labels: focus only' }));
  lblSel.value = ui.label; viewSel.value = ui.view;
  const hlSel = h('select', { 'aria-label': 'Highlight mode', title: 'What is highlighted when a node is selected', onchange: () => { ui.hl = hlSel.value; panes.forEach(p => p.g && p.g.refresh()); showInsp(sel); } },
    h('option', { value: 'near', text: 'Highlight: neighbourhood' }), h('option', { value: 'down', text: 'Highlight: all it depends on' }), h('option', { value: 'up', text: 'Highlight: all that depend on it' }));
  hlSel.value = ui.hl;
  const q = h('input', { type: 'search', placeholder: 'Find node…', 'aria-label': 'Find node', oninput: () => { ui.q = q.value; let n = 0; panes.forEach(p => { if (p.g) n += p.g.search(q.value); }); hits.textContent = ui.q ? n + ' found' : ''; } });
  const unrefCb = h('input', { type: 'checkbox', onchange: () => { ui.unref = unrefCb.checked; rebuildAll(); } }); unrefCb.checked = ui.unref;
  const splitBtn = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => { splitOn = !splitOn; updSplit(); setPanes(); } }, 'Split view');
  function updSplit() {
    const others = states.some(s => s !== curState);
    if (!others) splitOn = false;
    splitBtn.disabled = !others; splitBtn.setAttribute('aria-pressed', String(splitOn)); splitBtn.classList.toggle('on', splitOn);
    splitBtn.title = others ? 'Show a second state next to this one (drag programs and variables between them)' : 'Load or create a second state to use the split view';
  }

  const ucat = m => (m === 'r' ? 'read' : m === 'w' || m === 'local' ? 'write' : m === 'rw' ? 'rw' : 'use');
  function availEdge(c) {
    return withA(st0.A, () => {
      if (ECATS[c].kinds) return A.callEdges.some(e => ECATS[c].kinds.includes(e.kind)) || (c === 'menu' && A.customMenu.some(m => m.prog !== null));
      if (c === 'dep') return A.varDeps.length > 0;
      if (c === 'ptr') return A.varPointers.length > 0;
      return A.useEdges.some(e => ucat(e.mode) === c) || c === 'rw';
    });
  }
  function fillChips() {
    nodeBox.replaceChildren(); edgeBox.replaceChildren();
    const ids = ui.view === 'programs' ? ['prog', 'ext'] : ui.view === 'flow' ? GROUPS.filter(x => x.id !== 'prog' && x.id !== 'ext').map(x => x.id) : GROUPS.map(x => x.id);
    for (const gid of ids) { const gr = GROUPS.find(x => x.id === gid); const n = gr.cats.reduce((a, c) => a + (counts[c] || 0), 0); if (!n) continue;
      const b = toggleChip(gr.label, gr.color, !ui.nodeOff.has(gid), on => { on ? ui.nodeOff.delete(gid) : ui.nodeOff.add(gid); rebuildAll(); }, n); if (gr.desc) b.title = gr.desc; nodeBox.append(b); }
    for (const c of PROG_VIEWS[ui.view]) {
      if (!availEdge(c)) continue;
      const b = toggleChip(ECATS[c].label, 'transparent', !ui.edgeOff.has(c), on => { on ? ui.edgeOff.delete(c) : ui.edgeOff.add(c); rebuildAll(); });
      b.querySelector('.swd').replaceWith(edgeSw(ECATS[c].c, ECATS[c].dash)); if (ECATS[c].desc) b.title = ECATS[c].desc; edgeBox.append(b);
    }
  }

  function build(st) { return withA(st.A, () => {
    const { stored, nodes: vnodes, usage } = varIndex();
    const allVars = new Set([...stored.keys(), ...vnodes.keys()]);
    const nodes = [], edges = []; const ids = new Set();
    const addNode = n => { if (!ids.has(n.id)) { ids.add(n.id); nodes.push(n); } };
    const on = c => !ui.nodeOff.has(groupOf(c).id), eon = c => !ui.edgeOff.has(c);
    const view = ui.view;
    if (view !== 'flow' && on('prog')) A.programs.forEach(p => addNode({ id: 'p' + p.index, label: p.display, isProg: true, shape: 'rect', r: nodeR(p.size, 15), color: CATS.prog.color, kind: 'prog', ref: p.index, title: p.display + ' — ' + B(p.size) + ', ' + p.lines + ' lines' }));
    const pid = v => typeof v === 'number' ? 'p' + v : 'x:' + v;
    const callish = view !== 'flow';
    if (callish) for (const e of A.callEdges) {
      const c = ecatOfKind(e.kind); if (!c || !eon(c) || !PROG_VIEWS[view].includes(c)) continue;
      if (e.src === e.dst && e.kind === 'goto') continue;
      if (typeof e.dst !== 'number') { if (!on('ext')) continue; addNode({ id: pid(e.dst), label: e.extName, r: 8, shape: 'rect', color: CATS.ext.color, dashed: true, kind: 'ext', ref: e.extName, title: e.extName + ' — ' + (e.ext === 'builtin' ? 'built-in function' : 'not found in this state') }); }
      edges.push({ src: pid(e.src), dst: pid(e.dst), color: ECATS[c].c, dash: ECATS[c].dash, cat: c, width: 1.3 + Math.min(1.7, Math.log2(e.count + 1) * .5), title: e.kind.toUpperCase() + ' ×' + e.count + ' · ' + lineTxt(e.lines) });
    }
    if (callish && on('prog') && eon('menu') && PROG_VIEWS[view].includes('menu')) {
      const ms = A.customMenu.filter(m => m.prog !== null);
      if (ms.length) { addNode({ id: 'menu', label: 'CUSTOM menu', r: 9, color: 'var(--k-menu)', kind: 'menu', title: 'Programs assigned to the CUSTOM / program menu' });
        ms.forEach(m => edges.push({ src: 'menu', dst: 'p' + m.prog, color: ECATS.menu.c, dash: ECATS.menu.dash, cat: 'menu', width: 1.4, title: 'menu key ' + m.key + ': ' + m.label })); }
    }
    const addVar = name => {
      const cat = varCat(name); if (!on(cat)) return null;
      const v = stored.get(name);
      addNode({ id: 'v:' + name, label: name, r: v ? nodeR(v.fileBytes, 8) : 8, color: groupOf(cat).color, dashed: cat === 'unresolved' || cat === 'temp', kind: 'var', cat, ref: name, stored: !!v,
        title: name + ' — ' + CATS[cat].label + (v ? ', ' + v.kind + ', ' + B(v.fileBytes) : '') });
      return 'v:' + name;
    };
    if (view === 'combined') {
      const agg = new Map();
      for (const e of A.useEdges) {
        if (e.reg !== undefined) continue;
        const k = e.prog + '|' + e.name; const o = agg.get(k) || { prog: e.prog, name: e.name, r: 0, w: 0, o: 0, lines: [] };
        if (e.mode === 'r') o.r += e.count; else if (e.mode === 'w' || e.mode === 'local') o.w += e.count; else if (e.mode === 'rw') { o.r += e.count; o.w += e.count; } else o.o += e.count;
        o.lines.push(...e.lines); agg.set(k, o);
      }
      for (const o of agg.values()) {
        const c = o.o && !o.r && !o.w ? 'use' : o.r && o.w ? 'rw' : o.w ? 'write' : 'read';
        if (!eon(c) || !ids.has('p' + o.prog)) continue;
        const vn = addVar(o.name); if (!vn) continue;
        const t = o.name + ' ↔ ' + pname(o.prog) + ': ' + (o.r ? 'read ×' + o.r : '') + (o.r && o.w ? ', ' : '') + (o.w ? 'write ×' + o.w : '') + (o.o ? ' declared ×' + o.o : '') + ' · ' + lineTxt([...new Set(o.lines)].sort((a, b) => a - b));
        const w = 1.1 + Math.min(1.4, Math.log2(o.r + o.w + o.o + 1) * .4);
        if (c === 'read') edges.push({ src: vn, dst: 'p' + o.prog, color: ECATS.read.c, cat: c, width: w, title: t });
        else if (c === 'write') edges.push({ src: 'p' + o.prog, dst: vn, color: ECATS.write.c, cat: c, width: w, title: t });
        else if (c === 'rw') edges.push({ src: 'p' + o.prog, dst: vn, color: ECATS.rw.c, cat: c, width: w, both: true, title: t });
        else edges.push({ src: 'p' + o.prog, dst: vn, color: ECATS.use.c, dash: ECATS.use.dash, cat: c, width: 1.1, arrow: false, title: t });
      }
      if (on('register') && eon('read')) {
        const ra = new Map();
        for (const e of A.useEdges) if (e.reg !== undefined) { const k = e.prog + '|' + e.reg; const o = ra.get(k) || { prog: e.prog, n: e.reg, r: 0, w: 0 }; if (e.mode === 'r' || e.mode === 'rw') o.r += e.count; if (e.mode !== 'r') o.w += e.count; ra.set(k, o); }
        for (const o of ra.values()) { const c = o.r && o.w ? 'rw' : o.w ? 'write' : 'read'; if (!eon(c) || !ids.has('p' + o.prog)) continue;
          const nm = 'R' + String(o.n).padStart(2, '0');
          addNode({ id: 'r:' + o.n, label: nm, r: 4.5, color: CATS.register.color, kind: 'reg', ref: o.n, cat: 'register', title: nm + ' — numbered register' });
          const t = nm + ' ↔ ' + pname(o.prog);
          if (c === 'read') edges.push({ src: 'r:' + o.n, dst: 'p' + o.prog, color: ECATS.read.c, cat: c, width: 1, title: t });
          else edges.push({ src: 'p' + o.prog, dst: 'r:' + o.n, color: ECATS[c].c, cat: c, width: 1, both: c === 'rw', title: t }); }
      }
      if (ui.unref && eon('read')) for (const n of allVars) if (!usage.has(n)) addVar(n);
    }
    if (view !== 'programs' && eon('ptr')) for (const p of A.varPointers) {
      const a = ids.has('v:' + p.src) ? 'v:' + p.src : (view === 'flow' || ui.unref ? addVar(p.src) : null), b = ids.has('v:' + p.dst) ? 'v:' + p.dst : (view === 'flow' || ui.unref ? addVar(p.dst) : null);
      if (a && b) edges.push({ src: a, dst: b, color: ECATS.ptr.c, dash: ECATS.ptr.dash, cat: 'ptr', width: 1.2, title: p.src + ' holds the name “' + p.dst + '”' });
    }
    if (view === 'flow' && eon('dep')) {
      for (const d of A.varDeps) { const a = addVar(d.src), b = addVar(d.dst); if (a && b) edges.push({ src: a, dst: b, color: ECATS.dep.c, cat: 'dep', width: 1.3 + Math.min(2, d.progs.length * .5), title: d.src + ' → ' + d.dst + ' via ' + d.progs.map(pname).join(', ') }); }
      if (ui.unref) for (const n of allVars) addVar(n);
    }
    const deg = new Map(); for (const e of edges) { deg.set(e.src, 1); deg.set(e.dst, 1); }
    return { nodes: nodes.filter(n => deg.has(n.id) || (n.kind === 'prog' && view !== 'flow') || ui.unref), edges };
  }); }

  /* ---- highlight sets (full dependencies / dependents) ---- */
  function focusFor(pane) {
    return id => {
      if (ui.hl === 'near') return null;
      const roots = id[0] === 'p' && /^p\d+$/.test(id) ? { progs: [+id.slice(1)], vars: [] } : id.startsWith('v:') ? { progs: [], vars: [id.slice(2)] } : null;
      if (!roots) return null;
      const cl = withA(pane.st.A, () => F42.closure(A, roots.progs, roots.vars, ui.hl));
      const s = new Set([id]);
      cl.progs.forEach(i => s.add('p' + i)); cl.vars.forEach(n => s.add('v:' + n)); cl.regs.forEach(n => s.add('r:' + n)); cl.ext.forEach(n => s.add('x:' + n));
      if (ui.hl === 'down') { const near = pane.g.nbr.get(id); if (near) for (const x of near) if (x === 'menu') s.add(x); }
      return s;
    };
  }

  /* ---- panes ---- */
  function makePane(st, role) {
    const box = h('div', { class: 'pane' }), head = h('div', { class: 'panehead' }), host = h('div', { class: 'graphbox' });
    box.append(head, host);
    const pane = { st, box, host, head, g: null, role };
    const info2 = h('span', { class: 'note', text: ' ' + st.A.programs.length + ' programs · ' + st.A.mem.variables.count + ' variables' });
    if (role === 'other') {
      const sel = h('select', { class: 'panesel', 'aria-label': 'State shown in the split view', onchange: () => { compareId = +sel.value; setPanes(); } },
        ...states.filter(s => s !== curState).map(s => h('option', { value: s.id, text: s.name })));
      sel.value = String(st.id); head.append(sel, info2);
    } else head.append(h('b', { text: st.name }), info2);
    return pane;
  }
  function rebuildPane(pane) {
    if (pane.g) pane.g.destroy();
    const { nodes, edges } = build(pane.st);
    const cmp = panes.length > 1;
    pane.g = new ForceGraph(pane.host, { nodes, edges, cache: pane.st.pos[ui.view], k: 60, labelMode: ui.label, label: 'Dependency graph of ' + pane.st.name,
      onSelect: n => { sel = n ? { pane, n } : (sel && sel.pane === pane ? null : sel); if (n) panes.forEach(p => { if (p !== pane && p.g && p.g.selected != null) { p.g.selected = null; p.g.refresh(); } }); showInsp(sel); },
      onOpen: n => openNode(pane, n), focusFn: focusFor(pane),
      canDrag: n => !!nodeRoots(n), onDragOut: cmp ? (ev, n) => dragGhost(pane, ev, n) : null, onDrop: cmp ? (ev, n) => dropNode(pane, ev, n) : null });
    pane.g.focusFn = focusFor(pane);
    if (ui.q) pane.g.search(ui.q);
  }
  function rebuildAll() {
    sel = null; showInsp(null);
    panes.forEach(rebuildPane);
    info.textContent = panes.map(p => p.g.nodes.length + ' nodes · ' + p.g.edges.length + ' edges').join('  |  ');
    if (curTab === 'deps') requestAnimationFrame(() => panes.forEach(p => { p.g.reshape(); p.g.fit(); }));
  }
  function setPanes() {
    panes.forEach(p => p.g && p.g.destroy()); panes.length = 0; panesEl.replaceChildren();
    panes.push(makePane(st0, 'main'));
    const c = cmpState(); if (c) panes.push(makePane(c, 'other'));
    panesEl.classList.toggle('two', panes.length > 1);
    panes.forEach(p => panesEl.append(p.box));
    updSplit(); rebuildAll();
  }
  function openNode(pane, n) {
    openWith(pane.st.A, () => n.kind === 'prog' ? openProgram(n.ref) : n.kind === 'var' ? openVar(n.ref) : n.kind === 'reg' ? openReg(n.ref) : n.kind === 'ext' ? openExt(n.ref) : null);
  }

  /* ---- drag & drop between panes ---- */
  let ghost = null;
  const paneAt = (x, y) => panes.find(p => { const r = p.box.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
  function dragGhost(src, ev, n) {
    if (!ev) { ghost && ghost.remove(); ghost = null; panes.forEach(p => p.box.classList.remove('droptarget')); return; }
    if (!ghost) { const cl = withA(src.st.A, () => { const r = nodeRoots(n); return F42.closure(A, r.progs, r.vars, 'down'); });
      ghost = h('div', { class: 'dragghost' }, n.label, h('small', { text: ' + ' + (cl.progs.size + F42.storedNames(src.st.A, cl.vars).length - 1) + ' dependencies' })); document.body.append(ghost); }
    ghost.style.left = ev.clientX + 12 + 'px'; ghost.style.top = ev.clientY + 12 + 'px';
    const over = paneAt(ev.clientX, ev.clientY);
    panes.forEach(p => p.box.classList.toggle('droptarget', p !== src && p === over));
  }
  function dropNode(src, ev, n) {
    const over = paneAt(ev.clientX, ev.clientY);
    if (!over || over === src) return;
    const r = nodeRoots(n); if (!r) return;
    openTransfer(src.st, over.st, r.progs, r.vars);
  }

  /* ---- inspector ---- */
  function showInsp(s) {
    if (!s) { insp.replaceChildren(...[h('p', { class: 'note', text: 'Click a node to highlight it and list its links here. Double-click (or press Enter) opens the full details. Drag to pin a node, scroll to zoom, drag the background to pan.' }),
      panes.length > 1 ? h('p', { class: 'note', text: 'Drag a program or variable from one graph onto the other to copy or move it together with everything it depends on.' }) : null,
      h('h3', { text: 'Legend' }), h('div', { class: 'leg' }, [['prog', 'Programs (squares)'], ['var', 'Stored variables (circles)'], ['unresolved', 'Dashed = not stored / unresolved']].map(([c, t]) => h('div', null, h('span', { class: 'swd', style: { background: GROUPS.find(x => x.id === c).color, borderRadius: c === 'prog' ? '2px' : '50%' } }), t)))].filter(Boolean)); return; }
    const { pane, n } = s, g = pane.g;
    const out = g.edges.filter(e => e.src === n.id), inn = g.edges.filter(e => e.dst === n.id);
    const nb = (e, k) => { const o = g.byId.get(e[k]); return h('a', { class: 'xref', href: '#', onclick: ev => { ev.preventDefault(); g.select(o.id); }, text: o.label }); };
    const list = (l, k) => l.length ? h('ul', null, l.slice(0, 60).map(e => h('li', null, h('span', { class: 'tag', text: ECATS[e.cat].label }), nb(e, k), e.both ? ' ⇄' : ''))) : h('p', { class: 'note', text: 'none' });
    let hlInfo = null;
    if (ui.hl !== 'near') { const set = focusFor(pane)(n.id); if (set) hlInfo = h('p', { class: 'note', text: (ui.hl === 'down' ? 'Depends on ' : 'Needed by ') + (set.size - 1) + ' other node' + (set.size === 2 ? '' : 's') + ' (highlighted).' }); }
    const roots = nodeRoots(n); const targets = states.filter(x => x !== pane.st);
    let xfer = null;
    if (roots) {
      const sel2 = h('select', { 'aria-label': 'Target state' }, ...targets.map(x => h('option', { value: x.id, text: x.name })));
      const oc = panes.find(p => p !== pane); if (oc) sel2.value = String(oc.st.id);
      const go = move => { const dst = states.find(x => x.id === +sel2.value); if (dst) openTransfer(pane.st, dst, roots.progs, roots.vars, move ? 'move' : 'copy'); };
      const del = h('button', { class: 'danger', onclick: () => openDelete(pane.st, roots.progs, roots.vars) }, 'Delete…');
      const exp = h('button', { disabled: !roots.progs.length, title: roots.progs.length ? 'Save the program and everything it calls as a .raw or .txt file' : 'Select a program to export', onclick: () => openExport(pane.st, roots.progs, false) }, 'Export…');
      xfer = [h('h4', { text: 'Copy / move / export / delete with dependencies' }), targets.length ? [sel2, h('div', { class: 'btnrow' }, h('button', { onclick: () => go(false) }, 'Copy…'), h('button', { onclick: () => go(true) }, 'Move…'), exp, del)]
        : [h('div', { class: 'btnrow' }, exp, del), h('p', { class: 'note', text: 'Load or create a second state to copy or move this.' })]];
    }
    insp.replaceChildren(...[h('h3', { class: 'mono', text: n.label }), panes.length > 1 ? h('p', { class: 'note', text: 'in ' + pane.st.name }) : null, h('p', { class: 'note', text: n.title || '' }),
      n.kind !== 'menu' ? h('button', { class: 'primary', onclick: () => openNode(pane, n) }, 'Details… ›') : null, hlInfo, xfer,
      h('h4', { text: 'Outgoing (' + out.length + ')' }), list(out, 'dst'), h('h4', { text: 'Incoming (' + inn.length + ')' }), list(inn, 'src')].flat(Infinity).filter(Boolean));
  }

  fillChips(); updSplit();
  const side = h('div', { class: 'filters' },
    h('h3', { text: 'View' }), viewSel, hlSel, lblSel,
    h('h3', { text: 'Nodes' }), nodeBox, h('label', { class: 'chk' }, unrefCb, 'include unreferenced variables'),
    h('h3', { text: 'Edges' }), edgeBox,
    h('h3', { text: 'Find' }), q, hits);
  const bar = h('div', { class: 'toolbar' }, h('button', { onclick: () => panes.forEach(p => p.g && p.g.fit()) }, 'Fit'), h('button', { onclick: () => panes.forEach(p => p.g && p.g.releaseAll()) }, 'Release pins'),
    h('button', { onclick: () => { panes.forEach(p => p.st.pos[ui.view].clear()); rebuildAll(); } }, 'Re-layout'), splitBtn, info);
  root.append(h('div', { class: 'panel' }, h('h2', { text: 'Dependencies' }), bar, h('div', { class: 'deplayout' }, side, panesEl, insp)));
  graphs.dep = { fit() { panes.forEach(p => p.g && p.g.fit()); }, reshape() { panes.forEach(p => p.g && p.g.reshape()); } };
  setPanes();
}

/* ------------------------------------------------------------ transfer dialog */
let lastSnapshot = null;
function openTransfer(srcSt, dstSt, rootProgs, rootVars, mode0) {
  const imp = mode0 === 'import';
  const plan = F42.planTransfer(srcSt.A, dstSt.A, rootProgs, rootVars);
  if (imp) { plan.items = plan.items.filter(it => it.kind === 'prog'); plan.notes = plan.notes.filter(n => !/different number formats|REGS|Only the register/.test(n)).map(n => n.replace(/^Referenced but not stored in the source \(not transferred\)/, 'Variables the programs use (not part of a program file)').replace(/in the source either/, 'in the file either')); if (srcSt.A.state.importTail) plan.notes.push('The file did not end with END; one was added to the last program.'); }
  const items = plan.items;
  const actions = {}; items.forEach(it => actions[it.key] = it.status === 'new' ? 'copy' : 'skip');
  let move = mode0 === 'move';
  const rootNames = imp ? rootProgs.length + ' program' + (rootProgs.length === 1 ? '' : 's') : [...rootProgs.map(i => srcSt.A.programs[i].display), ...rootVars].join(', ');
  const summary = h('div', { class: 'note' }), applyBtn = h('button', { class: 'primary' });
  const rows = items.map(it => {
    const cb = h('input', { type: 'checkbox', 'aria-label': 'Include ' + it.name });
    cb.checked = actions[it.key] === 'copy'; if (it.status === 'identical') { cb.disabled = true; cb.checked = false; }
    cb.addEventListener('change', () => { actions[it.key] = cb.checked ? (it.status === 'conflict' ? 'overwrite' : 'copy') : 'skip'; refresh(); });
    it.cb = cb; it.lbl = h('span'); it.srcCell = h('td', { class: 'srccol note' });
    const stat = it.status === 'new' ? h('span', { class: 'tag', text: 'new' }) : it.status === 'identical' ? h('span', { class: 'tag', text: 'identical in target' }) : h('span', { class: 'tag warn', text: '⚠ conflict: different content' });
    return h('tr', { class: it.status === 'conflict' ? 'conf' : '' }, h('td', null, it.kind === 'prog' ? 'Program' : it.kind === 'reg' ? 'Register' : 'Variable'), h('td', { class: 'mono' }, it.name, it.root ? h('span', { class: 'tag', text: 'selected' }) : null),
      h('td', { class: 'note', text: it.kind === 'prog' ? B(it.bytes) : it.kind === 'reg' ? it.info + (it.status === 'identical' ? '' : '  (target: ' + it.dstInfo + ')') : it.info + ', ' + B(it.bytes) }), h('td', null, stat), h('td', null, h('label', { class: 'chk' }, cb, it.lbl)), it.srcCell);
  });
  const nconf = items.filter(i => i.status === 'conflict').length;
  const tbl = h('table', null, h('thead', null, h('tr', null, ['Kind', 'Name', 'Size', 'Status in target', 'Include', 'In “' + srcSt.name + '” afterwards'].map((t, i) => h('th', { text: t, class: i === 5 ? 'srccol' : '', style: { cursor: 'default' } })))), h('tbody', null, rows));
  function setAll(v) { for (const it of items) if (it.status === 'conflict') { actions[it.key] = v; it.cb.checked = v === 'overwrite'; } refresh(); }
  function refresh() {
    const n = (k, a) => items.filter(i => i.kind === k && (actions[i.key] === 'copy' || actions[i.key] === 'overwrite') && (a ? i.status === a : true)).length;
    summary.textContent = n('prog') + ' program' + (n('prog') === 1 ? '' : 's') + ', ' + n('var') + ' variable' + (n('var') === 1 ? '' : 's') + (n('reg') ? ' and ' + n('reg') + ' register entr' + (n('reg') === 1 ? 'y' : 'ies') : '') + ' will be written to “' + dstSt.name + '”.';
    tbl.classList.toggle('nosrc', !move || imp);
    const rem = move ? F42.planRemoval(srcSt.A, items, actions) : null;
    for (const it of items) {
      const kept = rem && rem.kept.get(it.key);
      it.lbl.textContent = it.status === 'identical' ? 'Nothing to do' : it.status === 'conflict' ? 'Overwrite target’s' : (imp ? 'Import' : move && !kept && it.kind !== 'reg' ? 'Move' : 'Copy');
      const incl = it.status === 'identical' || actions[it.key] === 'copy' || actions[it.key] === 'overwrite';
      it.srcCell.textContent = !move ? '' : it.kind === 'reg' ? '—' : !incl ? 'Stays (not transferred)' : kept ? 'Kept — ' + kept + ' (copied instead)' : 'Removed';
    }
    applyBtn.textContent = imp ? 'Import' : move ? 'Move' : 'Copy';
  }
  const radio = (val, label) => h('label', { class: 'chk' }, h('input', { type: 'radio', name: 'xmode', value: val, checked: (val === 'move') === move, onchange: () => { move = val === 'move'; refresh(); } }), label);
  applyBtn.addEventListener('click', () => {
    const snap = { src: structuredClone(srcSt.A.state), dst: structuredClone(dstSt.A.state) };
    const before = { s: srcSt.A, d: dstSt.A };
    const rem = F42.applyTransfer(srcSt.A, dstSt.A, items.map(({ cb, lbl, srcCell, ...rest }) => rest), actions, move);
    reanalyze(dstSt); if (move) reanalyze(srcSt);
    closeDlg();
    const undo = () => { srcSt.A = before.s; dstSt.A = before.d; srcSt.A.state = snap.src; dstSt.A.state = snap.dst; reanalyze(srcSt); reanalyze(dstSt); renderStateList(); render(); };
    const cnt = k => items.filter(i => i.kind === k && ['copy', 'overwrite'].includes(actions[i.key]) && i.status !== 'identical').length;
    const nP = cnt('prog'), nV = cnt('var'), nR = cnt('reg');
    renderStateList(); if (curState === srcSt || curState === dstSt) render();
    notify((imp ? 'Imported ' : move ? 'Moved ' : 'Copied ') + nP + ' program(s), ' + nV + ' variable(s)' + (nR ? ' and ' + nR + ' register(s)' : '') + ' ' + (imp ? 'into' : 'to') + ' “' + dstSt.name + '”.', undo);
  });
  const body = [
    imp ? h('p', null, 'Import the programs of ', h('b', { text: srcSt.name }), ' into ', h('b', { text: dstSt.name }), '. Programs that already exist there with identical content are skipped; tick “Overwrite target’s” to replace a program with the same label.')
      : h('p', null, 'From ', h('b', { text: srcSt.name }), ' to ', h('b', { text: dstSt.name }), '. Selected: ', h('span', { class: 'mono', text: rootNames }), ' — together with everything it needs.'),
    imp ? null : h('div', { class: 'xmode' }, radio('copy', 'Copy (keep in source)'), radio('move', 'Move (remove from source what is no longer needed there)')),
    nconf ? h('div', { class: 'warnbox' }, h('b', { text: nconf + ' conflict' + (nconf > 1 ? 's' : '') + ': ' }), 'the target state already has an item with the same name but different content. Tick “Overwrite target’s” per item. ',
      h('button', { type: 'button', class: 'linkbtn', onclick: () => setAll('overwrite') }, 'Overwrite all'), ' · ', h('button', { type: 'button', class: 'linkbtn', onclick: () => setAll('skip') }, 'Keep target’s for all')) : null,
    h('div', { class: 'tablewrap', style: { maxHeight: '360px' } }, tbl),
    plan.notes.length ? h('ul', { class: 'note' }, plan.notes.map(t => h('li', { text: t }))) : null,
    summary,
    h('div', { class: 'btnrow right' }, h('button', { onclick: closeDlg }, 'Cancel'), applyBtn)
  ];
  refresh();
  applyBtn.textContent = imp ? 'Import' : applyBtn.textContent;
  pushDlg(() => ({ title: (imp ? 'Import ' : 'Transfer ') + rootNames, chips: [chip(imp ? 'File' : 'From', srcSt.name), chip(imp ? 'Into' : 'To', dstSt.name), chip('Items', items.length)], body }));
}

/* ---------------------------------------------------------------- findings */
function renderIssues(root) {
  const sec = (title, note, content) => h('div', { class: 'panel' }, h('h2', { text: title }), note ? h('p', { class: 'note', text: note }) : null, content);
  const list = (arr, f) => arr.length ? h('ul', null, arr.map(f)) : h('p', { class: 'note', text: 'None.' });
  const progs = ps => ps.map((i, k) => [k ? ', ' : '', progLink(i)]);
  const unusedVars = A.vars.filter(v => !v.referenced && v.name !== 'REGS' && v.scope === 'global');
  const entry = A.programs.filter(p => !p.calledBy.length && !p.menu);
  const unusedRegs = (() => { const rg = A.vars.find(v => v.name === 'REGS'); if (!rg) return []; const n = rg.value.rows * rg.value.cols; const used = new Set(A.registers.map(r => r.n)); const o = []; for (let i = 0; i < n; i++) if (!used.has(i)) o.push(i); return o; })();
  const byKind = k => A.varNodes.filter(v => v.kind === k);
  const useOf = name => [...new Set(A.useEdges.filter(e => e.name === name).map(e => e.prog))];
  const panels = [
    sec('Variables referenced by programs but not stored', 'Read by a program, but no such variable exists in this state and no program here writes it. Often it lives in another state/library, or has to be created before running. Click a name for details.',
      list(byKind('unresolved'), v => h('li', null, varLink(v.name), ' — read in ', progs(useOf(v.name))))),
    sec('Variables written by programs, but not stored right now', 'Typically scratch variables created at run time and cleared again (CLV / CLALL), or not yet created because the program has not been run.',
      list(byKind('temp'), v => h('li', null, varLink(v.name), ' — in ', progs(useOf(v.name))))),
    sec('DM42 virtual variables used', 'Handled by the DM42 firmware and not stored in the variable table (DM42 manual, “Virtual variables”), so they are not unresolved.',
      list(byKind('virtual'), v => h('li', null, varLink(v.name), ' — ' + A.virtual[v.name] + ' — used in ', progs(useOf(v.name))))),
    sec('Unresolved program references', 'XEQ/GTO/KEY/CLP… with a label that does not exist in this state (library program, XROM, or a DM42 built-in this analyzer does not know).',
      list(A.unresolvedProgs, u => h('li', null, h('a', { class: 'xref mono', href: '#', onclick: e => { e.preventDefault(); openExt(u.name); } }, u.name), ' ', h('span', { class: 'tag k-unresolved', text: u.ext }), ' from ',
        u.from.map((f, k) => [k ? ', ' : '', progLink(f.prog, f.line), ' line ' + f.line])))),
    sec('Stored variables never referenced by name', 'No program in this state mentions these by name (they may still be used by hand or indirectly).',
      list(unusedVars, v => h('li', null, varLink(v.name), ' — ' + v.kind + ', ' + B(v.fileBytes)))),
    sec('Programs that nothing calls', 'Entry points — or dead code. Programs reachable from the CUSTOM menu are not listed.',
      list(entry, p => h('li', null, progLink(p.index), ' — ' + B(p.size)))),
    sec('Numbered registers not referenced by any program', null,
      unusedRegs.length ? h('p', null, unusedRegs.map((i, k) => [k ? ' ' : '', varLink('R' + String(i).padStart(2, '0'))])) : h('p', { class: 'note', text: 'None.' })),
    sec('Dynamic (indirect) jumps and calls', 'GTO IND / XEQ IND targets are only known at run time, so they are not drawn in the dependency graph.',
      list(A.dynamic, d => h('li', null, progLink(d.prog, d.line), ' line ' + d.line + ': ', h('span', { class: 'mono', text: d.text }))))
  ];
  // balance the cards over two columns: each card goes to the currently shorter column
  const c1 = h('div', { class: 'col' }), c2 = h('div', { class: 'col' }); let w1 = 0, w2 = 0;
  for (const p of panels) { const w = 6 + p.querySelectorAll('li').length + p.textContent.length / 120; if (w1 <= w2) { c1.append(p); w1 += w; } else { c2.append(p); w2 += w; } }
  root.append(h('div', { class: 'twocol' }, c1, c2));
}


/* ------------------------------------------------------------- delete dialog */
function openDelete(st, rootProgs, rootVars) {
  let withDeps = true, plan = F42.planDelete(st.A, rootProgs, rootVars, true);
  const actions = {};
  const rootNames = [...rootProgs.map(i => st.A.programs[i].display), ...rootVars].join(', ');
  const tbody = h('tbody'), result = h('div'), applyBtn = h('button', { class: 'danger solid' }, 'Delete');
  const checked = new Map();
  function build() {
    plan = F42.planDelete(st.A, rootProgs, rootVars, withDeps);
    plan.items.forEach(it => { if (!checked.has(it.key)) checked.set(it.key, true); });
    tbody.replaceChildren(...plan.items.map(it => { const cb = h('input', { type: 'checkbox', 'aria-label': 'Delete ' + it.name, checked: checked.get(it.key), onchange: () => { checked.set(it.key, cb.checked); refresh(); } }); it.cb = cb; it.stat = h('td'); return h('tr', null, h('td', null, cb), h('td', null, it.kind === 'prog' ? 'Program' : 'Variable'),
      h('td', { class: 'mono' }, it.name, it.root ? h('span', { class: 'tag', text: 'selected' }) : null), h('td', { class: 'note', text: it.kind === 'prog' ? B(it.bytes) : it.info + ', ' + B(it.bytes) }), it.stat); }));
    refresh();
  }
  function refresh() {
    for (const it of plan.items) actions[it.key] = checked.get(it.key) ? 'copy' : 'skip';
    const rem = F42.planRemoval(st.A, plan.items, actions, true);
    for (const it of plan.items) {
      const del = it.kind === 'prog' ? rem.progs.has(it.srcIndex) : rem.vars.has(it.name);
      const why = rem.kept.get(it.key);
      it.cb.checked = !!checked.get(it.key);
      it.stat.replaceChildren(del ? h('span', { class: 'tag warn', text: 'will be deleted' }) : h('span', { class: 'tag', text: why ? 'kept — ' + why : 'kept' }));
    }
    const nd = rem.progs.size + rem.vars.size;
    result.replaceChildren(...[h('p', null, h('b', { text: nd + ' item' + (nd === 1 ? '' : 's') + ' will be deleted from “' + st.name + '”.' })),
      rem.dangling.length ? h('div', { class: 'warnbox' }, h('b', { text: '⚠ Leaves unresolved references: ' }), h('ul', null, rem.dangling.map(t => h('li', { text: t })))) : null].filter(Boolean));
    applyBtn.disabled = nd === 0;
  }
  applyBtn.addEventListener('click', () => {
    const snap = structuredClone(st.A.state), before = st.A;
    refresh();
    F42.applyDelete(st.A, plan.items.map(({ cb, stat, ...r }) => r), actions);
    reanalyze(st); closeDlg(); renderStateList();
    const undo = () => { st.A = before; st.A.state = snap; reanalyze(st); renderStateList(); render(); };
    if (curState === st) render();
    notify('Deleted from “' + st.name + '”.', undo);
  });
  const radio = (v, label) => h('label', { class: 'chk' }, h('input', { type: 'radio', name: 'dmode', checked: (v === 'deps') === withDeps, onchange: () => { withDeps = v === 'deps'; build(); } }), label);
  const body = [
    h('p', null, 'Delete ', h('span', { class: 'mono', text: rootNames }), ' from ', h('b', { text: st.name }), '.'),
    h('div', { class: 'xmode' }, radio('deps', 'Also delete what it needs, unless still needed elsewhere'), radio('only', 'Only the selected item')),
    h('div', { class: 'tablewrap', style: { maxHeight: '320px' } }, h('table', null, h('thead', null, h('tr', null, ['', 'Kind', 'Name', 'Size', 'Result'].map(t => h('th', { text: t, style: { cursor: 'default' } })))), tbody)),
    h('p', { class: 'note', text: 'Numbered registers (REGS) are never deleted. Dependencies still used by programs that remain are kept automatically; untick a row to keep it explicitly.' }),
    result, h('div', { class: 'btnrow right' }, h('button', { onclick: closeDlg }, 'Cancel'), applyBtn)];
  build();
  pushDlg(() => ({ title: 'Delete ' + rootNames, chips: [chip('State', st.name)], body }));
}

/* ------------------------------------------------- program files: export / import */
/** Dialog to save programs as .raw (HP-42S raw bytecode, as Free42 / DM42 import it) or .txt (disassembly).
 *  all: list every program of the state; otherwise the given programs plus everything they call. */
function openExport(st, rootProgs, all) {
  const A2 = st.A;
  const L = A2.programs[A2.programs.length - 1]; const endIdx = L && !L.instrs.length ? L.index : -1;
  const idxs = all ? A2.programs.map(p => p.index).filter(i => i !== endIdx) : [...F42.closure(A2, rootProgs, [], 'down').progs].sort((a, b) => a - b);
  if (!idxs.length) { notify('This state has no programs to export.'); return; }
  const on = new Set(idxs); let fmt = 'raw', edited = false;
  const summary = h('div', { class: 'note' }), btn = h('button', { class: 'primary' }), note = h('p', { class: 'note' });
  const nameIn = h('input', { type: 'text', 'aria-label': 'File name', style: { width: '16em' }, oninput: () => { edited = true; } });
  const extLbl = h('span', { class: 'mono' });
  const cbs = new Map();
  const rows = idxs.map(i => {
    const p = A2.programs[i];
    const cb = h('input', { type: 'checkbox', 'aria-label': 'Export ' + p.display }); cb.checked = true; cbs.set(i, cb);
    cb.addEventListener('change', () => { cb.checked ? on.add(i) : on.delete(i); refresh(); });
    return h('tr', null, h('td', { class: 'mono' }, p.display, rootProgs.includes(i) ? h('span', { class: 'tag', text: 'selected' }) : null), h('td', { class: 'num note', text: B(p.size) }), h('td', { class: 'num note', text: p.lines }), h('td', null, h('label', { class: 'chk' }, cb, 'Export')));
  });
  const tbl = h('table', null, h('thead', null, h('tr', null, ['Program', 'Size', 'Lines', 'Include'].map(x => h('th', { text: x, style: { cursor: 'default' } })))), h('tbody', null, rows));
  const setAll = v => { idxs.forEach(i => { cbs.get(i).checked = v; v ? on.add(i) : on.delete(i); }); refresh(); };
  const radio = (val, label, hint) => h('label', { class: 'radio block' }, h('input', { type: 'radio', name: 'expfmt', value: val, checked: val === fmt, onchange: () => { fmt = val; refresh(); } }), h('span', null, h('b', { text: label }), h('span', { class: 'note', text: ' ' + hint })));
  function sel() { return idxs.filter(i => on.has(i)); }
  function refresh() {
    const s = sel();
    if (!edited) nameIn.value = s.length === 1 ? safeName(A2.programs[s[0]].display) : safeName(st.name) + '-programs';
    extLbl.textContent = fmt === 'raw' ? '.raw' : '.txt';
    const bytes = s.reduce((a, i) => a + A2.programs[i].size, 0);
    summary.textContent = s.length + ' program' + (s.length === 1 ? '' : 's') + ', ' + B(bytes) + (fmt === 'raw' ? ' of program code' : ' of program code (as a text listing)') + ' will be written to one file.';
    btn.disabled = !s.length; btn.textContent = 'Export ' + (fmt === 'raw' ? '.raw' : '.txt');
    const names = new Set(); let nreg = new Set();
    for (const e of A2.useEdges) if (on.has(e.prog)) { if (e.reg === undefined) names.add(e.name); else nreg.add(e.reg); }
    const stored = F42.storedNames(A2, names);
    note.textContent = (stored.length ? 'The selected programs use ' + stored.length + ' stored variable' + (stored.length === 1 ? '' : 's') + ' (' + stored.slice(0, 12).join(', ') + (stored.length > 12 ? ', …' : '') + ') and ' : 'They use ') + nreg.size + ' numbered register' + (nreg.size === 1 ? '' : 's') + '; program files contain code only, so these are not included.';
  }
  btn.addEventListener('click', () => {
    const s = sel(); if (!s.length) return;
    const fn = safeName(nameIn.value) + (fmt === 'raw' ? '.raw' : '.txt');
    if (fmt === 'raw') saveFile(F42.exportRaw(A2.state, s), fn, 'application/octet-stream');
    else saveFile(F42.exportText(A2, s), fn, 'text/plain;charset=utf-8');
    closeDlg(); notify('Exported ' + s.length + ' program' + (s.length === 1 ? '' : 's') + ' as “' + fn + '”.');
  });
  const body = [
    h('p', { class: 'note', text: all ? 'Choose the programs to save.' : 'The selected program and every program it calls (directly or indirectly). Untick what you do not want in the file.' }),
    radio('raw', 'Raw (.raw)', '— HP-42S raw program format, the format Free42 and the DM42 use for importing and exporting programs.'),
    radio('txt', 'Text (.txt)', '— numbered listing in the notation used by the disassembly; for reading, printing and version control.'),
    h('div', { class: 'tablewrap', style: { maxHeight: '320px' } }, tbl),
    h('div', { class: 'btnrow' }, h('button', { type: 'button', class: 'linkbtn', onclick: () => setAll(true) }, 'Select all'), ' · ', h('button', { type: 'button', class: 'linkbtn', onclick: () => setAll(false) }, 'Select none')),
    h('div', { class: 'toolbar' }, h('span', { text: 'File name: ' }), nameIn, extLbl),
    summary, note,
    h('div', { class: 'btnrow right' }, h('button', { onclick: closeDlg }, 'Cancel'), btn)
  ];
  refresh();
  pushDlg(() => ({ title: 'Export programs', chips: [chip('State', st.name), chip('Programs', idxs.length)], body }));
}

/** Import a .raw program file into the current state, through the transfer dialog (conflicts, undo, ...). */
/** Program files are either raw bytecode (always contains NUL / control bytes, e.g. the END) or a text listing, whatever the extension. */
function looksLikeText(buf) {
  const u = new Uint8Array(buf);
  for (const b of u) if (b < 9 || (b > 13 && b < 32)) return false;
  return true;
}
function importRaw(buf, name) {
  const dst = curState;
  if (!dst) { showLoadError(name, 'Open or create a state first, then import the program file into it.'); return; }
  let tmp;
  try {
    const tpl = toBuf(F42.blankState(59));
    const S = looksLikeText(buf) ? F42.textToState(tpl, new TextDecoder('utf-8').decode(buf)) : F42.rawToState(tpl, buf);
    tmp = { id: -1, name, A: F42.analyzeS(S, name) };
    showLoadError(name, '');
    openTransfer(tmp, dst, Array.from({ length: S.importCount }, (_, i) => i), [], 'import');
  } catch (e) {
    if (e.errors) openTextErrors(name, e.errors); else showLoadError(name, e.message);
  }
}
function openTextErrors(name, errs) {
  const shown = errs.slice(0, 100);
  pushDlg(() => ({ title: 'Cannot import ' + name, chips: [chip('Problems', errs.length)], body: [
    h('p', { text: 'Nothing was imported, because these lines could not be translated into program bytes. Fix them in the text file and import it again.' }),
    h('div', { class: 'tablewrap', style: { maxHeight: '420px' } }, h('table', null,
      h('thead', null, h('tr', null, ['Line', 'Text', 'Problem'].map(x => h('th', { text: x, style: { cursor: 'default' } })))),
      h('tbody', null, shown.map(e => h('tr', null, h('td', { class: 'num', text: e.line }), h('td', { class: 'mono', text: e.src }), h('td', { text: e.msg })))))),
    errs.length > shown.length ? h('p', { class: 'note', text: '… and ' + (errs.length - shown.length) + ' more.' }) : null,
    h('p', { class: 'note', text: 'Expected notation: one instruction per line as in the disassembly (e.g. LBL "FOO", 1.5ᴇ3, STO 05, XEQ IND ST X, KEY 1 GTO "A"); line numbers, { … Byte Prgm } headers and comments (after ;  //  or @) are ignored.' }),
    h('div', { class: 'btnrow right' }, h('button', { class: 'primary', onclick: closeDlg }, 'Close'))] }));
}
function pickRawFile() {
  const inp = h('input', { type: 'file', accept: '.raw,.txt,.hp42s,.hp42,.prgm', style: { display: 'none' } });
  inp.addEventListener('change', () => { const f = inp.files[0]; inp.remove(); if (!f) return; const rd = new FileReader(); rd.onload = () => importRaw(rd.result, f.name); rd.readAsArrayBuffer(f); });
  document.body.append(inp); inp.click();
}
