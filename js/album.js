import { renderSignature } from './authorship.js';
import { formatDate } from './dates.js';

const esc = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const shortDate = (date) => date.replaceAll('-', '.');

export function filterAlbumPhotos(photos, options) {
  const query = options.search.trim().toLowerCase();
  return photos.filter((photo) =>
    (options.category === '全部' || photo.category === options.category)
    && (options.year === '全部' || photo.date.startsWith(options.year))
    && (options.location === '全部' || (options.location === '__unknown' ? !photo.location : photo.location === options.location))
    && (!options.from || photo.date >= options.from)
    && (!options.to || photo.date <= options.to)
    && (!options.liveOnly || photo.liveVideo)
    && (!query || `${photo.title} ${photo.date} ${photo.capturedAt || ''} ${photo.category} ${photo.location || ''}`.toLowerCase().includes(query))
  ).sort((a, b) => {
    const result = `${b.date}T${b.capturedAt?.slice(11, 19) || '00:00:00'}`.localeCompare(`${a.date}T${a.capturedAt?.slice(11, 19) || '00:00:00'}`);
    return options.sort === 'oldest' ? -result : result;
  });
}

function places(photos) {
  const counts = new Map();
  photos.forEach((photo) => { if (photo.location) counts.set(photo.location, (counts.get(photo.location) || 0) + 1); });
  return [...counts].sort((a, b) => b[1] - a[1]);
}

export function renderAlbumControls(state, options, icon) {
  const years = [...new Set(state.photos.map((photo) => photo.date.slice(0, 4)))].sort().reverse();
  const locations = places(state.photos);
  return `<section class="album-discovery" aria-label="按时间和地点找照片"><div class="album-intro-row"><div><span class="album-kicker">PLACES WE KEEP, DAYS WE REMEMBER</span><h2>走过的日子，去过的地方。</h2><p>${state.photos.length} 张照片，跨越 ${years.length} 个年份。每一帧，都有可以回去的时光。</p></div><div class="album-mini-stats"><span>${icon('calendar', 18)}<strong>${years.length}</strong> 个年份</span><span>${icon('pin', 18)}<strong>${locations.length}</strong> 个地点</span><span>${icon('play', 18)}<strong>${state.photos.filter((photo) => photo.liveVideo).length}</strong> 段 Live</span></div></div>${locations.length ? `<div class="album-place-chips"><span>${icon('pin', 14)}记忆的坐标</span>${locations.slice(0, 6).map(([location, count]) => `<button class="place-chip ${options.location === location ? 'active' : ''}" data-action="album-place" data-location="${esc(location)}" aria-pressed="${options.location === location}">${esc(location)}<small>${count}</small></button>`).join('')}</div>` : ''}<div class="album-filter-row"><label class="album-field"><span>年份</span><select name="album-year"><option value="全部">所有年份</option>${years.map((year) => `<option ${options.year === year ? 'selected' : ''} value="${year}">${year} 年</option>`).join('')}</select></label><label class="album-field album-location-field"><span>地点</span><select name="album-location"><option value="全部">所有地点</option><option value="__unknown" ${options.location === '__unknown' ? 'selected' : ''}>未记录地点</option>${locations.map(([location, count]) => `<option value="${esc(location)}" ${options.location === location ? 'selected' : ''}>${esc(location)} · ${count} 张</option>`).join('')}</select></label><label class="album-field"><span>从哪一天</span><input type="date" name="album-from" value="${esc(options.from)}" aria-label="照片开始日期"></label><label class="album-field"><span>到哪一天</span><input type="date" name="album-to" value="${esc(options.to)}" aria-label="照片结束日期"></label><button class="album-reset text-button" data-action="album-clear">清除筛选</button></div><div class="album-options"><div class="view-switch" role="group" aria-label="相册浏览方式"><button class="view-mode ${options.view === 'months' ? 'active' : ''}" data-action="album-view" data-view="months" aria-pressed="${options.view === 'months'}">${icon('calendar', 15)}按月翻阅</button><button class="view-mode ${options.view === 'wall' ? 'active' : ''}" data-action="album-view" data-view="wall" aria-pressed="${options.view === 'wall'}">${icon('grid', 15)}照片墙</button></div><button class="live-only-filter ${options.liveOnly ? 'active' : ''}" data-action="album-live-only" aria-pressed="${options.liveOnly}">${icon('play', 15)}只看 Live</button><label class="compact-select"><select name="album-sort" aria-label="照片排列顺序"><option value="newest" ${options.sort === 'newest' ? 'selected' : ''}>从最近开始</option><option value="oldest" ${options.sort === 'oldest' ? 'selected' : ''}>从最早开始</option></select></label><button class="button ${options.selecting ? 'soft' : 'secondary'} album-select-mode" data-action="album-select-mode" aria-pressed="${options.selecting}">${icon('edit', 15)}${options.selecting ? '完成挑选' : '挑照片写 Moment'}</button></div></section>`;
}

