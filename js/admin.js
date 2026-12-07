import { renderSignature } from './authorship.js';

const esc = (value = '') => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export const adminOptions = { search: '', author: '', category: '', from: '', to: '', favorites: false, limit: 80 };
export const adminSelection = new Set();

export function filteredAdminMoments(state, options = adminOptions) {
  const term = (options.search || '').trim().toLocaleLowerCase();
  return state.moments.filter(m => (!term || `${m.title} ${m.body} ${m.location || ''}`.toLocaleLowerCase().includes(term))
    && (!options.author || (m.createdBy || 'legacy') === options.author)
    && (!options.category || m.category === options.category)
    && (!options.from || m.date >= options.from) && (!options.to || m.date <= options.to)
    && (!options.favorites || m.liked)).sort((a,b) => b.date.localeCompare(a.date));
}

export function applyMomentBatch(state, ids, operation, category) {
  if (!['delete','favorite','unfavorite','category'].includes(operation)) throw new Error('不支持的批量操作。');
  const selected = new Set(ids);
  if (operation === 'category' && (!category?.trim() || category.trim().length > 30)) throw new Error('请先选择分类。');
  if (operation === 'delete') state.moments = state.moments.filter(m => !selected.has(m.id));
  else state.moments.forEach(m => {
    if (!selected.has(m.id)) return;
    if (operation === 'category') m.category = category.trim();
    else m.liked = operation === 'favorite';
  });
}

export function renderAdmin(state, username) {
  if (username !== 'admin') return '<div class="page-shell admin-denied"><h1>这一页交给小窝管家</h1><p>请使用 admin 身份解锁后，再来整理回忆。</p><a class="button secondary" href="#home">回到我们的小窝</a></div>';
  const o = adminOptions, matches = filteredAdminMoments(state), visible = matches.slice(0,o.limit);
  const categories = [...new Set(['日常','约会','旅行','美食',...state.moments.map(m=>m.category)])];
  const select = (name,label,values) => `<label class="field"><span>${label}</span><select name="admin-${name}"><option value="">全部${label}</option>${values.map(([value,text])=>`<option value="${esc(value)}" ${o[name]===value?'selected':''}>${esc(text)}</option>`).join('')}</select></label>`;
  const selected = state.moments.filter(m=>adminSelection.has(m.id)).length;
  return `<div class="page-shell admin-page view-enter"><div class="admin-heading"><div><div class="eyebrow"><span class="line"></span>THE MEMORY KEEPER</div><h1>给回忆，理一理书页</h1><p>小窝管家的一张整理桌。让每一个值得留下的瞬间，都有自己的位置。</p></div><span class="admin-seal">memory<br><em>keeper ♡</em></span></div>
  <div class="admin-stats"><div><strong>${state.moments.length}</strong><span>生活碎片</span></div><div><strong>${state.moments.filter(m=>m.liked).length}</strong><span>珍藏时刻</span></div><div><strong>${state.photos.length}</strong><span>相册照片</span></div><div><strong>${state.photos.filter(p=>p.liveVideo).length}</strong><span>会动的回忆</span></div></div>
  <p class="admin-local-note">整理范围：当前浏览器。这里的改动不会自动同步到另一台设备，也不会改写 GitHub 上的已发布相册。整理前可以先留一份加密备份。</p>
  <section class="admin-filters" aria-label="筛选要整理的 Moment"><label class="field admin-search"><span>找一段回忆</span><input name="admin-search" type="search" value="${esc(o.search)}" placeholder="标题、正文或地点"></label>${select('author','署名',[['wwb','from wwb'],['wsy','from wsy'],['admin','from admin'],['legacy','我们的回忆 · 早期记录']])}${select('category','分类',categories.map(c=>[c,c]))}<label class="field"><span>从哪一天</span><input name="admin-from" type="date" value="${esc(o.from)}"></label><label class="field"><span>到哪一天</span><input name="admin-to" type="date" value="${esc(o.to)}"></label><label class="admin-favorite"><input name="admin-favorites" type="checkbox" ${o.favorites?'checked':''}>只看珍藏</label><button class="text-button" data-action="admin-reset">清除筛选</button></section>
  <section class="admin-batch" aria-label="批量整理操作"><div><strong>已选 ${selected} 条</strong><span>筛选到 ${matches.length} 条 · 已展示 ${visible.length} 条</span></div><div class="admin-batch-buttons"><button class="button secondary" data-action="admin-select-all" ${!matches.length?'disabled':''}>全选筛选结果</button><button class="text-button" data-action="admin-clear">取消选择</button><button class="button secondary" data-action="admin-batch-favorite" ${!selected?'disabled':''}>批量珍藏</button><button class="button secondary" data-action="admin-batch-unfavorite" ${!selected?'disabled':''}>取消珍藏</button><label class="sr-only" for="admin-batch-category">批量调整分类</label><select id="admin-batch-category"><option value="">选择新分类</option>${categories.map(c=>`<option>${esc(c)}</option>`).join('')}</select><button class="button secondary" data-action="admin-batch-category" ${!selected?'disabled':''}>修改分类</button><button class="button danger-button" data-action="admin-batch-delete" ${!selected?'disabled':''}>删除所选</button></div></section>
  <div class="admin-records">${visible.map(m=>`<article class="admin-record ${adminSelection.has(m.id)?'selected':''}"><label class="admin-check"><input type="checkbox" data-admin-select="${esc(m.id)}" ${adminSelection.has(m.id)?'checked':''} aria-label="选择 ${esc(m.title)}"></label><div class="admin-record-copy"><time>${esc(m.date.replaceAll('-','.'))}</time><h2>${esc(m.title)}</h2><p>${esc(m.body.slice(0,100)||'这一刻，没有写下文字。')}</p><div class="admin-record-meta"><span class="category-tag">${esc(m.category)}</span><span>${m.photos.length} 张照片${m.liked?' · ♡ 已珍藏':''}</span>${renderSignature(m)}</div></div><button class="icon-button" data-action="edit-moment" data-id="${esc(m.id)}" aria-label="编辑 ${esc(m.title)}">✎</button></article>`).join('')||'<div class="empty-state"><h2>这一页暂时没有找到回忆</h2><p>试试换一个筛选条件。</p></div>'}</div>
  ${matches.length>visible.length?'<button class="button secondary admin-more" data-action="admin-more">继续展开回忆</button>':''}<div class="admin-bottom"><button class="button secondary" data-action="admin-undo">撤销最近一次批量删除</button><button class="button secondary" data-action="export">导出加密备份</button><button class="button soft" data-action="settings">设置与备份</button></div><p class="field-hint">批量删除只移走 Moment，相册照片会保留。撤销记录加密保存在当前浏览器，仅保留最近一次批量删除；导出备份不包含撤销记录。</p></div>`;
}
