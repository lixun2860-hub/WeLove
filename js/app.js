import { renderSignature, creationStamp } from './authorship.js';
import { renderAdmin, adminOptions, adminSelection, filteredAdminMoments, applyMomentBatch } from './admin.js';
import { loadState, saveState, exportBackup, importBackup, getSession, uploadMedia } from './store.js';
import { todayISO, daysTogether, nextOccurrence, daysUntil, formatDate } from './dates.js';
import { mountCelebrations, openCelebration } from './celebrations.js';
import { filterAlbumPhotos, renderAlbumControls, renderAlbumCollection, renderPhotoMetadata } from './album.js';

const $ = (selector, root = document) => root.querySelector(selector);
const esc = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const uid = () => crypto.randomUUID();
const categories = ['日常', '约会', '旅行', '美食'];
const moods = ['开心', '心动', '小确幸', '平静', '想你', '被治愈'];
const weathers = ['晴天', '多云', '阴天', '下雨', '下雪', '微风'];
const paths = {
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',
  camera: '<path d="M14.5 4h-5l-2 3H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3.5Z"/><circle cx="12" cy="13" r="4"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18m-14 4h2m4 0h2m-8 3h2"/>',
  book: '<path d="M12 6c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v15M5 9h4m-4 4h4m6-4h4m-4 4h4"/>',
  sparkles: '<path d="m12 3 2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3ZM20 2v4m-2-2h4M4 19v4m-2-2h4"/>',
  settings: '<path d="m9.5 3-1 2.5L6 6l-2 2 1 2.5L4 13l2 2-.5 3 2.5 1 1.5 2h3l1.5-2 2.5-1 .5-3 2-2-1-2.5L20 8l-2-2-2.5-.5L14.5 3Z"/><circle cx="12" cy="12" r="3"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  edit: '<path d="m16 3 5 5L8 21H3v-5Zm-2 2 5 5"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M3 15v5a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-5"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M3 16v5h18v-5"/>',
  leaf: '<path d="M20 3c-12-2-19 4-15 12 6 6 16 0 15-12ZM4 21 16 8M9 16v-5m0 5h6"/>',
  left: '<path d="m15 5-7 7 7 7"/>', right: '<path d="m9 5 7 7-7 7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3" cy="6" r="1"/><circle cx="3" cy="12" r="1"/><circle cx="3" cy="18" r="1"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',
  shuffle: '<path d="M3 6h3c4 0 8 12 12 12h3m-4-4 4 4-4 4M3 18h3c2 0 3-2 5-5m3-4c2-2 3-3 4-3h3m-4-4 4 4-4 4"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  play: '<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4Z"/>',
};
const icon = (name, size = 19) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.heart}</svg>`;
const iconButton = (action, name, label, id = '', extra = '') => `<button class="icon-button ${extra}" data-action="${action}" data-id="${esc(id)}" aria-label="${esc(label)}" title="${esc(label)}"${action === 'like-moment' ? ` aria-pressed="${extra.includes('liked')}"` : ''}>${icon(name, 15)}</button>`;
const shortDate = (date) => date.replaceAll('-', '.');
const sorted = (items) => [...items].sort((a, b) => b.date.localeCompare(a.date));
let state;
let session;
let celebrationCleanup = () => {};
let activeSaves = 0;
let stateGeneration = 0;
let route = 'home';
let mutationQueue = Promise.resolve();
let toastTimer;
let lightboxSources = [];
let lightboxPhotoIds = [];
let lightboxIndex = 0;
let pendingPhotos = [];
let pendingLiveVideo = '';
let dialogContext = null;
let uploading = false;
let thumbnailMap = new Map();
const expandedMoments = new Set();
const selectedPhotoIds = new Set();
const albumDefaults = () => ({ category: '全部', search: '', year: '全部', location: '全部', from: '', to: '', sort: 'newest', liveOnly: false, view: 'months', selecting: false, limit: 72 });
const viewOptions = { moments: { category: '全部', search: '', view: 'timeline', year: '全部', favorites: false, order: 'newest' }, album: albumDefaults(), wishes: { category: '全部' } };

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 4200);
}
function handleFailure(error) {
  if (error.code === 'AUTH_REQUIRED') { state = null; location.replace('./login.html'); return; }
  toast(error.message);
}

function commit(change, message = '', redraw = true) {
  const task = mutationQueue.then(async () => {
    activeSaves++;
    try {
      const next = structuredClone(state);
      change(next);
      state = await saveState(next);
      stateGeneration++;
      if (redraw) render();
      if (message) toast(message);
    } finally { activeSaves--; }
  });
  mutationQueue = task.catch(() => {});
  return task;
}

function photoFor(src) { return state.photos.find((photo) => photo.src === src); }
function thumb(src) { return photoFor(src)?.thumbnail || thumbnailMap.get(src) || src; }
function photoImage(src, title, eager = false, extra = '') {
  return `<img src="${esc(thumb(src))}" alt="${esc(title)}" loading="${eager ? 'eager' : 'lazy'}" decoding="async" ${extra}>`;
}
function liveBadge(src) { return photoFor(src)?.liveVideo ? `<span class="live-badge">${icon('play', 11)} LIVE</span>` : ''; }
function birthday(event) { return ['birthday-girl', 'birthday-boy'].includes(event.id); }
function eventDate(event) { return birthday(event) ? `${Number(event.next.slice(5, 7))} 月 ${Number(event.next.slice(8))} 日` : shortDate(event.next); }
function upcoming() {
  return state.anniversaries.map((event) => {
    const next = nextOccurrence(event.date, event.repeat);
    return { ...event, next, remaining: daysUntil(next) };
  }).sort((a, b) => {
    if ((a.remaining < 0) !== (b.remaining < 0)) return a.remaining < 0 ? 1 : -1;
    return a.remaining < 0 ? b.remaining - a.remaining : a.remaining - b.remaining;
  });
}
function countLabel(event) {
  return event.remaining === 0 ? '就是今天' : event.remaining > 0 ? `还有 ${event.remaining} 天` : `已过去 ${Math.abs(event.remaining)} 天`;
}
function demoNote() {
  return `<div class="preview-note">${icon('lock', 13)}<span>已进入我们的小窝 · 把属于我们的瞬间，好好收藏${state.moments.some((m) => m.id.startsWith('sample-')) ? ' · 初始记录文案为示例，可编辑成真实故事' : ''}。</span><button data-action="settings">设置与备份</button></div>`;
}

function momentDetails(moment) {
  return [moment.mood ? [icon('heart', 13), moment.mood] : null, moment.weather ? [icon('sun', 13), moment.weather] : null, moment.location ? [icon('pin', 13), moment.location] : null].filter(Boolean).map(([symbol, value]) => `<span class="detail-chip">${symbol}${esc(value)}</span>`).join('');
}
function momentBody(moment) {
  const foldable = moment.body.length > 140 || moment.body.split('\n').length > 4;
  const expanded = expandedMoments.has(moment.id);
  return `<p class="moment-body ${foldable && !expanded ? 'collapsed' : ''}">${esc(moment.body)}</p>${foldable ? `<button class="moment-readmore text-button" data-action="toggle-body" data-id="${esc(moment.id)}" aria-expanded="${expanded}">${expanded ? '收起全文' : '展开这段回忆'}</button>` : ''}`;
}
function momentCard(moment, timeline = false) {
  const photo = moment.photos[0];
  const details = momentDetails(moment);
  const story = `<div class="moment-content"><div class="moment-meta"><time datetime="${moment.date}">${shortDate(moment.date)}</time><span class="category-tag">${esc(moment.category)}</span></div><h3>${esc(moment.title)}</h3>${momentBody(moment)}${details ? `<div class="moment-details">${details}</div>` : ''}<div class="moment-footer">${renderSignature(moment)}<div class="card-actions">${iconButton('like-moment', 'heart', moment.liked ? '取消珍藏这一刻' : '珍藏这一刻', moment.id, moment.liked ? 'liked' : '')}${iconButton('edit-moment', 'edit', '编辑这条记录', moment.id)}${iconButton('delete-moment', 'trash', '删除这条记录', moment.id)}</div></div></div>`;
  const collage = photo ? `<div class="timeline-photo-grid photo-count-${Math.min(moment.photos.length, 4)}">${moment.photos.slice(0, 4).map((src, index) => `<button class="timeline-photo" data-action="moment-photos" data-index="${index}" data-id="${esc(moment.id)}" aria-label="查看${esc(moment.title)}的第${index + 1}张照片">${photoImage(src, photoFor(src)?.title || moment.title)}${liveBadge(src)}${index === 3 && moment.photos.length > 4 ? `<span class="more-photos">＋${moment.photos.length - 4}</span>` : ''}</button>`).join('')}</div>` : '';
  const cover = photo ? `<button class="moment-cover" data-action="moment-photos" data-id="${esc(moment.id)}" aria-label="查看${esc(moment.title)}的照片">${photoImage(photo, photoFor(photo)?.title || moment.title)}${liveBadge(photo)}${moment.photos.length > 1 ? `<span class="image-count">${icon('camera', 12)} ${moment.photos.length}</span>` : ''}</button>` : '';
  return `<article id="moment-${esc(moment.id)}" class="moment-card ${timeline ? `timeline-card ${photo ? '' : 'text-only'}` : ''}" data-moment="${esc(moment.id)}">${timeline ? `<div class="timeline-card-layout"><div class="timeline-story">${story}</div>${collage}</div>` : cover + story}</article>`;
}

function emptyState(title, description, action = '', button = '') {
  return `<div class="empty-state">${icon('leaf', 32)}<h3>${esc(title)}</h3><p>${esc(description)}</p>${action ? `<button class="button primary" data-action="${action}">${icon('plus', 16)}${esc(button)}</button>` : ''}</div>`;
}

function homePage() {
  const { profile } = state;
  const heroPhoto = state.photos.find((p) => p.id === 'photo-01') || state.photos[0];
  const sidePhoto = state.photos.find((p) => p.id === 'photo-08') || state.photos[1] || heroPhoto;
  const events = upcoming().filter((event) => event.remaining >= 0);
  const nextEvent = events[0];
  const heroFlower = `<svg class="flower-doodle" viewBox="0 0 100 110" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M48 99q-5-28 8-56m-12 37q-30 2-23-21 23 1 23 21m4-12q28-2 24-20-22-2-24 20"/><path d="M56 43c-17 10-30-6-19-13-14-11-2-26 10-16 4-18 22-15 21 0 17-7 27 9 12 19 10 15-7 27-17 13-2 2-4 1-7-3Z"/><circle cx="58" cy="29" r="7"/></svg>`;
  return `<div class="page-shell view-enter"><section class="hero" aria-label="我们的小窝"><div class="hero-copy"><div class="eyebrow"><span class="line"></span>OUR LITTLE UNIVERSE</div><h1>平凡的每一天，<br>都因为你而<em>闪闪发光</em>。</h1><p class="hero-description">${esc(profile.subtitle)}</p><div class="hero-cta"><button class="button primary" data-action="new-moment">${icon('edit', 16)}记录今天的小美好</button><a class="button secondary" href="#album">${icon('camera', 17)}翻翻我们的相册</a></div></div>
    <div class="hero-photos"><span class="hero-star" aria-hidden="true">✧</span>${heroFlower}
    ${heroPhoto ? `<button class="polaroid polaroid-main" data-action="open-photo" data-id="${esc(heroPhoto.id)}" aria-label="查看${esc(heroPhoto.title)}"><span class="tape"></span><div class="photo-window">${photoImage(heroPhoto.src, heroPhoto.title, true)}</div><span class="polaroid-caption">是你，也是我的好天气 ♡</span></button>` : `<div class="polaroid polaroid-main"><div class="photo-window photo-placeholder">${icon('camera', 50)}</div><span class="polaroid-caption">等一张我们的合影</span></div>`}
    ${sidePhoto ? `<button class="polaroid polaroid-small" data-action="open-photo" data-id="${esc(sidePhoto.id)}" aria-label="查看${esc(sidePhoto.title)}"><div class="photo-window">${photoImage(sidePhoto.src, sidePhoto.title, true)}</div><span class="polaroid-caption">把喜欢，留在日常里。</span></button>` : ''}<span class="hero-scribble">you & me, always <span class="tiny-heart">♡</span></span></div></section>
    <section class="together-strip" aria-label="我们的时光"><div class="couple-avatars"><span class="avatar">${esc(profile.nameA.slice(0, 1))}</span><span class="avatar">${esc(profile.nameB.slice(0, 1))}</span><span class="avatar-heart">♥</span></div><div class="together-label">${esc(profile.nameA)} <span class="tiny-heart">&</span> ${esc(profile.nameB)}<small>${profile.startDate > todayISO() ? '等待我们的故事开始' : '我们已经一起走过'}</small></div><div class="together-count"><strong>${daysTogether(profile.startDate).toLocaleString('en-US')}</strong><span>天</span></div><span class="strip-divider"></span><div class="stat-item"><span class="stat-symbol">${icon('book', 19)}</span><div><strong>${state.moments.length}</strong><small>生活碎片</small></div></div><div class="stat-item"><span class="stat-symbol">${icon('camera', 19)}</span><div><strong>${state.photos.length}</strong><small>珍藏的瞬间</small></div></div><div class="stat-item"><span class="stat-symbol">${icon('heart', 19)}</span><div><strong>${state.wishes.filter((wish) => wish.done).length}</strong><small>实现的心愿</small></div></div><span class="strip-caption" aria-hidden="true">♡</span></section>
    <div class="home-content"><section><div class="section-heading"><div><h2>${icon('book', 22)}最近的小日子</h2><p>把日子过成诗，把喜欢写进每一页。</p></div><a class="text-button" href="#moments">所有生活碎片</a></div><div class="moment-grid">${sorted(state.moments).slice(0, 4).map((moment) => momentCard(moment)).join('') || emptyState('故事，从这一刻开始', '今天有什么想和未来的我们分享？', 'new-moment', '写下第一条记录')}</div></section>
    <aside class="home-sidebar"><h2 class="sidebar-heading">${icon('calendar', 21)}值得期待的日子</h2><div class="anniversary-widget">${nextEvent ? `<div class="widget-kicker">${icon('sparkles', 14)}NEXT SPECIAL DAY</div><h3 class="next-event-title">${esc(nextEvent.emoji)} ${esc(nextEvent.title)}</h3><div class="countdown">${nextEvent.remaining === 0 ? '<strong>今天</strong><span>好好庆祝一下吧</span>' : `<span>还有</span><strong>${nextEvent.remaining}</strong><span>天</span>`}</div><time class="event-date" datetime="${nextEvent.next}">${eventDate(nextEvent)} · ${nextEvent.repeat === 'yearly' ? '每年都要一起过' : '我们的小约定'}</time>${events.length > 1 ? '<hr class="widget-divider">' : ''}${events.slice(1, 3).map((event) => `<div class="mini-event"><span class="event-symbol">${esc(event.emoji)}</span><span>${esc(event.title)}<small>${eventDate(event)}</small></span><span class="remaining">${countLabel(event)}</span></div>`).join('')}` : `<p class="field-hint">为下一个特别的日子，留一个位置。</p><button class="text-button" data-action="new-anniversary">添加一个纪念日</button>`}<a class="widget-link" href="#anniversaries">看看我们的纪念日</a></div><div class="note-card"><span class="tape"></span><h3>写给我们的小纸条 <span class="tiny-heart">♡</span></h3><p>不必每一天都特别，<br>和你一起，平凡就很好。</p><small>— 今天也要好好相爱</small></div></aside></div>
    <section class="film-section"><div class="section-heading"><div><h2>${icon('camera', 22)}定格的心动</h2><p>有些瞬间，只看一眼就会微笑。</p></div><a class="text-button" href="#album">打开时光相册</a></div><div class="film-strip">${[...state.photos].filter((p) => ['photo-02', 'photo-05', 'photo-10', 'photo-13'].includes(p.id)).concat(state.photos).filter((p, i, all) => all.findIndex((a) => a.id === p.id) === i).slice(0, 4).map((p) => `<button class="film-photo" data-action="open-photo" data-id="${esc(p.id)}" aria-label="查看${esc(p.title)}">${photoImage(p.src, p.title)}<span>${esc(p.title)}</span></button>`).join('') || emptyState('收藏一张我们的照片', '让喜欢的瞬间，有个可以回来的地方。', 'new-photo', '添加照片')}</div></section>${demoNote()}</div>`;
}

