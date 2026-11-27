const S = { cfg: null, res: null, sel: null, open: new Set(), dirty: false, search: '', onlyMissing: false, tab: 'dash' };
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = (p) => p + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 5);

function api(path, opt) {
  return fetch(path, opt).then((r) => r.json()).catch((e) => ({ ok: false, error: String(e) }));
}

function ensureIds(nodes) {
  (nodes || []).forEach((n) => {
    if (!n.id) n.id = uid('n_');
    n.rules = n.rules || [];
    n.children = n.children || [];
    n.rules.forEach((r) => { if (!r.id) r.id = uid('r_'); });
    ensureIds(n.children);
  });
}

function walk(nodes, fn, parent, path) {
  (nodes || []).forEach((n) => {
    const p = path ? path + '/' + n.name : n.name;
    fn(n, parent, p);
    walk(n.children, fn, n, p);
  });
}

function findNode(id) {
  let hit = null;
  walk(S.cfg.nodes, (n, parent, p) => { if (n.id === id) hit = { node: n, parent, path: p }; });
  return hit;
}

function findResult(id) {
  let hit = null;
  const rec = (nodes) => (nodes || []).forEach((n) => { if (n.id === id) hit = n; rec(n.children); });
  if (S.res) rec(S.res.tree);
  return hit;
}

const TAG = { pass: '完成', partial: '部分缺失', fail: '未完成', nodir: '目录不存在', empty: '未设规则' };
const tagHtml = (s) => `<span class="tag ${s}">${TAG[s] || s}</span>`;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.hidden = true; }, 2200);
}

function markDirty() {
  $('#subInfo').textContent = '有未保存的修改，点「保存配置」写入磁盘（检查结果已实时更新）';
}

/* ---------- 左栏切换 ---------- */
function setTab(name) {
  S.tab = name === 'edit' ? 'edit' : 'dash';
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
  $('#paneDash').hidden = S.tab !== 'dash';
  $('#paneEdit').hidden = S.tab !== 'edit';
  if (S.tab === 'edit') renderEditor();
}

function selectNode(id) {
  S.sel = id;
  try { history.replaceState(null, '', '#' + encodeURIComponent(id)); } catch (e) { }
  setTab('edit');
  renderTree();
  renderEditor();
  const row = document.querySelector('.row.sel');
  if (row) row.scrollIntoView({ block: 'nearest' });
}

function clearSel() {
  S.sel = null;
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { }
  renderTree();
  renderEditor();
}

/* ---------- 启动 ---------- */
async function boot() {
  const d = await api('/api/config');
  if (!d.ok) { toast('读取配置失败'); return; }
  S.cfg = d.config;
  ensureIds(S.cfg.nodes);
  $('#rootInput').value = S.cfg.root || '';
  collectOpen(S.cfg.nodes, true);
  renderEditor();
  renderStats();
  if (d.exists) $('#subInfo').textContent = '配置已加载：' + (S.cfg.root || '(未设置根目录)');
  else $('#subInfo').textContent = '首次运行，已生成示例配置，请改成你的目录后保存';
  if (!S.cfg.root) {
    $('#subInfo').textContent = '请先选择或填写待检查根目录';
    renderTree();
    pickFromHash();
    return;
  }
  await check();
  pickFromHash();
}

function pickFromHash() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h && findNode(h)) {
    S.sel = h;
    const f = findNode(h);
    if (f && f.parent) S.open.add(f.parent.id);
    setTab('edit');
    renderTree();
    renderEditor();
    const row = document.querySelector('.row.sel');
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
}

function collectOpen(nodes, open) {
  (nodes || []).forEach((n) => { if (open) S.open.add(n.id); else S.open.delete(n.id); collectOpen(n.children, open); });
}

/* ---------- 检查 ---------- */
async function check() {
  S.cfg.root = $('#rootInput').value.trim();
  const btn = $('#btnCheck');
  btn.disabled = true;
  btn.textContent = '检查中…';
  const r = await api('/api/check', { method: 'POST', body: JSON.stringify({ config: S.cfg }) });
  btn.disabled = false;
  btn.textContent = '重新检查';
  if (!r.ok) {
    S.res = null;
    $('#tree').innerHTML = `<div class="empty">${esc(r.error || '检查失败')}</div>`;
    renderStats();
    $('#subInfo').textContent = r.error || '检查失败';
    return;
  }
  S.res = r;
  const s = r.summary;
  $('#subInfo').textContent = `${r.fileCount} 个文件 ｜ 命中 ${s.matched}/${s.rules} ｜ 缺失 ${s.missing} ｜ 用时 ${r.elapsedMs}ms`
    + (r.truncated ? ' ｜ 文件过多已截断' : '') + (S.dirty ? ' ｜ 有未保存修改' : '');
  renderStats();
  renderTree();
  renderEditor();
}