export function renderAlbumCollection(photos, options, selected, helpers) {
  const { icon, photoImage, liveBadge, emptyState } = helpers;
  const selectionBar = options.selecting ? `<div class="album-selection-bar"><div><strong>已挑选 ${selected.size} / 12 张</strong><span>照片自带的日期和地点，会一起带进这段回忆。</span></div><button class="text-button" data-action="clear-photo-selection">清空选择</button><button class="button primary" data-action="selection-to-moment" ${selected.size ? '' : 'disabled'}>${icon('edit', 15)}写下这段回忆</button></div>` : '';
  if (options.from && options.to && options.from > options.to) return selectionBar + emptyState('时间的起点，在终点之后了', '请调整日期范围，开始日期需要早于或等于结束日期。');
  if (!photos.length) return selectionBar + emptyState('这一页，暂时没有找到照片', '试试其他年份、地点或日期，也可以添加新的照片。', 'new-photo', '收藏一张照片');
  const visible = photos.slice(0, options.limit);
  const card = (photo) => `<button class="album-item ${options.selecting ? 'is-selecting' : ''} ${selected.has(photo.id) ? 'is-selected' : ''}" data-action="${options.selecting ? 'select-photo' : 'open-photo'}" data-id="${esc(photo.id)}" aria-label="${options.selecting ? '选择' : '查看'}${esc(photo.title)}"${options.selecting ? ` aria-pressed="${selected.has(photo.id)}"` : ''}>${photoImage(photo.src, photo.title, false, photo.width && photo.height ? `width="${photo.width}" height="${photo.height}"` : '')}${liveBadge(photo.src)}${options.selecting ? `<span class="selection-check" aria-hidden="true">${selected.has(photo.id) ? icon('check', 15) : ''}</span>` : ''}<span class="album-caption">${esc(photo.title)}<small><time datetime="${photo.date}">${shortDate(photo.date)}</time>${photo.location ? ` · ${esc(photo.location)}` : ` · ${esc(photo.category)}`}</small>${renderSignature(photo)}</span></button>`;
  const content = options.view === 'wall' ? `<div class="album-grid">${visible.map(card).join('')}</div>` : (() => {
    const groups = new Map();
    visible.forEach((photo) => { const key = photo.date.slice(0, 7); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(photo); });
    return [...groups].map(([month, group]) => `<section class="album-month"><div class="album-month-heading"><h2>${month.slice(0, 4)} <span>年</span> ${Number(month.slice(5))} <span>月</span></h2><p>${photos.filter((photo) => photo.date.startsWith(month)).length} 张记忆</p></div><div class="album-grid">${group.map(card).join('')}</div></section>`).join('');
  })();
  return `${selectionBar}<p class="results-summary album-results">找到 ${photos.length} 张照片 · 已展示 ${visible.length} 张${options.selecting ? ' · 最多可挑选 12 张' : ''}</p>${content}${photos.length > visible.length ? `<div class="album-load-more"><button class="button secondary" data-action="album-more">继续翻阅 · 还有 ${photos.length - visible.length} 张</button><small>先加载缩略图，打开照片时再查看清晰原图。</small></div>` : '<p class="album-end">♡ 这一页翻完了，故事还在继续。</p>'}`;
}

export function renderPhotoMetadata(photo, icon) {
  const source = { exif: '来自原片拍摄信息', filename: '从原文件名确认日期', manual: '相册日期已手动填写' }[photo.dateSource] || '相册收藏日期';
  let time = photo.capturedAt ? `${formatDate(photo.capturedAt.slice(0, 10))} ${photo.capturedAt.slice(11, 19)}` : formatDate(photo.date);
  const offset = photo.capturedAt?.match(/(Z|[+-]\d{2}:\d{2})$/)?.[1];
  if (photo.capturedAt) time += offset ? ` · UTC${offset === 'Z' ? '+00:00' : offset}` : ' · 原片未记录时区';
  const coordinates = photo.coordinates;
  return `<section class="photo-metadata" aria-label="照片的时间与地点">${renderSignature(photo)}<div>${icon('calendar', 17)}<div><time class="photo-captured-time" datetime="${esc(photo.capturedAt || photo.date)}">${esc(time)}</time><small>${source}</small></div></div><div>${icon('pin', 17)}<div><span class="photo-location-name">${esc(photo.location || (coordinates ? '原片保留了 GPS 坐标' : '原片未记录地点'))}</span>${photo.locationSource === 'offline-nearby' ? '<small>根据原片 GPS 离线匹配的邻近地名，不代表精确拍摄地址。<a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">地名数据：GeoNames · CC BY 4.0</a></small>' : photo.locationSource === 'manual' ? '<small>手动填写的地点；原片坐标保持不变。</small>' : ''}${coordinates ? `<details class="photo-gps"><summary>查看原片坐标</summary><code class="photo-coordinates">${coordinates.latitude.toFixed(6)}, ${coordinates.longitude.toFixed(6)}</code><small>WGS84 · 仅登录后可见，未发送到外部地图服务。</small></details>` : ''}</div></div></section>`;
}