async function handleAdminAction(button) {
  if (session?.user.username !== 'admin') throw new Error('请使用 admin 身份进入小窝管家。');
  const action = button.dataset.action;
  if (action === 'admin-select-all') {
    filteredAdminMoments(state).forEach(m => adminSelection.add(m.id)); render(); return;
  }
  if (action === 'admin-clear') { adminSelection.clear(); render(); return; }
  if (action === 'admin-reset') {
    Object.assign(adminOptions, { search:'', author:'', category:'', from:'', to:'', favorites:false, limit:80 });
    adminSelection.clear(); render(); return;
  }
  if (action === 'admin-more') { adminOptions.limit += 80; render(); return; }
  const { saveAdminUndo, readAdminUndo } = await import('./store.js');
  if (!saveAdminUndo) throw new Error('此管理功能需要使用 GitHub Pages 静态版。');
  button.disabled = true;
  try {
    if (action === 'admin-undo') {
      const deleted = await readAdminUndo();
      if (!deleted.length) { toast('还没有可以撤销的批量删除'); return; }
      await commit(next => {
        const existing = new Set(next.moments.map(m=>m.id));
        next.moments.push(...deleted.filter(m=>!existing.has(m.id)));
      }, '最近移走的回忆，已经回到书页里');
      await saveAdminUndo([]); return;
    }
    const operation = action.replace('admin-batch-', '');
    const ids = state.moments.filter(m=>adminSelection.has(m.id)).map(m=>m.id);
    if (!ids.length) { toast('先挑选几段想整理的回忆吧'); return; }
    const generation = stateGeneration;
    const category = $('#admin-batch-category')?.value;
    if (operation === 'delete') {
      if (!await showConfirm(`将这 ${ids.length} 段回忆暂时移走？`, '只删除选中的 Moment，相册里的照片和 Live 都会保留。可撤销最近一次批量删除；再次批量删除会替换这份撤销记录。', `删除 ${ids.length} 条 Moment`)) return;
      if (generation !== stateGeneration) throw new Error('记录刚有变化，请重新确认后再整理。');
      await saveAdminUndo(state.moments.filter(m=>ids.includes(m.id)));
    }
    await commit(next => {
      if (generation !== stateGeneration) throw new Error('记录刚有变化，请刷新后重新选择。');
      applyMomentBatch(next, ids, operation, category);
    }, `已经整理好 ${ids.length} 段回忆`);
    adminSelection.clear(); render();
  } finally { if (button.isConnected) button.disabled = false; }
}