/* ---------- 统计 ---------- */
function statusCount() {
  const c = { pass: 0, partial: 0, fail: 0, nodir: 0, empty: 0 };
  const rec = (ns) => (ns || []).forEach((n) => { c[n.status] = (c[n.status] || 0) + 1; rec(n.children); });
  if (S.res) rec(S.res.tree);
  return c;
}

function renderStats() {
  const s = S.res ? S.res.summary : null;
  const pct = S.res ? S.res.passRate * 100 : 0;
  const cls = pct >= 99.95 ? 'pass' : pct >= 60 ? 'warn' : 'fail';
  const c = statusCount();
  const cards = [
    { k: '已命中 / 应命中', v: s ? `${s.matched}<small>/ ${s.rules}</small>` : '—', cls: 'acc' },
    { k: '缺失规则', v: s ? s.missing : '—', cls: s && s.missing ? 'fail' : 'pass' },
    { k: '实际目录 / 节点', v: s ? `${s.resolvedDirs}<small>/ ${s.nodes}</small>` : '—', cls: '' },
    { k: '扫描文件', v: S.res ? S.res.fileCount : '—', cls: '' },
    { k: '未归类文件', v: s ? s.extra : '—', cls: s && s.extra ? 'warn' : '' },
    { k: '扫描用时', v: S.res ? `${S.res.elapsedMs}<small>ms</small>` : '—', cls: '' },
  ];
  $('#hero').innerHTML = `
    <div class="heroTop">
      <span class="heroLabel">整体完成度</span>
      <span class="heroVal ${cls}">${S.res ? pct.toFixed(1) + '<small>%</small>' : '—'}</span>
    </div>
    <div class="bar big"><i style="width:${Math.min(100, pct)}%"></i></div>
    <div class="heroMeta">
      <span><b class="c-pass">${c.pass}</b> 完成</span>
      <span><b class="c-warn">${c.partial}</b> 部分缺失</span>
      <span><b class="c-fail">${c.fail}</b> 未完成</span>
      ${c.nodir ? `<span><b>${c.nodir}</b> 无目录</span>` : ''}
    </div>`;
  $('#stats').innerHTML = cards.map((x) => `
    <div class="card-stat ${x.cls}">
      <div class="k">${x.k}</div>
      <div class="v">${x.v}</div>
    </div>`).join('');
  renderTodo();
}

function renderTodo() {
  const el = $('#todoList');
  const cnt = $('#todoCount');
  if (!S.res) { el.innerHTML = '<div class="dashEmpty">尚未检查</div>'; cnt.textContent = ''; return; }
  const bad = [];
  const rec = (ns) => (ns || []).forEach((n) => {
    if (n.status === 'fail' || n.status === 'partial' || n.status === 'nodir') bad.push(n);
    rec(n.children);
  });
  rec(S.res.tree);
  if (!bad.length) {
    el.innerHTML = '<div class="doneAll"><span>✓</span><span>全部目录均已收集齐全</span></div>';
    cnt.textContent = '';
    return;
  }
  cnt.textContent = `${bad.length} 个`;
  const order = { nodir: 0, fail: 1, partial: 2 };
  bad.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || (b.missingCount || 0) - (a.missingCount || 0));
  const shown = bad.slice(0, 14);
  el.innerHTML = shown.map((n) => {
    const miss = [...new Set((n.instances || []).flatMap((i) => (i.missing || []).map((m) => m.label)))];
    const txt = n.status === 'nodir' ? '目录不存在'
      : miss.length ? '缺 ' + miss.slice(0, 3).join('、') + (miss.length > 3 ? ` 等${miss.length}项` : '')
        : `${n.matchedCount}/${n.reqCount} 条规则命中`;
    return `<div class="todoItem" data-go="${n.id}">
      <span class="dot ${n.status}"></span>
      <span class="tl">
        <span class="tn">${esc(n.label)}</span>
        <span class="tp">${esc(n.path)}</span>
        <span class="tm">${esc(txt)}</span>
      </span>
      <span class="tc">${n.missingCount ? n.missingCount : ''}</span>
    </div>`;
  }).join('') + (bad.length > shown.length ? `<div class="dashEmpty" style="padding:8px">另有 ${bad.length - shown.length} 个未完成的目录</div>` : '');
}

