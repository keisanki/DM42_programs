/* ------------------------------------------------------------- force graph */
const graphs = {};
const posCache = { call: new Map(), var: new Map() };
class ForceGraph {
  constructor(host, spec) {
    this.host = host; this.nodes = spec.nodes; this.edges = spec.edges; this.onSelect = spec.onSelect || (() => {});
    this.k = spec.k || 70; this.cache = spec.cache; this.tx = { x: 0, y: 0, k: 1 }; this.alpha = 1; this.selected = null;
    this.svg = h('svg:svg', { role: 'img', 'aria-label': spec.label || 'graph' });
    this.defs = h('svg:defs');
    this.vp = h('svg:g'); this.gE = h('svg:g'); this.gN = h('svg:g');
    this.vp.append(this.gE, this.gN); this.svg.append(this.defs, this.vp); host.append(this.svg);
    this.byId = new Map(this.nodes.map(n => [n.id, n]));
    this.edges = this.edges.filter(e => this.byId.has(e.src) && this.byId.has(e.dst));
    this.nbr = new Map(this.nodes.map(n => [n.id, new Set()]));
    for (const e of this.edges) { this.nbr.get(e.src).add(e.dst); this.nbr.get(e.dst).add(e.src); }
    this.initPos(); this.build(); this.bind();
    for (let i = 0; i < 320; i++) this.step(Math.max(0.05, 1 - i / 280));
    this.alpha = 0.05; this.draw(); this.fit();
  }
  initPos() {
    const n = this.nodes.length; const R = 60 + 22 * Math.sqrt(n);
    this.nodes.forEach((nd, i) => {
      const c = this.cache.get(nd.id);
      if (c) { nd.x = c.x; nd.y = c.y; nd.fixed = c.fixed; } else { const a = i * 2.399963, r = R * Math.sqrt((i + 0.5) / n); nd.x = Math.cos(a) * r; nd.y = Math.sin(a) * r; }
      nd.vx = nd.vy = 0;
    });
  }
  build() {
    const kinds = [...new Set(this.edges.map(e => e.color))];
    kinds.forEach(c => { for (const [suffix, pos] of [['e', 'end'], ['s', 'start']]) {
      const m = h('svg:marker', { id: 'ar' + suffix + this.uid(c), viewBox: '0 0 10 10', refX: pos === 'end' ? 9 : 1, refY: 5, markerWidth: 7, markerHeight: 7, orient: pos === 'end' ? 'auto' : 'auto-start-reverse' },
        h('svg:path', { d: 'M0,0 L10,5 L0,10 z', fill: c }));
      this.defs.append(m); } });
    // group parallel edges for curvature
    const groups = new Map();
    for (const e of this.edges) { const k = e.src < e.dst ? e.src + '\u0001' + e.dst : e.dst + '\u0001' + e.src; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
    for (const g of groups.values()) g.forEach((e, i) => { e.curve = (i - (g.length - 1) / 2) * 0.28 * (e.src < e.dst ? 1 : -1); e.self = e.src === e.dst; });
    for (const e of this.edges) {
      e.el = h('svg:path', { class: 'gedge', stroke: e.color, 'stroke-width': e.width || 1.4, 'stroke-dasharray': e.dash || null,
        'marker-end': e.arrow === false ? null : `url(#are${this.uid(e.color)})`, 'marker-start': e.both ? `url(#ars${this.uid(e.color)})` : null, opacity: 0.85 },
        h('svg:title', { text: e.title || '' }));
      this.gE.append(e.el);
    }
    for (const n of this.nodes) {
      const g = h('svg:g', { class: 'gnode' });
      const shape = n.shape === 'rect'
        ? h('svg:rect', { x: -n.r, y: -n.r * 0.72, width: n.r * 2, height: n.r * 1.44, rx: 4, fill: n.color, stroke: 'var(--panel)', 'stroke-width': 1.5 })
        : h('svg:circle', { r: n.r, fill: n.dashed ? 'var(--panel)' : n.color, stroke: n.color, 'stroke-width': n.dashed ? 2 : 1.5, 'stroke-dasharray': n.dashed ? '3 2' : null });
      const t = h('svg:text', { x: n.r + 4, y: 4, text: n.label });
      n.t = t; g.append(shape, t, h('svg:title', { text: n.title || n.label })); n.el = g; this.gN.append(g);
      g.addEventListener('pointerdown', ev => this.dragStart(ev, n));
    }
  }
  uid(c) { return c.replace(/[^a-z0-9]/gi, ''); }
  step(a) {
    const N = this.nodes, n = N.length, k = this.k, k2 = k * k * 0.9;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const P = N[i], Q = N[j]; let dx = P.x - Q.x, dy = P.y - Q.y; let d2 = dx * dx + dy * dy;
      if (d2 < 0.01) { dx = Math.random() - .5; dy = Math.random() - .5; d2 = 0.5; }
      const d = Math.sqrt(d2); if (d > 700) continue;
      const f = (k2 / d2) * a; dx /= d; dy /= d;           // 1/d repulsion
      const fx = dx * f * d / 1, fy = dy * f * d / 1;
      const m = Math.min(1, 40 / (f * d + 1e-9)); // soft clamp of very close pairs
      P.vx += fx * m; P.vy += fy * m; Q.vx -= fx * m; Q.vy -= fy * m;
    }
    for (const e of this.edges) {
      if (e.self) continue;
      const s = this.byId.get(e.src), t = this.byId.get(e.dst);
      let dx = t.x - s.x, dy = t.y - s.y; const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const L = (e.len || 90) + s.r + t.r; const f = (d - L) * 0.07 * a; dx /= d; dy /= d;
      s.vx += dx * f; s.vy += dy * f; t.vx -= dx * f; t.vy -= dy * f;
    }
    for (const nd of N) {
      if (nd.fixed) { nd.vx = nd.vy = 0; continue; }
      nd.vx -= nd.x * 0.06 * a; nd.vy -= nd.y * 0.06 * a;   // gravity keeps components together
      nd.vx *= 0.6; nd.vy *= 0.6;
      const sp = Math.hypot(nd.vx, nd.vy); const c = sp > 30 ? 30 / sp : 1;
      nd.x += nd.vx * c; nd.y += nd.vy * c;
    }
  }
  loop() {
    if (this._raf) return;
    const tick = () => {
      this._raf = null;
      if (this.alpha > 0.004 && this.svg.isConnected) { this.step(this.alpha); this.alpha *= 0.985; this.draw(); this._raf = requestAnimationFrame(tick); }
    };
    this._raf = requestAnimationFrame(tick);
  }
  reheat(a) { this.alpha = Math.max(this.alpha, a); this.loop(); }
  draw() {
    for (const n of this.nodes) { n.el.setAttribute('transform', `translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`); this.cache.set(n.id, { x: n.x, y: n.y, fixed: n.fixed }); }
    for (const e of this.edges) {
      const s = this.byId.get(e.src), t = this.byId.get(e.dst);
      if (e.self) { e.el.setAttribute('d', `M${s.x},${s.y - s.r} c ${-30},${-46} ${30},${-46} 0,0`); continue; }
      let dx = t.x - s.x, dy = t.y - s.y; const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const mx = (s.x + t.x) / 2 - dy * (e.curve || 0), my = (s.y + t.y) / 2 + dx * (e.curve || 0);
      const ux = (mx - s.x), uy = (my - s.y), ul = Math.sqrt(ux * ux + uy * uy) || 1;
      const vx = (t.x - mx), vy = (t.y - my), vl = Math.sqrt(vx * vx + vy * vy) || 1;
      const x1 = s.x + ux / ul * (s.r + 1), y1 = s.y + uy / ul * (s.r + 1);
      const x2 = t.x - vx / vl * (t.r + 2), y2 = t.y - vy / vl * (t.r + 2);
      e.el.setAttribute('d', `M${x1.toFixed(1)},${y1.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`);
    }
  }
  fit() {
    const w = this.svg.clientWidth || 900, hh = this.svg.clientHeight || 640;
    if (!this.nodes.length) return;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const n of this.nodes) { x0 = Math.min(x0, n.x - n.r); x1 = Math.max(x1, n.x + n.r + 80); y0 = Math.min(y0, n.y - n.r); y1 = Math.max(y1, n.y + n.r); }
    const k = Math.min(2, 0.92 * Math.min(w / (x1 - x0 || 1), hh / (y1 - y0 || 1)));
    this.tx = { k, x: w / 2 - k * (x0 + x1) / 2, y: hh / 2 - k * (y0 + y1) / 2 }; this.applyTx();
  }
  applyTx() {
    this.vp.setAttribute('transform', `translate(${this.tx.x},${this.tx.y}) scale(${this.tx.k})`);
    const fs = 11.5 / Math.min(1.4, Math.max(0.5, this.tx.k));
    for (const n of this.nodes) { n.t.style.fontSize = fs + 'px'; n.t.style.strokeWidth = (3 / Math.max(0.5, this.tx.k)) + 'px'; }
  }
  pt(ev) { const r = this.svg.getBoundingClientRect(); return { x: (ev.clientX - r.left - this.tx.x) / this.tx.k, y: (ev.clientY - r.top - this.tx.y) / this.tx.k }; }
  bind() {
    this.svg.addEventListener('wheel', ev => {
      ev.preventDefault(); const r = this.svg.getBoundingClientRect(); const mx = ev.clientX - r.left, my = ev.clientY - r.top;
      const f = Math.exp(-ev.deltaY * 0.0012); const k = Math.max(0.1, Math.min(6, this.tx.k * f));
      this.tx.x = mx - (mx - this.tx.x) * k / this.tx.k; this.tx.y = my - (my - this.tx.y) * k / this.tx.k; this.tx.k = k; this.applyTx();
    }, { passive: false });
    this.svg.addEventListener('pointerdown', ev => {
      if (ev.target.closest('.gnode')) return;
      this.svg.classList.add('panning'); this.svg.setPointerCapture(ev.pointerId);
      const sx = ev.clientX, sy = ev.clientY, ox = this.tx.x, oy = this.tx.y; let moved = false;
      const mv = e2 => { moved = true; this.tx.x = ox + e2.clientX - sx; this.tx.y = oy + e2.clientY - sy; this.applyTx(); };
      const up = () => { this.svg.classList.remove('panning'); this.svg.removeEventListener('pointermove', mv); this.svg.removeEventListener('pointerup', up); if (!moved) this.select(null); };
      this.svg.addEventListener('pointermove', mv); this.svg.addEventListener('pointerup', up);
    });
  }
  dragStart(ev, n) {
    ev.stopPropagation(); this.svg.setPointerCapture(ev.pointerId);
    const sx = ev.clientX, sy = ev.clientY; let moved = false;
    const mv = e2 => { if (!moved && Math.hypot(e2.clientX - sx, e2.clientY - sy) < 4) return; moved = true; const p = this.pt(e2); n.x = p.x; n.y = p.y; n.fixed = true; this.reheat(0.08); this.draw(); };
    const up = () => { this.svg.removeEventListener('pointermove', mv); this.svg.removeEventListener('pointerup', up); if (!moved) this.select(n.id); };
    this.svg.addEventListener('pointermove', mv); this.svg.addEventListener('pointerup', up);
    n.el.addEventListener('dblclick', () => { n.fixed = false; this.reheat(0.3); }, { once: true });
  }
  select(id) {
    this.selected = id;
    for (const n of this.nodes) { const on = id == null || n.id === id || this.nbr.get(id).has(n.id); n.el.classList.toggle('dim', !on); }
    for (const e of this.edges) e.el.classList.toggle('dim', id != null && e.src !== id && e.dst !== id);
    this.onSelect(id == null ? null : this.byId.get(id));
  }
  search(q) {
    q = q.trim().toLowerCase();
    for (const n of this.nodes) n.el.classList.toggle('hit', !!q && n.label.toLowerCase().includes(q));
  }
  destroy() { if (this._raf) cancelAnimationFrame(this._raf); this.svg.remove(); }
}
const nodeR = (b, base) => base + Math.sqrt(Math.max(0, b)) * 0.28;
const KIND_COLOR = { stored: 'var(--k-stored)', virtual: 'var(--k-virtual)', local: 'var(--k-local)', temp: 'var(--k-temp)', unresolved: 'var(--k-unresolved)', register: 'var(--k-register)', param: 'var(--k-param)' };
const KIND_LABEL = {
  stored: 'stored variable', virtual: 'DM42 virtual variable', local: 'program-local (LSTO)', temp: 'created at run time (not stored now)',
  unresolved: 'read but never stored/written', register: 'numbered register', param: 'MVAR parameter'
};
function legendItem(color, text, dashed) { return h('span', { style: { display: 'inline-flex', gap: '5px', alignItems: 'center' } }, h('span', { class: 'sw2', style: { borderColor: color, borderTopStyle: dashed ? 'dashed' : 'solid' } }), text); }
function dot(color, text) { return h('span', { style: { display: 'inline-flex', gap: '5px', alignItems: 'center' } }, h('span', { style: { width: '11px', height: '11px', borderRadius: '50%', background: color, display: 'inline-block' } }), text); }