function pageIntro(english, title, description, action, label) {
  return `<div class="page-intro"><div><div class="eyebrow"><span class="line"></span>${english}</div><h1>${title}</h1><p>${description}</p></div><button class="button primary" data-action="${action}">${icon('plus', 17)}${label}</button></div>`;
}
function filterBar(type, choices) {
  const option = viewOptions[type];
  return `<div class="toolbar"><div class="filters" aria-label="筛选${type === 'moments' ? '生活碎片' : type === 'album' ? '照片' : '心愿'}">${choices.map((category) => `<button class="filter ${option.category === category ? 'active' : ''}" data-action="filter" data-category="${esc(category)}" aria-pressed="${option.category === category}">${esc(category)}</button>`).join('')}</div>${type !== 'wishes' ? `<label class="search-box">${icon('search', 17)}<input type="search" name="search" aria-label="${type === 'moments' ? '搜索生活碎片' : '搜索照片'}" placeholder="${type === 'moments' ? '找找某一天的小美好…' : '找找记忆里的画面…'}" value="${esc(option.search)}"></label>` : ''}</div>`;
}
function momentControls() {
  const options = viewOptions.moments;
  const years = [...new Set(state.moments.map((moment) => moment.date.slice(0, 4)))].sort().reverse();
  return `<div class="moments-toolbar" id="moments-controls"><div class="view-switch" role="group" aria-label="选择回忆浏览方式"><button class="view-mode ${options.view === 'timeline' ? 'active' : ''}" data-action="moment-view" data-view="timeline" aria-pressed="${options.view === 'timeline'}">${icon('list', 16)}时光时间线</button><button class="view-mode ${options.view === 'grid' ? 'active' : ''}" data-action="moment-view" data-view="grid" aria-pressed="${options.view === 'grid'}">${icon('grid', 15)}手账卡片</button></div><div class="moment-secondary-controls"><button class="favorites-filter ${options.favorites ? 'active' : ''}" data-action="favorites-filter" aria-pressed="${options.favorites}">${icon('heart', 15)}只看珍藏</button><label class="compact-select"><span class="sr-only">按年份查看回忆</span><select name="moment-year" aria-label="按年份查看回忆"><option value="全部">所有年份</option>${years.map((year) => `<option value="${year}" ${options.year === year ? 'selected' : ''}>${year} 年</option>`).join('')}</select></label><label class="compact-select"><span class="sr-only">回忆排列顺序</span><select name="moment-order" aria-label="回忆排列顺序"><option value="newest" ${options.order === 'newest' ? 'selected' : ''}>从最近开始</option><option value="oldest" ${options.order === 'oldest' ? 'selected' : ''}>从故事起点开始</option></select></label></div></div>`;
}
function updateMomentCollection() {
  $('#collection').innerHTML = collection();
  $('#moments-controls').outerHTML = momentControls();
}
function updateAlbumCollection(controls = false) {
  $('#collection').innerHTML = collection();
  if (controls) $('#album-controls').innerHTML = renderAlbumControls(state, viewOptions.album, icon);
}
function momentFromPhotos(ids) {
  const photos = ids.map((id) => state.photos.find((photo) => photo.id === id)).filter(Boolean).slice(0, 12);
  if (!photos.length) return;
  $('#lightbox-dialog').close();
  openEditor('moment');
  pendingPhotos = photos.map((photo) => ({ ...photo }));
  const dates = [...new Set(photos.map((photo) => photo.date))].sort();
  const locations = [...new Set(photos.map((photo) => photo.location || ''))];
  const form = $('#editor-form');
  form.elements.date.value = dates[0];
  form.elements.date.dataset.userEdited = 'true';
  form.elements.title.value = `${formatDate(dates[0])}的生活碎片`;
  if (locations.length === 1) form.elements.location.value = locations[0];
  if (locations[0]) $('.moment-extra-fields').open = true;
  if (dates.length > 1) form.insertAdjacentHTML('afterbegin', `<p class="selection-date-note">所选照片跨越 ${formatDate(dates[0])} 至 ${formatDate(dates.at(-1))}。这条 Moment 暂用最早照片的日期，你可以修改；相册里每张照片的原始日期保持不变。</p>`);
  renderPreviews();
}
function timelineMarkup(items) {
  const groups = new Map();
  items.forEach((moment) => {
    const key = moment.date.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(moment);
  });
  const monthTitle = (month) => `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月`;
  return `<div class="timeline-layout"><div class="memory-timeline">${[...groups].map(([month, moments]) => `<section class="timeline-month" id="month-${month}" aria-label="${monthTitle(month)}"><div class="timeline-month-heading"><h2>${monthTitle(month)}</h2><span>${moments.length} 个生活碎片</span></div>${moments.map((moment) => `<div class="timeline-entry"><time class="timeline-date" datetime="${moment.date}"><strong>${moment.date.slice(8)}</strong><span>${new Intl.DateTimeFormat('zh-CN', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${moment.date}T12:00:00Z`))}</span></time>${momentCard(moment, true)}</div>`).join('')}</section>`).join('')}<div class="timeline-end">${icon('heart', 20)}<span>未完待续，下一页也有你。</span></div></div><aside class="timeline-aside" aria-label="按月份跳转"><div class="timeline-year">时光目录</div><p>每一页，都有我们。</p>${[...groups].map(([month, moments]) => `<button class="month-jump" data-action="jump-month" data-month="month-${month}"><span>${monthTitle(month)}</span><small>${moments.length}</small></button>`).join('')}<div class="timeline-aside-note">不赶时间，<br>我们慢慢往前走。<span>♡</span></div></aside></div>`;
}
function filtered(items) {
  if (route === 'album') return filterAlbumPhotos(items, viewOptions.album);
  const option = viewOptions[route];
  const result = sorted(items).filter((item) => (option.category === '全部' || option.category === item.category) && (!option.search || `${item.title} ${item.body || ''} ${item.date} ${item.category} ${item.location || ''} ${item.mood || ''} ${item.weather || ''}`.toLowerCase().includes(option.search.toLowerCase().trim())) && (route !== 'moments' || ((!option.favorites || item.liked) && (option.year === '全部' || item.date.startsWith(option.year)))));
  return route === 'moments' && option.order === 'oldest' ? result.reverse() : result;
}
function collection() {
  if (route === 'moments') {
    const items = filtered(state.moments);
    const monthCount = new Set(items.map((moment) => moment.date.slice(0, 7))).size;
    const photoCount = new Set(items.flatMap((moment) => moment.photos)).size;
    return `<div class="memory-overview"><div class="overview-item"><span class="overview-icon">${icon('book', 20)}</span><div><strong>${items.length}</strong><small>个心动瞬间</small></div></div><div class="overview-item"><span class="overview-icon">${icon('calendar', 20)}</span><div><strong>${monthCount}</strong><small>个月的故事</small></div></div><div class="overview-item"><span class="overview-icon">${icon('camera', 20)}</span><div><strong>${photoCount}</strong><small>张珍藏照片</small></div></div></div><div class="memory-results"><p class="results-summary">${items.length ? `${items.length} 个瞬间，按${viewOptions.moments.order === 'newest' ? '从近到远' : '从远到近'}的时间排列` : '这一页暂时没有符合条件的回忆'}</p><button class="text-button" data-action="random-memory">${icon('shuffle', 15)}随机翻一页</button></div>${items.length ? viewOptions.moments.view === 'timeline' ? timelineMarkup(items) : `<div class="moment-grid full-moments">${items.map((moment) => momentCard(moment)).join('')}</div>` : emptyState('这一页，等你来写', '试试其他分类、年份或关键词，也可以记下新的生活碎片。', 'new-moment', '记录这一刻')}`;
  }
  if (route === 'album') {
    const photos = filtered(state.photos);
    return renderAlbumCollection(photos, viewOptions.album, selectedPhotoIds, { icon, photoImage, liveBadge, emptyState });
  }
  if (route === 'wishes') {
    const done = state.wishes.filter((wish) => wish.done).length;
    const items = state.wishes.filter((wish) => viewOptions.wishes.category === '全部' || (viewOptions.wishes.category === '已实现' ? wish.done : !wish.done));
    return `<div class="wish-summary"><p>和你一起，慢慢实现。</p><div class="wish-progress" role="progressbar" aria-label="心愿完成进度" aria-valuemin="0" aria-valuemax="${state.wishes.length || 1}" aria-valuenow="${done}"><span style="width:${state.wishes.length ? (done / state.wishes.length) * 100 : 0}%"></span></div><small>已实现 ${done} / ${state.wishes.length} 个心愿</small></div><div class="wish-grid">${items.map((wish) => `<article class="wish-item ${wish.done ? 'done' : ''}"><button class="wish-check ${wish.done ? 'done' : ''}" data-action="toggle-wish" data-id="${esc(wish.id)}" aria-label="${wish.done ? '标为未完成：' : '完成心愿：'}${esc(wish.title)}" aria-pressed="${wish.done}">${wish.done ? icon('check', 15) : ''}</button><span class="wish-title">${esc(wish.title)}</span><div class="card-actions">${iconButton('edit-wish', 'edit', '编辑这个心愿', wish.id)}${iconButton('delete-wish', 'trash', '删除这个心愿', wish.id)}</div></article>`).join('') || emptyState('把想做的事，都写下来', '一件一件，和喜欢的人一起完成。', 'new-wish', '许一个小心愿')}</div>`;
  }
  return '';
}

function anniversariesPage() {
  const events = upcoming();
  return `<div class="page-shell view-enter">${pageIntro('DAYS TO REMEMBER', '日子，因为你而特别', '认真记住每一个开始，也期待每一个下一次。', 'new-anniversary', '添加纪念日')}<section class="our-beginning"><div><h2>♡ 我们的故事，从这里开始</h2><p>${formatDate(state.profile.startDate)} · ${esc(state.profile.nameA)} & ${esc(state.profile.nameB)}</p><button class="text-button" data-action="settings">修改我们的起点</button></div><div class="together-count"><strong>${daysTogether(state.profile.startDate).toLocaleString('en-US')}</strong><span>天</span></div></section><div class="anniversary-grid">${events.map((event) => `<article class="anniversary-card ${event.remaining === 0 ? 'is-today' : ''}"><div class="card-actions">${iconButton('edit-anniversary', 'edit', '编辑纪念日', event.id)}${iconButton('delete-anniversary', 'trash', '删除纪念日', event.id)}</div><div class="event-symbol">${esc(event.emoji)}</div><h3>${esc(event.title)}</h3><div class="countdown">${event.remaining === 0 ? '<strong>今天</strong><span>就是我们的特别日子</span>' : `<span>${event.remaining < 0 ? '已过去' : '还有'}</span><strong>${Math.abs(event.remaining)}</strong><span>天</span>`}</div><p class="event-date">${eventDate(event)} · ${event.repeat === 'yearly' ? '每年纪念' : '一次约定'}</p></article>`).join('') || emptyState('为特别的日子，留个位置', '生日、纪念日，或下一次见面的日子。', 'new-anniversary', '添加纪念日')}</div><section class="celebration-preview"><div><h2>提前排练一次，特别的浪漫</h2><p>当天会自动庆祝，也可以现在悄悄看看。</p></div><div><button class="button soft" data-action="preview-celebration" data-theme="anniversary">♡ 恋爱纪念日</button><button class="button secondary" data-action="preview-celebration" data-theme="girl-birthday">她的生日</button><button class="button secondary" data-action="preview-celebration" data-theme="boy-birthday">他的生日</button></div></section><p class="preview-note">每年纪念的 2 月 29 日，在非闰年按 2 月 28 日计算。</p>${demoNote()}</div>`;
}

function render() {
  if (!state) return;
  celebrationCleanup();
  for (const id of selectedPhotoIds) if (!state.photos.some((photo) => photo.id === id)) selectedPhotoIds.delete(id);
  document.querySelectorAll('[data-route]').forEach((link) => {
    link.classList.toggle('active', link.dataset.route === route);
    if (link.dataset.route === route) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
  const titles = { admin: '小窝管家', home: '我们的小窝', moments: '生活碎片', album: '时光相册', anniversaries: '纪念日', wishes: '心愿清单' };
  document.title = `${titles[route]} · 恋恋日记`;
  if (route === 'admin') $('#main').innerHTML = renderAdmin(state, session?.user.username);
  else if (route === 'home') $('#main').innerHTML = homePage();
  else if (route === 'anniversaries') $('#main').innerHTML = anniversariesPage();
  else {
    const intros = {
      moments: ['THE LITTLE THINGS', '我们，把日子写成故事', '留住发生的故事，也记得那时的天气和心情。', 'new-moment', '记下一刻'],
      album: ['COLLECTING OUR MEMORIES', '把心动，留在这一帧', '这里的每张照片，都藏着一句「还好有你」。', 'new-photo', '添加照片'],
      wishes: ['OUR LITTLE WISHLIST', '还有好多事，想和你一起', '关于未来的小小愿望，都在这里慢慢发芽。', 'new-wish', '写下心愿'],
    };
    $('#main').innerHTML = `<div class="page-shell view-enter">${pageIntro(...intros[route])}${filterBar(route, route === 'wishes' ? ['全部', '待实现', '已实现'] : ['全部', ...categories, ...new Set((route === 'album' ? state.photos : state.moments).map((item) => item.category).filter((category) => !categories.includes(category)))])}${route === 'moments' ? momentControls() : route === 'album' ? `<div id="album-controls">${renderAlbumControls(state, viewOptions.album, icon)}</div>` : ''}<div id="collection">${collection()}</div>${demoNote()}</div>`;
  }
  celebrationCleanup = mountCelebrations(state);
}
function navigate() {
  const hash = location.hash.slice(1);
  if (hash === 'main') return;
  route = ['home', 'moments', 'album', 'anniversaries', 'wishes', 'admin'].includes(hash) ? hash : 'home';
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

const field = (label, name, value = '', type = 'text', extra = '') => `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const categoryField = (value = '日常') => `<label class="field"><span>放进哪个小抽屉</span><select name="category">${[...new Set([...categories, value])].map((category) => `<option ${category === value ? 'selected' : ''}>${esc(category)}</option>`).join('')}</select></label>`;
function optionalSelect(label, name, options, current = '') {
  return `<label class="field"><span>${label}</span><select name="${name}"><option value="">留白也没关系</option>${[...new Set([...options, current])].filter(Boolean).map((value) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select></label>`;
}