/* ---------- 树 ---------- */
function filtered(nodes) {
  const q = S.search.trim().toLowerCase();
  const out = [];
  (nodes || []).forEach((n) => {
    const kids = filtered(n.children);
    let hit = !q;
    if (q) {
      hit = (n.label + ' ' + n.path).toLowerCase().includes(q);
      if (!hit) {
        hit = (n.instances || []).some((i) =>
          i.matched.concat(i.missing, i.optional).some((m) =>
            (m.label + ' ' + (m.files || []).join(' ')).toLowerCase().includes(q)) ||
          i.extra.some((f) => f.toLowerCase().includes(q)));
      }
    }
    let show = hit || kids.length > 0;
    if (show && S.onlyMissing && n.status === 'pass' && kids.length === 0) show = false;
    if (show) { n._kids = kids; out.push(n); }
  });
  return out;
}

function instHtml(n) {
  if (!n.instances || !n.instances.length) {
    return n.status === 'nodir' ? `<div class="inst"><div class="instHead"><span class="tag nodir">目录不存在</span><code>${esc(n.path)}</code></div></div>` : '';
  }
  const shown = n.instances.slice(0, 40);
  return shown.map((i) => {
    const rows = [];
    i.matched.forEach((m) => rows.push(`<div class="li ok"><span class="ic">✓</span><span><b>${esc(m.label)}</b>
      <span class="files">${esc((m.files || []).join('、'))}</span>${m.total > m.files.length ? `<span class="pill">共${m.total}</span>` : ''}</span></div>`));
    i.missing.forEach((m) => rows.push(`<div class="li no"><span class="ic">✕</span><span>缺少 <b>${esc(m.label)}</b>
      ${m.need > 1 || m.have > 0 ? `<span class="pill">需${m.need} 有${m.have}</span>` : ''}${m.error ? `<span class="pill">${esc(m.error)}</span>` : ''}</span></div>`));
    i.optional.forEach((m) => rows.push(`<div class="li opt"><span class="ic">○</span><span>可选未提供 ${esc(m.label)}</span></div>`));
    if (i.extra.length) rows.push(`<div class="li ex"><span class="ic">!</span><span>未归类 ${i.extra.length} 个
      <span class="files">${esc(i.extra.slice(0, 8).join('、'))}${i.extra.length > 8 ? ' …' : ''}</span></span></div>`);
    return `<div class="inst">
      <div class="instHead"><span class="dot ${i.status}"></span><code>${esc(i.dir || '.')}</code>
        <span class="muted">${i.fileCount} 文件</span><span style="flex:1"></span>${tagHtml(i.status)}</div>
      <div class="instBody">${rows.join('') || '<div class="li opt"><span class="ic">·</span><span>空目录</span></div>'}</div>
    </div>`;
  }).join('') + (n.instances.length > 40 ? `<div class="inst"><div class="instBody"><div class="li opt"><span class="ic">…</span><span>另有 ${n.instances.length - 40} 个匹配目录未显示</span></div></div></div>` : '');
}

function nodeHtml(n, depth) {
  const kids = n._kids || [];
  const open = S.open.has(n.id) || depth === 0;
  const caret = kids.length
    ? `<button class="caret" data-act="toggle" data-id="${n.id}">${open ? '▾' : '▸'}</button>`
    : `<button class="caret leaf">▸</button>`;
  return `<div class="node">
    <div class="row ${S.sel === n.id ? 'sel' : ''}" data-act="select" data-id="${n.id}">
      ${caret}
      <span class="dot ${n.status}"></span>
      <span class="nname">${esc(n.label)}</span>
      <span class="npath">${esc(n.path)}${n.recursive ? ' ·递归' : ''}</span>
      <span class="prog">${n.matchedCount}/${n.reqCount}</span>
      ${tagHtml(n.status)}
    </div>
    ${open ? instHtml(n) + kids.map((k) => nodeHtml(k, depth + 1)).join('') : ''}
  </div>`;
}

