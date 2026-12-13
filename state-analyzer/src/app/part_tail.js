/* ----------------------------------------------------------------- export */
function exportJSON() {
  if (!A) return;
  const o = {
    file: A.file, size: A.size, version: A.state.version, sections: A.mem.sections,
    programs: A.programs.map(p => ({ name: p.display, bytes: p.size, lines: p.lines, calls: p.calls.map(pname), calledBy: p.calledBy.map(pname) })),
    variables: A.vars.map(v => ({ name: v.name, type: v.kind, fileBytes: v.fileBytes, payloadBytes: v.payload, usedBy: v.usedBy.map(pname) })),
    callEdges: A.callEdges.map(e => ({ from: pname(e.src), to: typeof e.dst === 'number' ? pname(e.dst) : e.extName, kind: e.kind, count: e.count })),
    useEdges: A.useEdges.map(e => ({ program: pname(e.prog), variable: e.name, mode: e.mode, count: e.count })),
    variableDeps: A.varDeps.map(d => ({ from: d.src, to: d.dst, via: d.progs.map(pname) }))
  };
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(o, null, 2)], { type: 'application/json' })), download: (A.file || 'state').replace(/\W+/g, '_') + '-analysis.json' });
  document.body.append(a); a.click(); a.remove();
}

/* ------------------------------------------------------------------- init */
let _rz = null;
window.addEventListener('resize', () => { clearTimeout(_rz); _rz = setTimeout(() => { if (curTab === 'deps' && graphs.dep) { graphs.dep.reshape(); graphs.dep.fit(); } }, 250); });
function init() {
  const drop = $('#drop'), inp = $('#file');
  inp.addEventListener('change', () => { loadFiles(inp.files); inp.value = ''; });
  ['dragenter', 'dragover'].forEach(t => window.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => window.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  window.addEventListener('drop', e => { if (e.dataTransfer.files.length) loadFiles(e.dataTransfer.files); });
  $('#newstate').addEventListener('click', addEmptyState);
  // theme: follows the browser setting until the user picks one with the toggle (choice is remembered when storage is available)
  const root = document.documentElement, mq = matchMedia('(prefers-color-scheme: dark)');
  const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/></svg>';
  const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  let saved = null; try { saved = localStorage.getItem('f42-theme'); } catch (e) { }
  if (saved === 'dark' || saved === 'light') root.dataset.theme = saved;
  const isDark = () => root.dataset.theme ? root.dataset.theme === 'dark' : mq.matches;
  const paintTheme = () => { const b = $('#theme'); b.innerHTML = isDark() ? SUN : MOON; b.title = isDark() ? 'Switch to light mode' : 'Switch to dark mode'; b.setAttribute('aria-pressed', String(isDark())); };
  $('#theme').addEventListener('click', () => { const n = isDark() ? 'light' : 'dark'; root.dataset.theme = n; try { localStorage.setItem('f42-theme', n); } catch (e) { } paintTheme(); });
  mq.addEventListener('change', paintTheme); paintTheme();
  $('#download').addEventListener('click', () => downloadState());
  $('#export').addEventListener('click', exportJSON);
  selectState(null);
}
document.addEventListener('DOMContentLoaded', init);
})();