function openEditor(type, id = '') {
  const dialog = $('#editor-dialog');
  pendingPhotos = [];
  pendingLiveVideo = '';
  uploading = false;
  dialogContext = { type, id, generation: stateGeneration };
  const existing = id ? (type === 'moment' ? state.moments : type === 'anniversary' ? state.anniversaries : type === 'wish' ? state.wishes : state.photos).find((item) => item.id === id) : null;
  pendingLiveVideo = existing?.liveVideo || '';
  if (id && !existing) return;
  let title;
  let content;
  if (type === 'moment') {
    title = existing ? '编辑这一天的小美好' : '这一刻，想好好记住';
    pendingPhotos = (existing?.photos || []).map((src) => photoFor(src) || { id: uid(), src, title: existing.title, date: existing.date, category: existing.category });
    content = `${field('给这一刻起个名字', 'title', existing?.title, 'text', 'required maxlength="100" placeholder="比如：和你一起，慢慢逛到日落"')}<div class="field-row">${field('故事发生在', 'date', existing?.date || todayISO(), 'date', 'required')}${categoryField(existing?.category)}</div><label class="field"><span>今天的故事 <small id="body-count">${existing?.body.length || 0} / 10000</small></span><textarea name="body" maxlength="10000" placeholder="一顿好吃的饭，一句让你心动的话，或只是很普通的一天…">${esc(existing?.body || '')}</textarea></label><div class="moment-prompts"><span>不知道写什么？</span>${['今日小确幸', '一句心动的话', '想对你说'].map((label, index) => `<button type="button" data-action="writing-prompt" data-index="${index}">${label}</button>`).join('')}</div><details class="moment-extra-fields" ${existing?.mood || existing?.weather || existing?.location ? 'open' : ''}><summary>${icon('sparkles', 15)}再留一点当时的感觉 <span>选填</span></summary><div class="field-row">${optionalSelect('那一刻的心情', 'mood', moods, existing?.mood)}${optionalSelect('那天的天气', 'weather', weathers, existing?.weather)}</div>${field('故事发生的地方', 'location', existing?.location, 'text', 'maxlength="160" placeholder="比如：家门口的小公园，或我们的餐桌旁"')}</details>${uploadField()}<div id="upload-previews" class="upload-previews"></div><p class="field-hint">第一张作为手账封面，时间线会展示前四张。可用照片下方按钮调整顺序。</p><button type="button" class="text-button" data-action="toggle-library">${icon('camera', 15)}从时光相册挑选</button><div id="library-picker" class="library-picker" hidden></div>`;
  } else if (type === 'photo') {
    title = existing ? '编辑这张照片' : '把喜欢的画面，放进相册';
    content = `${field(existing ? '照片的小标题' : '为这组照片起个名字', 'title', existing?.title, 'text', 'required maxlength="100" placeholder="比如：周末散步的好天气"')}<div class="field-row">${field('拍摄日期', 'date', existing?.date || todayISO(), 'date', 'required')}${categoryField(existing?.category)}</div>${field('照片里的地点（可选）', 'location', existing?.location, 'text', 'maxlength="160" placeholder="原片没有地点时，可以自己补上一句话"')}${existing ? `<div class="edit-photo-preview">${photoImage(existing.src, existing.title)}</div><label class="upload-zone attach-live"><span>${icon('play', 18)}${existing.liveVideo ? '替换这张照片的 Live 短片' : '为这张照片配对 Live 短片'}</span><small id="live-upload-status">选择对应的 MOV 或 MP4 短片</small><input id="live-video-file" type="file" accept=".mov,.mp4,video/quicktime,video/mp4" aria-label="为照片配对 Live 短片"></label>` : `${uploadField()}<div id="upload-previews" class="upload-previews"></div>`}`;
  } else if (type === 'anniversary') {
    title = existing ? '编辑我们的特别日子' : '留一个值得期待的日子';
    content = `${field('这是一个什么日子', 'title', existing?.title, 'text', 'required maxlength="100" placeholder="比如：第一次见面的纪念日"')}<div class="field-row">${field('日期', 'date', existing?.date || todayISO(), 'date', 'required')}<label class="field"><span>怎样纪念</span><select name="repeat"><option value="yearly" ${existing?.repeat !== 'once' ? 'selected' : ''}>每年都纪念</option><option value="once" ${existing?.repeat === 'once' ? 'selected' : ''}>只在这一天</option></select></label></div><label class="field"><span>选一个小标记</span><select name="emoji">${['♡', '🎂', '🌷', '🎄', '🎉', '✈️', '🏡', '🌙', '💍'].map((emoji) => `<option ${emoji === existing?.emoji ? 'selected' : ''}>${emoji}</option>`).join('')}</select></label><p class="field-hint">每年纪念会自动计算下一次的日期；一次约定在结束后会保留回忆。</p>`;
  } else if (type === 'wish') {
    title = existing ? '编辑我们的小心愿' : '有件事，想和你一起';
    content = `${field('写下一个小心愿', 'title', existing?.title, 'text', 'required maxlength="280" placeholder="比如：一起去看一场海边的日落"')}<p class="field-hint">不用很盛大，生活里小小的期待，也值得被认真记住。</p>`;
  } else {
    title = '把小窝变成我们的样子';
    content = `<div class="field-row">${field('我的昵称', 'nameA', state.profile.nameA, 'text', 'required maxlength="40"')}${field('Ta 的昵称', 'nameB', state.profile.nameB, 'text', 'required maxlength="40"')}</div>${field('我们的故事开始于', 'startDate', state.profile.startDate, 'date', 'required')}<label class="field"><span>写在首页的一句话</span><textarea name="subtitle" maxlength="280" rows="3">${esc(state.profile.subtitle)}</textarea></label><p class="field-hint">在一起的当天计为第 1 天；网站日期按中国标准时间计算。</p><section class="settings-section"><h3>两个人，同一本日记</h3><p>当前登录：${esc(session?.user.username || "")}。两个人的记录共同保存；打开小窝时会读取最新内容，写日记期间不会被另一端的修改覆盖。</p></section><section class="settings-section"><h3>让回忆，多一份安心</h3><p>你们的记录共同保存在小窝服务中，两个账号可以看到同一份日记。照片多时请选择 ZIP 相册包，包含照片、Live 和日记资料，不占用浏览器大量内存。JSON 备份适合少量回忆，超过 150 MB 时请用 ZIP。</p><div class="backup-actions"><a class="button primary" href="./api/backup-archive" download>${icon('download', 16)}下载完整相册包 ZIP</a><button type="button" class="button secondary" data-action="export">${icon('download', 16)}导出 JSON 备份</button><label class="button secondary backup-import">${icon('upload', 16)}导入备份<input type="file" id="import-file" accept=".json,application/json" aria-label="选择 JSON 备份文件"></label></div><p class="field-hint" style="margin-top:12px">导入会替换两个人的共享记录，操作前会再次确认。当前服务仅在本机运行。</p></section>`;
  }
  dialog.innerHTML = `<div class="dialog-header"><h2 id="dialog-title">${title}</h2>${iconButton('close-editor', 'close', '关闭编辑窗口')}</div><form id="editor-form" class="dialog-content">${content}<p class="form-error" role="alert" id="form-error"></p><div class="dialog-footer"><span class="field-hint">${type === 'settings' ? '两个人，一本慢慢写的日记。' : '把这一刻，留给未来的我们。'}</span><button type="button" class="button secondary" data-action="close-editor">取消</button><button type="submit" class="button primary">${type === 'settings' ? '保存设置' : '好好收藏'}</button></div></form>`;
  if (!dialog.open) dialog.showModal();
  renderPreviews();
}