function renderTree() {
  const el = $('#tree');
  if (!S.res) return;
  const list = filtered(S.res.tree);
  if (!list.length) {
    el.innerHTML = `<div class="empty">${S.onlyMissing ? '全部完成，没有未完成项。' : '没有匹配的节点。检查筛选条件，或添加目录节点。'}</div>`;
    return;
  }
  el.innerHTML = list.map((n) => nodeHtml(n, 0)).join('');
  $('#scanInfo').textContent = `共 ${S.res.summary.nodes} 个节点 / ${S.res.summary.resolvedDirs} 个实际目录`;
}

/* ---------- 编辑面板 ---------- */
function ruleHtml(r) {
  return `<div class="rule" data-rid="${r.id}">
    <div class="rt">
      <input data-rf="label" value="${esc(r.label || '')}" placeholder="规则名称，如 身份证">
      <button class="btn sm danger" data-act="delRule" data-id="${r.id}">删除</button>
    </div>
    <div class="grid2">
      <select data-rf="mode">
        <option value="fuzzy" ${r.mode !== 'regex' ? 'selected' : ''}>模糊匹配</option>
        <option value="regex" ${r.mode === 'regex' ? 'selected' : ''}>正则匹配</option>
      </select>
      <input data-rf="ext" value="${esc(r.ext || '')}" placeholder="扩展名 pdf|jpg" spellcheck="false">
    </div>
    <input data-rf="pattern" value="${esc(r.pattern || '')}" placeholder="匹配词，如 身份证|idcard" spellcheck="false">
    <div class="chips">
      <label class="tin"><input type="checkbox" data-rf="required" ${r.required !== false ? 'checked' : ''}> 必需项</label>
      <label class="tin">至少 <input type="number" min="1" data-rf="minCount" value="${r.minCount || 1}"> 个</label>
    </div>
  </div>`;
}

function renderEditor() {
  const panel = $('#paneEdit');
  const found = S.sel ? findNode(S.sel) : null;
  if (!found) {
    panel.innerHTML = `
    <div class="editHead"><h2>全局设置</h2><div class="muted">未选择目录节点</div></div>
    <div class="editBody">
      <div class="sect"><div class="h">扫描忽略</div><div class="b">
        <div class="field"><label>忽略的目录 / 文件名，逗号分隔，支持 * 通配</label>
          <input data-global="ignore" value="${esc((S.cfg && S.cfg.ignore || []).join(', '))}"></div>
        <div class="help">默认忽略 .git、node_modules、*.tmp 等缓存与临时文件。</div>
      </div></div>
      <div class="sect"><div class="h">使用说明</div><div class="b"><div class="help">
        1. 填写或浏览选择「待检查根目录」。<br>
        2. 点「+ 根节点」建立期望的目录结构，路径段支持 <code>*</code> 通配。<br>
        3. 在节点上添加文件规则，文件名命中即视为已收集。<br>
        4. 点「重新检查」刷新结果，「保存配置」写入 config.json。
      </div></div></div>
      <div class="sect"><div class="h">匹配方式</div><div class="b"><div class="help">
        <b>模糊</b>：文件名包含关键词，或关键词字符按顺序出现即可，同义词用 <code>|</code> 分隔，忽略空格与标点。<br>
        <b>正则</b>：按 Python 正则 <code>re.search</code> 匹配文件名（不含路径）。<br>
        <b>扩展名</b>：如 <code>pdf|jpg</code>，留空不限类型。<br>
        <b>至少 N 个</b>：同一规则要求命中多个文件时才填大于 1 的值。
      </div></div></div>
    </div>`;
    return;
  }
  const n = found.node;
  const r = findResult(S.sel);
  const kids = n.children || [];
  const rules = n.rules || [];
  panel.innerHTML = `
    <div class="editHead">
      <h2>${esc(n.label || n.name)}</h2>
      <div class="muted">路径 <code>${esc(found.path)}</code> ${r ? tagHtml(r.status) : ''}</div>
    </div>
    <div class="editBody">
      ${r ? `<div class="help">本次：${r.instanceCount} 个实际目录，命中 ${r.matchedCount} / 应有 ${r.reqCount} 条${r.missingCount ? `，缺失 <b style="color:var(--fail)">${r.missingCount}</b> 条` : ''}。</div>` : ''}
      <div class="sect"><div class="h">目录属性</div><div class="b">
        <div class="field"><label>显示名称</label><input data-field="label" value="${esc(n.label || '')}"></div>
        <div class="field"><label>路径段（支持 * 通配）</label><input data-field="name" value="${esc(n.name)}" spellcheck="false"></div>
        <label class="chk"><input type="checkbox" data-field="recursive" ${n.recursive ? 'checked' : ''}> 递归检查子目录里的文件</label>
        <div class="help">路径段可用 * 匹配多个实际目录，如 <code>*</code> 或 <code>2026-*</code>，每个目录单独统计。</div>
        <div style="display:flex;justify-content:flex-end"><button class="btn sm danger" data-act="delNode">删除此节点</button></div>
      </div></div>

      <div class="sect">
        <div class="h"><span>子目录节点 ${kids.length}</span><button class="btn sm" data-act="addChild">+ 添加</button></div>
        <div class="b">${kids.length ? kids.map((c) => `<div class="dirtag">
            <span>${esc(c.label || c.name)} <span class="muted">${esc(c.name)}</span></span>
            <button class="btn sm danger" data-act="delChild" data-id="${c.id}">删除</button></div>`).join('')
      : '<div class="help">暂无子目录。可在下方添加层级，例如「2026」「第01批」。</div>'}</div>
      </div>

      <div class="sect">
        <div class="h"><span>文件规则 ${rules.length}</span><button class="btn sm" data-act="addRule">+ 添加规则</button></div>
        <div class="b">${rules.length ? rules.map(ruleHtml).join('')
      : '<div class="help">暂无规则。文件名命中任一规则，即视为该文件已收集。</div>'}</div>
      </div>

      <div class="help">匹配说明：模糊模式按「包含」或「字符按序出现」判定，多个同义词用 <code>|</code> 分隔；正则模式按 Python 正则匹配文件名（不含路径）。扩展名可进一步限定类型，留空不限。</div>
    </div>`;
}