function uploadField() {
  return `<label class="upload-zone"><span>${icon('upload', 19)}添加照片或 Live Photo</span><small>同时选择导出原片中的同名 HEIC / JPG 和 MOV / MP4，自动配对 · 最多 12 张</small><small>只选择照片会作为静态图收藏；iPhone 相册选择器可能只提供静态图。</small><input id="photo-files" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,.mov,.mp4,video/mp4,video/quicktime" multiple aria-label="选择照片和 Live Photo 配对短片"></label>`;
}
function renderPreviews() {
  const root = $('#upload-previews');
  if (!root) return;
  root.innerHTML = pendingPhotos.map((photo, index) => `<div class="upload-preview ${dialogContext?.type === 'moment' ? 'with-order' : ''}">${photoImage(photo.src, photo.title)}${photo.liveVideo ? '<span class="pending-live-label">LIVE</span>' : ''}<button type="button" data-action="remove-upload" data-index="${index}" aria-label="移除第${index + 1}张照片">${icon('close', 12)}</button>${dialogContext?.type === 'moment' ? `<div class="photo-order-tools"><button type="button" data-action="move-upload" data-index="${index}" data-delta="-1" aria-label="将第${index + 1}张照片前移" ${index === 0 ? 'disabled' : ''}>${icon('left', 11)}</button><small>${index === 0 ? '封面' : index + 1}</small><button type="button" data-action="move-upload" data-index="${index}" data-delta="1" aria-label="将第${index + 1}张照片后移" ${index === pendingPhotos.length - 1 ? 'disabled' : ''}>${icon('right', 11)}</button></div>` : ''}</div>`).join('');
  const picker = $('#library-picker');
  if (picker && !picker.hidden) renderLibrary();
}
function renderLibrary() {
  $('#library-picker').innerHTML = state.photos.map((photo) => `<button type="button" class="library-photo ${pendingPhotos.some((p) => p.src === photo.src) ? 'selected' : ''}" data-action="pick-library" data-id="${esc(photo.id)}" aria-label="${esc(photo.title)}" aria-pressed="${pendingPhotos.some((p) => p.src === photo.src)}">${photoImage(photo.src, photo.title)}<span>${icon('check', 13)}</span></button>`).join('') || '<p class="field-hint">相册还空着，先添加一张照片吧。</p>';
}

async function compressPhoto(file) {
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(file.type) && !/\.(hei[cf]|jpe?g|png|webp)$/i.test(file.name)) throw new Error('请选择 JPG、PNG、WebP、HEIC 照片。');
  if (file.size > 20 * 1024 * 1024) throw new Error(`「${file.name}」超过 20 MB，请缩小后添加。`);
  const result = await uploadMedia(file);
  const photo = { id: uid(), title: file.name.replace(/\.[^.]+$/, '').slice(0, 100) || '我们的照片', date: result.date || todayISO(), dateSource: result.dateSource || 'manual', category: '日常', src: result.src, ...creationStamp(session.user.username), _pairKey: pairKey(file.name) };
  for (const key of ['width', 'height', 'capturedAt', 'coordinates', 'sourceHash']) if (result[key] !== undefined) photo[key] = result[key];
  return photo;
}
function pairKey(name) { return name.replace(/\.[^.]+$/, '').toLowerCase(); }
function isVideo(file) { return file.type.startsWith('video/') || /\.(mov|mp4|webm)$/i.test(file.name); }

async function addUploads(input) {
  const files = [...input.files];
  if (!files.length) return;
  const images = files.filter((file) => !isVideo(file));
  const videos = files.filter(isVideo);
  if (pendingPhotos.length + images.length > 12) { $('#form-error').textContent = '每次最多收藏 12 张照片，请分批添加。'; input.value = ''; return; }
  const keys = new Set([...images.map((file) => pairKey(file.name)), ...pendingPhotos.map((photo) => photo._pairKey).filter(Boolean)]);
  if (videos.some((file) => !keys.has(pairKey(file.name)))) { $('#form-error').textContent = 'Live 短片需要同名静态照片。请同时选择同名的 HEIC / JPG 和 MOV / MP4；已有照片也可以在照片编辑里单独配对短片。'; input.value = ''; return; }
  const context = dialogContext;
  uploading = true;
  $('#form-error').textContent = '正在整理照片，请稍等…';
  const submit = $('#editor-form button[type="submit"]');
  submit.disabled = true;
  try {
    const photos = [];
    for (const [index, file] of images.entries()) {
      $('#form-error').textContent = `正在收藏第 ${index + 1} / ${images.length} 张照片…`;
      photos.push(await compressPhoto(file));
    }
    const liveAttachments = [];
    for (const [index, file] of videos.entries()) {
      $('#form-error').textContent = `正在整理第 ${index + 1} / ${videos.length} 段 Live 动态，稍等一下…`;
      const result = await uploadMedia(file);
      const photo = [...photos, ...pendingPhotos].find((photo) => photo._pairKey === pairKey(file.name));
      liveAttachments.push([photo, result.src]);
    }
    if (context !== dialogContext || !$('#editor-dialog').open) return;
    liveAttachments.forEach(([photo, src]) => { photo.liveVideo = src; });
    pendingPhotos.push(...photos);
    const form = $('#editor-form');
    if (!form.dataset.photosPrefilled && photos.length && form.elements.date.dataset.userEdited !== 'true') {
      form.elements.date.value = photos[0].date;
      form.dataset.photosPrefilled = 'true';
    }
    renderPreviews();
    $('#form-error').textContent = '';
  } catch (error) {
    if (context === dialogContext) $('#form-error').textContent = error.message;
  } finally {
    if (context === dialogContext) { uploading = false; submit.disabled = false; input.value = ''; }
  }
}
async function attachLive(input) {
  if (!input.files[0]) return;
  const context = dialogContext;
  const submit = $('#editor-form button[type=submit]');
  uploading = true;
  submit.disabled = true;
  $('#live-upload-status').textContent = '正在整理这段 Live 动态…';
  try {
    const result = await uploadMedia(input.files[0]);
    if (context !== dialogContext) return;
    pendingLiveVideo = result.src;
    $('#live-upload-status').textContent = 'Live 短片已配好，点击「好好收藏」保存。';
  } catch (error) { if (context === dialogContext) $('#form-error').textContent = error.message; }
  finally { if (context === dialogContext) { uploading = false; submit.disabled = false; input.value = ''; } }
}

async function submitEditor(event) {
  event.preventDefault();
  if (uploading) return;
  const form = event.target;
  const values = Object.fromEntries(new FormData(form));
  const { type, id, generation } = dialogContext;
  const attachments = [...pendingPhotos];
  const submit = $('button[type="submit"]', form);
  submit.disabled = true;
  $('#form-error').textContent = '';
  try {
    if (type === 'photo' && !id && !attachments.length) throw new Error('先选一张喜欢的照片吧。');
    await commit((next) => {
      if ((id || type === 'settings') && generation !== stateGeneration) throw new Error('你们的日记刚有了新变化。当前输入已保留，请先复制文字，再关闭编辑重新打开，和最新记录一起整理。');
      const update = (list, entry) => {
        const index = list.findIndex((item) => item.id === id);
        if (index >= 0) list[index] = { ...list[index], ...entry }; else list.unshift({ id: uid(), ...entry, ...(type === 'moment' ? creationStamp(session.user.username) : {}) });
      };
      if (type === 'moment') {
        for (const photo of attachments) {
          if (!next.photos.some((p) => p.src === photo.src)) next.photos.unshift({ ...photo, title: values.title.trim(), date: photo.dateSource === 'manual' ? values.date : photo.date, category: values.category, ...(!photo.location && values.location.trim() ? { location: values.location.trim(), locationSource: 'manual' } : {}) });
        }
        update(next.moments, { title: values.title.trim(), body: values.body.trim(), date: values.date, category: values.category, mood: values.mood, weather: values.weather, location: values.location.trim(), photos: attachments.map((photo) => photo.src), liked: next.moments.find((m) => m.id === id)?.liked || false });
      } else if (type === 'photo') {
        if (id) {
          const existing = next.photos.find((photo) => photo.id === id);
          update(next.photos, { title: values.title.trim(), date: values.date, category: values.category, location: values.location.trim(), ...(existing.date !== values.date ? { dateSource: 'manual' } : {}), ...(existing.location !== values.location.trim() ? { locationSource: 'manual' } : {}), ...(pendingLiveVideo ? { liveVideo: pendingLiveVideo } : {}) });
        } else attachments.forEach((photo, index) => next.photos.unshift({ ...photo, title: `${values.title.trim()}${attachments.length > 1 ? ` · ${index + 1}` : ''}`.slice(0, 100), date: form.elements.date.dataset.userEdited === 'true' || photo.dateSource === 'manual' ? values.date : photo.date, ...(form.elements.date.dataset.userEdited === 'true' ? { dateSource: 'manual' } : {}), category: values.category, ...(values.location.trim() ? { location: values.location.trim(), locationSource: 'manual' } : {}) }));
      } else if (type === 'anniversary') update(next.anniversaries, { title: values.title.trim(), date: values.date, repeat: values.repeat, emoji: values.emoji });
      else if (type === 'wish') update(next.wishes, { title: values.title.trim(), done: next.wishes.find((wish) => wish.id === id)?.done || false });
      else {
        const linkedStart = next.anniversaries.find((event) => event.id === 'anniversary-0426' && event.date === next.profile.startDate);
        if (linkedStart) linkedStart.date = values.startDate;
        next.profile = { nameA: values.nameA.trim(), nameB: values.nameB.trim(), startDate: values.startDate, subtitle: values.subtitle.trim() };
      }
    }, type === 'settings' ? '小窝已经换上我们的样子了' : '已好好收藏，回忆又多了一页');
    $('#editor-dialog').close();
    dialogContext = null;
  } catch (error) { if (form.isConnected) $('#form-error').textContent = error.message; else toast(error.message); }
  finally { submit.disabled = false; }
}

function showConfirm(title, description, acceptLabel = '确认删除') {
  const dialog = $('#confirm-dialog');
  dialog.innerHTML = `<h2 id="confirm-title">${esc(title)}</h2><p>${esc(description)}</p><div class="dialog-footer"><button class="button secondary" value="cancel">再想想</button><button class="button danger-button" value="accept">${esc(acceptLabel)}</button></div>`;
  dialog.returnValue = '';
  return new Promise((resolve) => {
    const close = () => { dialog.removeEventListener('close', close); dialog.onclick = null; resolve(dialog.returnValue === 'accept'); };
    dialog.addEventListener('close', close);
    dialog.onclick = (event) => { const button = event.target.closest('button[value]'); if (button) dialog.close(button.value); };
    dialog.showModal();
  });
}