/* ---------- 事件 ---------- */
$('#tree').addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  const id = t.dataset.id;
  if (act === 'toggle') {
    if (S.open.has(id)) S.open.delete(id); else S.open.add(id);
    renderTree();
  } else if (act === 'select') {
    selectNode(id);
  }
});

let sTimer = null;
$('#search').addEventListener('input', (e) => {
  S.search = e.target.value;
  clearTimeout(sTimer);
  sTimer = setTimeout(renderTree, 160);
});
$('#onlyMissing').addEventListener('change', (e) => { S.onlyMissing = e.target.checked; renderTree(); });

const editPanel = $('#paneEdit');
['input', 'change'].forEach((ev) => editPanel.addEventListener(ev, (e) => {
  const t = e.target;
  if (t.dataset.global === 'ignore') {
    S.cfg.ignore = t.value.split(/[,，\s]+/).filter(Boolean);
    S.dirty = true; markDirty();
    return;
  }
  const found = S.sel ? findNode(S.sel) : null;
  if (!found) return;
  const n = found.node;
  if (t.dataset.field) {
    const k = t.dataset.field;
    if (k === 'recursive') n.recursive = t.checked;
    else n[k] = t.value;
    S.dirty = true; markDirty();
  } else if (t.dataset.rf) {
    const box = t.closest('[data-rid]');
    const r = (n.rules || []).find((x) => x.id === box.dataset.rid);
    if (!r) return;
    const k = t.dataset.rf;
    if (k === 'required') r.required = t.checked;
    else if (k === 'minCount') r.minCount = Math.max(1, parseInt(t.value, 10) || 1);
    else r[k] = t.value;
    S.dirty = true; markDirty();
  }
}));

editPanel.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const found = S.sel ? findNode(S.sel) : null;
  if (!found) return;
  const n = found.node;
  const act = t.dataset.act;
  const done = () => { S.dirty = true; markDirty(); renderEditor(); check(); };
  if (act === 'addChild') {
    const name = prompt('子目录路径段（支持 * 通配）', '');
    if (!name || !name.trim()) return;
    n.children.push({ id: uid('n_'), name: name.trim(), label: name.trim(), recursive: false, rules: [], children: [] });
    S.open.add(n.id);
    done();
  } else if (act === 'delChild') {
    if (!confirm('删除该子目录节点及其规则？')) return;
    n.children = n.children.filter((c) => c.id !== t.dataset.id);
    done();
  } else if (act === 'addRule') {
    n.rules.push({ id: uid('r_'), label: '新规则', pattern: '', mode: 'fuzzy', ext: '', minCount: 1, required: true });
    done();
  } else if (act === 'delRule') {
    n.rules = n.rules.filter((r) => r.id !== t.dataset.id);
    done();
  } else if (act === 'delNode') {
    if (!confirm('删除该节点及其全部子节点与规则？')) return;
    const arr = found.parent ? found.parent.children : S.cfg.nodes;
    const i = arr.indexOf(n);
    if (i >= 0) arr.splice(i, 1);
    S.sel = null;
    S.dirty = true; markDirty(); setTab('dash'); renderEditor(); check();
  }
});