function openLightbox(sources, index = 0, photoIds = []) {
  lightboxSources = sources;
  lightboxPhotoIds = photoIds;
  lightboxIndex = index;
  drawLightbox();
  if (!$('#lightbox-dialog').open) $('#lightbox-dialog').showModal();
}
function drawLightbox() {
  $('#lightbox-dialog video')?.pause();
  const src = lightboxSources[lightboxIndex];
  if (!src) { $('#lightbox-dialog').close(); return; }
  const selectedId = lightboxPhotoIds[lightboxIndex];
  const photo = selectedId ? state.photos.find((item) => item.id === selectedId) : photoFor(src);
  const moment = state.moments.find((m) => m.photos.includes(src));
  const title = photo?.title || moment?.title || '我们的照片';
  $('#lightbox-dialog').innerHTML = `<div class="lightbox-bar"><span class="field-hint">${lightboxIndex + 1} / ${lightboxSources.length} · ${photo?.liveVideo ? '会动的回忆' : '定格的心动'}</span>${iconButton('close-lightbox', 'close', '关闭照片预览')}</div><div class="lightbox-stage">${lightboxSources.length > 1 ? `<button class="lightbox-prev" data-action="previous-photo" aria-label="上一张照片">${icon('left', 20)}</button>` : ''}<img class="lightbox-still" src="${esc(src)}" alt="${esc(title)}">${photo?.liveVideo ? `<video class="live-video" src="${esc(photo.liveVideo)}" poster="${esc(src)}" preload="none" muted playsinline controls hidden aria-label="${esc(title)}的 Live 动态"></video><button class="live-play-control" data-action="toggle-live" aria-pressed="false">${icon('play', 17)}<span>播放 LIVE</span></button>` : ''}${lightboxSources.length > 1 ? `<button class="lightbox-next" data-action="next-photo" aria-label="下一张照片">${icon('right', 20)}</button>` : ''}</div><div class="lightbox-caption"><div><h2>${esc(title)}</h2><p>${photo ? `${formatDate(photo.date)} · ${esc(photo.category)}` : '我们的生活碎片'}${photo?.liveVideo ? ' · 照片和那一刻的动态，都留在这里' : ''}</p></div><div class="card-actions">${photo ? `<button class="button soft lightbox-action-button" data-action="photo-to-moment" data-id="${esc(photo.id)}">${icon('edit', 14)}用这张照片写 Moment</button>` + iconButton('edit-photo', 'edit', '编辑照片信息', photo.id) + iconButton('delete-photo', 'trash', '删除这张照片', photo.id) : ''}<a class="icon-button" href="${esc(src)}" download="恋恋日记-${photo?.date || todayISO()}.webp" aria-label="保存这张照片" title="保存这张照片">${icon('download', 17)}</a></div></div>${photo ? renderPhotoMetadata(photo, icon) : ''}`;
  $('#lightbox-dialog video')?.addEventListener('ended', stopLive);
}
function stopLive() {
  const video = $('#lightbox-dialog video');
  if (!video) return;
  video.pause();
  video.hidden = true;
  $('.lightbox-still').hidden = false;
  const button = $('.live-play-control');
  button.setAttribute('aria-pressed', 'false');
  $('span', button).textContent = '重播 LIVE';
}
async function toggleLive() {
  const video = $('#lightbox-dialog video');
  if (!video) return;
  if (!video.hidden) { stopLive(); return; }
  video.hidden = false;
  $('.lightbox-still').hidden = true;
  video.currentTime = 0;
  try {
    await video.play();
    const button = $('.live-play-control');
    button.setAttribute('aria-pressed', 'true');
    $('span', button).textContent = '回到照片';
  } catch { stopLive(); toast('暂时没能播放这段 Live，请重试或重新上传短片。'); }
}
function movePhoto(delta) {
  lightboxIndex = (lightboxIndex + delta + lightboxSources.length) % lightboxSources.length;
  drawLightbox();
}
async function downloadBackup() {
  toast('正在把照片与 Live 动态一起装进备份，请稍等…');
  const copy = structuredClone(state);
  const sources = new Set(copy.photos.flatMap((photo) => [photo.src, photo.thumbnail, photo.liveVideo].filter(Boolean)));
  copy.moments.forEach((moment) => moment.photos.forEach((src) => sources.add(src)));
  const embedded = new Map();
  for (const src of sources) {
    if (src.startsWith('data:')) { embedded.set(src, src); continue; }
    const response = await fetch(src, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('有一份照片或短片暂时无法读取，备份没有生成。请恢复连接后重试。');
    const blob = await response.blob();
    const encoded = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('媒体读取失败，备份尚未完成。'));
      reader.readAsDataURL(blob);
    });
    embedded.set(src, encoded);
  }
  copy.photos.forEach((photo) => { photo.src = embedded.get(photo.src); if (photo.thumbnail) photo.thumbnail = embedded.get(photo.thumbnail); if (photo.liveVideo) photo.liveVideo = embedded.get(photo.liveVideo); });
  copy.moments.forEach((moment) => { moment.photos = moment.photos.map((src) => embedded.get(src)); });
  const blob = exportBackup(copy);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `恋恋日记_完整备份_${todayISO().replaceAll('-', '')}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('备份已导出，记得放在安心的地方');
}

async function handleAction(button) {
  const { action, id } = button.dataset;
  if (action.startsWith('admin-')) { await handleAdminAction(button); return; }
  if (action === 'new-moment') openEditor('moment');
  else if (action === 'new-anniversary') openEditor('anniversary');
  else if (action === 'new-photo') openEditor('photo');
  else if (action === 'new-wish') openEditor('wish');
  else if (action === 'photo-to-moment') momentFromPhotos([id]);
  else if (action === 'selection-to-moment') momentFromPhotos([...selectedPhotoIds]);
  else if (action === 'select-photo') {
    if (selectedPhotoIds.has(id)) selectedPhotoIds.delete(id);
    else if (selectedPhotoIds.size >= 12) { toast('一段回忆最多放 12 张照片，可以分成几页来写'); return; }
    else selectedPhotoIds.add(id);
    updateAlbumCollection();
  } else if (action === 'clear-photo-selection') { selectedPhotoIds.clear(); updateAlbumCollection(); }
  else if (action === 'album-select-mode') { viewOptions.album.selecting = !viewOptions.album.selecting; updateAlbumCollection(true); }
  else if (action === 'album-clear') { const selecting = viewOptions.album.selecting; viewOptions.album = { ...albumDefaults(), selecting }; render(); }
  else if (action === 'album-view') { viewOptions.album.view = button.dataset.view; updateAlbumCollection(true); }
  else if (action === 'album-place') { viewOptions.album.location = button.dataset.location; viewOptions.album.limit = 72; updateAlbumCollection(true); }
  else if (action === 'album-live-only') { viewOptions.album.liveOnly = !viewOptions.album.liveOnly; viewOptions.album.limit = 72; updateAlbumCollection(true); }
  else if (action === 'album-more') { viewOptions.album.limit += 72; updateAlbumCollection(); }
  else if (action === 'settings') openEditor('settings');
  else if (action.startsWith('edit-')) { $('#lightbox-dialog').close(); openEditor(action.slice(5), id); }
  else if (action === 'close-editor') { $('#editor-dialog').close(); dialogContext = null; }
  else if (action === 'close-lightbox') $('#lightbox-dialog').close();
  else if (action === 'toggle-live') await toggleLive();
  else if (action === 'preview-celebration') openCelebration(state, button.dataset.theme);
  else if (action === 'refresh-shared') await refreshShared(false);
  else if (action === 'logout') {
    await mutationQueue;
    const current = await getSession();
    const response = await fetch('./api/logout', { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': current.csrfToken } });
    if (!response.ok) throw new Error('暂时没能锁上小窝，请再试一次。');
    state = null;
    $('#main').replaceChildren();
    location.replace('./login.html');
  }
  else if (action === 'open-photo') {
    const photos = route === 'album' ? filtered(state.photos) : state.photos;
    const index = photos.findIndex((photo) => photo.id === id);
    if (index >= 0) openLightbox(photos.map((photo) => photo.src), index, photos.map((photo) => photo.id));
  } else if (action === 'moment-photos') {
    const moment = state.moments.find((m) => m.id === id);
    if (moment?.photos.length) openLightbox(moment.photos, Number(button.dataset.index || 0));
  } else if (action === 'next-photo') movePhoto(1);
  else if (action === 'previous-photo') movePhoto(-1);
  else if (action === 'like-moment') {
    await commit((next) => { const moment = next.moments.find((m) => m.id === id); if (moment) moment.liked = !moment.liked; });
  } else if (action === 'toggle-wish') {
    await commit((next) => { const wish = next.wishes.find((w) => w.id === id); if (wish) wish.done = !wish.done; }, '心愿清单已更新');
  } else if (action.startsWith('delete-')) {
    const type = action.slice(7);
    const listName = { moment: 'moments', anniversary: 'anniversaries', wish: 'wishes', photo: 'photos' }[type];
    if (!listName) return;
    const item = state[listName].find((entry) => entry.id === id);
    if (!item) return;
    const description = type === 'photo' ? '这张照片会从相册和相关生活碎片中移除。电脑里的原图会保留。' : type === 'moment' ? '这条生活碎片将被删除，已经收藏进相册的照片会保留。' : '这条记录将被删除。想留住它的话，可以先导出完整备份。';
    if (await showConfirm(`确定要删除「${item.title}」吗？`, description)) {
      await commit((next) => {
        next[listName] = next[listName].filter((entry) => entry.id !== id);
        if (type === 'photo' && !next.photos.some((photo) => photo.src === item.src)) next.moments.forEach((moment) => { moment.photos = moment.photos.filter((src) => src !== item.src); });
      }, '记录已删除');
      if (type === 'photo') $('#lightbox-dialog').close();
    }
  } else if (action === 'filter') {
    viewOptions[route].category = button.dataset.category;
    document.querySelectorAll('.filter').forEach((filter) => { const active = filter.dataset.category === button.dataset.category; filter.classList.toggle('active', active); filter.setAttribute('aria-pressed', active); });
    $('#collection').innerHTML = collection();
  } else if (action === 'moment-view') {
    viewOptions.moments.view = button.dataset.view;
    updateMomentCollection();
  } else if (action === 'favorites-filter') {
    viewOptions.moments.favorites = !viewOptions.moments.favorites;
    updateMomentCollection();
  } else if (action === 'jump-month') {
    document.getElementById(button.dataset.month)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
  } else if (action === 'random-memory') {
    const items = filtered(state.moments);
    if (!items.length) { toast('这一页还空着，先记下一刻吧'); return; }
    const moment = items[Math.floor(Math.random() * items.length)];
    const card = document.getElementById(`moment-${moment.id}`);
    card.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
    card.classList.remove('memory-highlight');
    requestAnimationFrame(() => card.classList.add('memory-highlight'));
    setTimeout(() => card.classList.remove('memory-highlight'), 2200);
    toast(`翻到了 ${formatDate(moment.date)} 的回忆`);
  } else if (action === 'toggle-body') {
    const expanded = !expandedMoments.has(id);
    if (expanded) expandedMoments.add(id); else expandedMoments.delete(id);
    const card = button.closest('.moment-card');
    $('.moment-body', card).classList.toggle('collapsed', !expanded);
    button.setAttribute('aria-expanded', expanded);
    button.textContent = expanded ? '收起全文' : '展开这段回忆';
  } else if (action === 'move-upload') {
    const index = Number(button.dataset.index);
    const next = index + Number(button.dataset.delta);
    if (next >= 0 && next < pendingPhotos.length) { [pendingPhotos[index], pendingPhotos[next]] = [pendingPhotos[next], pendingPhotos[index]]; renderPreviews(); }
  } else if (action === 'writing-prompt') {
    const prompts = ['今天最想和你记住的小事是：', '你说了一句话，我想把它记下来：', '今天想对你说：'];
    const body = $('#editor-form [name=body]');
    body.value += `${body.value ? '\n\n' : ''}${prompts[Number(button.dataset.index)]}`;
    body.value = body.value.slice(0, 10000);
    body.focus();
    body.setSelectionRange(body.value.length, body.value.length);
    $('#body-count').textContent = `${body.value.length} / 10000`;
  } else if (action === 'remove-upload') { pendingPhotos.splice(Number(button.dataset.index), 1); renderPreviews(); }
  else if (action === 'toggle-library') { const picker = $('#library-picker'); picker.hidden = !picker.hidden; if (!picker.hidden) renderLibrary(); }
  else if (action === 'pick-library') {
    const photo = state.photos.find((p) => p.id === id);
    if (!photo) return;
    const index = pendingPhotos.findIndex((p) => p.src === photo.src);
    if (index >= 0) pendingPhotos.splice(index, 1);
    else if (pendingPhotos.length >= 12) { toast('这一条记录最多放 12 张照片'); return; }
    else pendingPhotos.push(photo);
    renderPreviews();
  } else if (action === 'export') { button.disabled = true; try { await downloadBackup(); } finally { button.disabled = false; } }
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (state && button && !button.disabled) handleAction(button).catch(handleFailure);
});
document.addEventListener('submit', (event) => { if (event.target.id === 'editor-form') submitEditor(event); });
document.addEventListener('input', (event) => {
  if (event.target.name === 'admin-search' && route === 'admin') {
    const cursor = event.target.selectionStart; adminOptions.search = event.target.value; adminOptions.limit = 80; adminSelection.clear(); render();
    const input = $('[name=admin-search]'); input.focus(); if (cursor !== null) input.setSelectionRange(cursor,cursor);
  }
  if (event.target.name === 'search' && viewOptions[route]) { viewOptions[route].search = event.target.value; $('#collection').innerHTML = collection(); }
  if (event.target.name === 'body' && $('#body-count')) $('#body-count').textContent = `${event.target.value.length} / 10000`;
});
document.addEventListener('change', async (event) => {
  if (route === 'admin' && session?.user.username === 'admin') {
    if (event.target.dataset.adminSelect) { const id = event.target.dataset.adminSelect; if (event.target.checked) adminSelection.add(id); else adminSelection.delete(id); render(); return; }
    const field = event.target.name?.replace(/^admin-/, '');
    if (['author','category','from','to','favorites'].includes(field)) { adminOptions[field] = field === 'favorites' ? event.target.checked : event.target.value; adminOptions.limit = 80; adminSelection.clear(); render(); return; }
  }
  if (event.target.name === 'date' && event.target.closest('#editor-form')) event.target.dataset.userEdited = 'true';
  const albumFields = { 'album-year': 'year', 'album-location': 'location', 'album-from': 'from', 'album-to': 'to', 'album-sort': 'sort' };
  if (albumFields[event.target.name]) {
    viewOptions.album[albumFields[event.target.name]] = event.target.value;
    viewOptions.album.limit = 72;
    updateAlbumCollection();
  } else if (event.target.name === 'moment-year' || event.target.name === 'moment-order') {
    viewOptions.moments[event.target.name === 'moment-year' ? 'year' : 'order'] = event.target.value;
    updateMomentCollection();
  } else if (event.target.id === 'photo-files') await addUploads(event.target);
  else if (event.target.id === 'live-video-file') await attachLive(event.target);
  else if (event.target.id === 'import-file' && event.target.files[0]) {
    const input = event.target;
    input.disabled = true;
    try {
      const backup = await importBackup(input.files[0]);
      if (await showConfirm('用这份备份，恢复我们的日记？', `将替换当前记录，恢复 ${backup.moments.length} 条生活碎片、${backup.photos.length} 张照片、${backup.anniversaries.length} 个纪念日和 ${backup.wishes.length} 个心愿。建议先导出当前备份。`, '确认恢复')) {
        await commit((next) => { Object.assign(next, backup); }, '回忆已经完整回到小窝了');
        $('#editor-dialog').close();
        dialogContext = null;
      }
    } catch (error) { $('#form-error').textContent = error.message; }
    finally { input.disabled = false; input.value = ''; }
  }
});
document.addEventListener('keydown', (event) => {
  if (!$('#lightbox-dialog').open || $('#confirm-dialog').open) return;
  if (event.key === 'ArrowRight') { event.preventDefault(); movePhoto(1); }
  if (event.key === 'ArrowLeft') { event.preventDefault(); movePhoto(-1); }
});
$('#editor-dialog').addEventListener('close', () => { dialogContext = null; });
$('#lightbox-dialog').addEventListener('close', () => $('#lightbox-dialog video')?.pause());
window.addEventListener('hashchange', navigate);
window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
let refreshing = false;
async function refreshShared(quiet = true) {
  if (!state || refreshing || activeSaves || document.querySelector('dialog[open]')) return;
  refreshing = true;
  const task = mutationQueue.then(async () => {
    if (!state || document.querySelector('dialog[open]')) return;
    const latest = await loadState(state);
    if (JSON.stringify(latest) !== JSON.stringify(state)) { state = latest; stateGeneration++; render(); if (!quiet) toast('已经翻到两个人最新的这一页'); }
    else if (!quiet) toast('已经是两个人最新的记录了');
  });
  mutationQueue = task.catch(() => {});
  try { await task; }
  catch (error) { if (!quiet || error.code === 'AUTH_REQUIRED') handleFailure(error); }
  finally { refreshing = false; }
}
window.addEventListener('focus', () => refreshShared());
setInterval(() => { if (!document.hidden) refreshShared(); }, 30_000);
let lastDay = todayISO();
setInterval(() => { const day = todayISO(); if (day !== lastDay) { lastDay = day; render(); } }, 30_000);

async function init() {
  $('.settings-button').innerHTML = icon('settings', 19);
  $('[data-action=logout]').innerHTML = icon('lock', 17);
  try {
    session = await getSession();
    $('#session-user').textContent = session.user.username;
    $('.admin-link').hidden = session.user.username !== 'admin';
    const response = await fetch('./assets/photos/manifest.json');
    if (response.status === 401) { location.replace('./login.html'); return; }
    if (!response.ok && response.status !== 404) throw new Error('照片目录暂时无法读取，请确认本地服务已启动。');
    const photos = response.status === 404 ? [] : await response.json();
    thumbnailMap = new Map(photos.filter((p) => p.thumbnail).map((p) => [p.src, p.thumbnail]));
    const example = (id, photoIds, title, body, category) => {
      const selected = photoIds.map((photoId) => photos.find((photo) => photo.id === photoId)).filter(Boolean);
      return { id, title, body, category, date: selected[0]?.date || todayISO(), photos: selected.map((photo) => photo.src), liked: false };
    };
    state = await loadState({ version: 1,
      profile: { nameA: 'wwb', nameB: 'wsy', startDate: '2023-04-26', subtitle: '这里收藏着我们的生活碎片、心动瞬间，和每一个值得纪念的日子。慢慢走，慢慢记录，一起把故事写长。' },
      photos,
      moments: [
        example('sample-1', ['photo-11', 'photo-12'], '和你一起，普通的日子也可爱', '没有特别的安排，只是一起走走。\n想把这样的日常，也认真地收藏起来。', '日常'),
        example('sample-2', ['photo-10', 'photo-15'], '今天的快乐，是一起好好吃饭', '好吃的要分你一半，开心也是。\n下一顿，也想和你一起。', '美食'),
        example('sample-3', ['photo-01', 'photo-07', 'photo-09'], '把我们，装进同一张风景里', '镜头里有风景，也有最喜欢的人。\n照片会替我们记得，这一天的好天气。', '旅行'),
        example('sample-4', ['photo-08', 'photo-04'], '今天的浪漫，留给傍晚', '慢一点，再慢一点。\n和你一起，把这一刻变成以后会想起的画面。', '约会'),
      ],
      anniversaries: [
        { id: 'anniversary-0426', title: '我们的恋爱纪念日', date: '2023-04-26', repeat: 'yearly', emoji: '♡' },
        { id: 'birthday-girl', title: '她的生日', date: '2026-12-12', repeat: 'yearly', emoji: '🎂' },
        { id: 'birthday-boy', title: '他的生日', date: '2026-06-13', repeat: 'yearly', emoji: '🎂' },
      ],
      wishes: [
        { id: 'wish-1', title: '一起去看一次海边的日落', done: false },
        { id: 'wish-2', title: '拍一本只属于我们的旅行相册', done: false },
        { id: 'wish-3', title: '一起做一顿像样的晚餐', done: false },
        { id: 'wish-4', title: '找个好天气，去公园散步', done: true },
        { id: 'wish-5', title: '给一年后的我们写一封信', done: false },
        { id: 'wish-6', title: '拥有一个记录我们的小网站', done: true },
      ],
    });
    const liveAdditions = state.photos.filter((photo) => !photo.liveVideo && photos.some((original) => original.id === photo.id && original.src === photo.src && original.liveVideo));
    if (liveAdditions.length) {
      await commit((next) => { next.photos.forEach((photo) => { const original = photos.find((p) => p.id === photo.id && p.src === photo.src); if (original?.liveVideo && !photo.liveVideo) photo.liveVideo = original.liveVideo; }); }, '', false);
    }
    navigate();
  } catch (error) {
    if (error.code === 'AUTH_REQUIRED') { location.replace('./login.html'); return; }
    $('#main').innerHTML = `<div class="fatal-state"><h1>日记还差一步才能打开</h1><p>${esc(error.message)}</p><button class="button primary" id="retry-load">再试一次</button></div>`;
    $('#retry-load').onclick = init;
  }
}
init();