$('#btnAddRoot').addEventListener('click', () => {
  const name = prompt('根节点目录名（支持 * 通配）', '');
  if (!name || !name.trim()) return;
  const node = { id: uid('n_'), name: name.trim(), label: name.trim(), recursive: false, rules: [], children: [] };
  S.cfg.nodes.push(node);
  S.sel = node.id;
  S.open.add(node.id);
  S.dirty = true; markDirty(); setTab('edit'); renderEditor(); check();
});
$('#btnExpand').addEventListener('click', () => { collectOpen(S.cfg.nodes, true); (S.res ? S.res.tree : []).forEach(function f(n) { S.open.add(n.id); (n.children || []).forEach(f); }); renderTree(); });
$('#btnCollapse').addEventListener('click', () => { if (S.res) S.res.tree.forEach(function f(n) { S.open.delete(n.id); (n.children || []).forEach(f); }); renderTree(); });

$('#btnCheck').addEventListener('click', check);

$('#btnSettings').addEventListener('click', () => {
  clearSel();
  setTab('edit');
});

document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

$('#todoList').addEventListener('click', (e) => {
  const it = e.target.closest('[data-go]');
  if (it) selectNode(it.dataset.go);
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#modal').hidden) { $('#modal').hidden = true; return; }
  if (S.tab === 'edit') { clearSel(); setTab('dash'); }
});

$('#btnSave').addEventListener('click', async () => {
  S.cfg.root = $('#rootInput').value.trim();
  const r = await api('/api/config', { method: 'POST', body: JSON.stringify({ config: S.cfg }) });
  toast(r.ok ? '配置已保存' : '保存失败：' + (r.error || ''));
  if (r.ok) S.dirty = false;
});

$('#btnExport').addEventListener('click', async () => {
  await check();
  if (!S.res) return;
  window.location.href = '/api/report?fmt=md';
});

/* ---------- 目录浏览 ---------- */
let mPath = '';
const ICO_FOLDER = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" style="flex:0 0 auto;color:var(--weak)"><path d="M1.7 4.5h4.1l1.2 1.4h7.3v6.4a1 1 0 0 1-1 1H2.7a1 1 0 0 1-1-1V4.5z"/></svg>';
const ICO_UP = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" style="flex:0 0 auto;color:var(--weak)"><path d="M8 12.5V3.5M4 7l4-4 4 4"/></svg>';
async function loadDir(p) {
  const d = await api('/api/browse?path=' + encodeURIComponent(p || ''));
  if (!d.ok) { toast(d.error || '无法读取'); return; }
  mPath = d.path;
  $('#mPath').textContent = d.path || '选择磁盘';
  const items = (d.dirs || []).map((x) => {
    const name = x.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || x;
    return `<div class="diritem" data-p="${esc(x)}">${ICO_FOLDER}<span>${esc(name)}</span></div>`;
  });
  if (d.parent) items.unshift(`<div class="diritem" data-p="${esc(d.parent)}">${ICO_UP}<span>上一级</span></div>`);
  $('#mList').innerHTML = items.join('') || '<div class="empty">没有子目录</div>';
  $('#mUp').disabled = !d.parent;
  $('#mUp').dataset.p = d.parent || '';
}

$('#mList').addEventListener('click', (e) => {
  const it = e.target.closest('.diritem');
  if (it) loadDir(it.dataset.p);
});
$('#mUp').addEventListener('click', (e) => loadDir(e.target.dataset.p || ''));
$('#mPick').addEventListener('click', () => {
  if (mPath) $('#rootInput').value = mPath;
  $('#modal').hidden = true;
  S.dirty = true; markDirty();
});
$('#mClose').addEventListener('click', () => { $('#modal').hidden = true; });
$('#btnBrowse').addEventListener('click', () => {
  $('#modal').hidden = false;
  loadDir($('#rootInput').value.trim());
});

boot();
