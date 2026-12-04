import { todayISO, daysTogether, daysUntil, nextOccurrence, isValidDate } from './dates.js';

const THEMES = {
  anniversary: { date: '2023-04-26', label: '恋爱纪念日', eyebrow: 'ANOTHER YEAR, STILL YOU', icon: 'heart' },
  'girl-birthday': { date: '2000-12-12', label: '她的生日', eyebrow: 'A LITTLE WISH, A LOT OF LOVE', icon: 'cake' },
  'boy-birthday': { date: '2000-06-13', label: '他的生日', eyebrow: 'HERE’S TO YOU, AND ALL YOUR WISHES', icon: 'cake' },
};
const shownInMemory = new Set();
let activeDialog = null;
let disposeActiveDialog = null;
const escapeHTML = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const prettyDate = (date) => date.replaceAll('-', '.');
const heartIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/></svg>';
const cakeIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M5 13h14v8H5Zm-2 8h18M5 13c0 4 4 4 4 0 0 4 6 4 6 0 0 4 4 4 4 0M8 13V9m8 4V9m-4 4V7m0-5c-3 3-2 4 0 4s3-1 0-4Z"/></svg>';
const closeIcon = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>';
const replayIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/></svg>';

function startDate(state) {
  return isValidDate(state?.profile?.startDate) ? state.profile.startDate : '2023-04-26';
}

/** Calendar-only calculations always use the Shanghai date, including in other timezones. */
export function getSpecialOccasions(state, today = todayISO()) {
  return Object.entries(THEMES).map(([theme, config]) => {
    const date = nextOccurrence(config.date, 'yearly', today);
    return { ...config, theme, date, remaining: daysUntil(date, today), years: Number(date.slice(0, 4)) - 2023 };
  }).sort((a, b) => a.remaining - b.remaining);
}

function bouquetArt() {
  return `<svg class="celebration-art celebration-bouquet" viewBox="0 0 320 250" fill="none" aria-hidden="true">
    <ellipse cx="160" cy="227" rx="88" ry="10" fill="#e9e7dc" opacity=".65"/>
    <path d="m116 119 23 98 57-5 18-99-98 6Z" fill="#f1e9db" stroke="#ddcfba" stroke-width="1.2"/>
    <path d="m107 122 34 92 25-22-59-70Z" fill="#faf7ed" stroke="#e0d5c2"/>
    <path d="m218 118-24 96-29-22 53-74Z" fill="#e4eadb" stroke="#cbd5bd"/>
    <path d="m141 209 29-9 24 7-19 16-34-14Z" fill="#d9b5a8"/><path d="m162 205-13 26m27-25 10 24" stroke="#b98e80" stroke-width="3" stroke-linecap="round"/>
    <path d="m159 182-26-96m36 96 15-96m-23 88-2-114m8 114 37-61m-48 60-47-48" stroke="#8b9f78" stroke-width="3" stroke-linecap="round"/>
    <path d="M135 128c-25 4-40-7-40-21 20-5 36 3 40 21Zm48 9c21 0 32-9 33-23-22-1-33 8-33 23ZM153 98c-20-9-27-21-19-34 18 4 25 17 19 34Zm24 12c19-5 28-18 23-31-19 2-29 14-23 31Z" fill="#99ab86"/>
    <g class="celebration-flower"><path d="M126 61c-21-13-32 7-17 19-22 4-15 28 6 26-5 20 21 28 29 9 13 17 33 0 20-17 23-3 19-27-3-28 3-23-23-27-28-6-2-2-5-3-7-3Z" fill="#d9aa9e"/><circle cx="134" cy="90" r="12" fill="#efcebc"/><circle cx="134" cy="90" r="5" fill="#bb936c"/></g>
    <g class="celebration-flower"><path d="M173 43c-20-8-28 8-16 20-19 5-14 25 5 24-3 20 18 25 25 8 13 14 29 0 17-14 21-4 17-24-3-25 1-19-20-24-25-7Z" fill="#f1ddd0"/><circle cx="178" cy="69" r="12" fill="#d6b482"/><circle cx="178" cy="69" r="5" fill="#a28b5c"/></g>
    <g class="celebration-flower"><path d="M199 78c-15-5-24 8-13 18-16 7-9 24 6 21 1 16 20 17 23 2 12 10 25-3 15-13 17-4 13-22-3-21-2-16-20-18-24-2Z" fill="#bdc8a4"/><circle cx="207" cy="101" r="10" fill="#f5e6c5"/><circle cx="207" cy="101" r="4" fill="#bda77a"/></g>
    <path d="m84 74 3 5 6 1-5 4v6l-5-3-5 2 1-6-4-4 6-1 3-4Zm153-20 2 4 5 1-4 3 1 5-4-2-4 2v-5l-3-3 4-1 3-4Z" fill="#c6bd91"/>
    <path d="M235 146c-10-10-18 3-9 11l10 9 9-10c8-8-1-19-10-10Z" fill="#e5c3b5"/>
  </svg>`;
}

function cakeArt() {
  return `<svg class="celebration-art celebration-cake" viewBox="0 0 320 250" fill="none" aria-hidden="true">
    <ellipse cx="160" cy="223" rx="103" ry="12" fill="#e7e7da" opacity=".7"/>
    <path d="M68 213h184" stroke="#adb79b" stroke-width="4" stroke-linecap="round"/>
    <path d="M83 161c0-13 154-13 154 0v46c0 16-154 16-154 0v-46Z" fill="#e5cfbf" stroke="#cfb7a6" stroke-width="1.2"/>
    <path d="M83 164c0-16 154-16 154 0v15c-9 16-24 14-27 1-4 22-28 20-30 2-9 15-27 17-34-1-6 19-27 15-31-3-7 14-25 11-32 0v-14Z" fill="#fff9ea" stroke="#e8dec7"/>
    <path d="M106 118c0-13 108-13 108 0v40c0 14-108 14-108 0v-40Z" fill="#eee5cd" stroke="#d8caaa" stroke-width="1.2"/>
    <ellipse cx="160" cy="119" rx="54" ry="13" fill="#fff9ec" stroke="#e1d6be"/>
    <path d="M106 119v12c4 12 17 11 21 1 3 16 21 17 26 1 7 17 23 14 28-1 5 13 23 14 33-2v-11" fill="#fff9ec"/>
    <path d="M142 112V79m36 33V79m-18 31V67" stroke="#9caf8b" stroke-width="7" stroke-linecap="round"/>
    <path d="m140 86 5 4m-5 7 5 4m31-15 5 4m-5 7 5 4m-23-23 5 4m-5 8 5 4" stroke="#eef1df" stroke-width="2"/>
    <g class="celebration-candle-flames"><path d="M160 45c-13 13-9 22 0 22s13-9 0-22Z" fill="#ddbc7c"/><path d="M142 58c-11 11-7 18 0 18s11-7 0-18Zm36 0c-11 11-7 18 0 18s11-7 0-18Z" fill="#e5c58e"/></g>
    <path d="M123 152c6-9 14-7 15 0l-8 10-7-10Zm71 0c5-9 14-7 15 0l-8 10-7-10Z" fill="#c29682"/>
    <circle cx="103" cy="190" r="4" fill="#f5ebd4"/><circle cx="128" cy="197" r="4" fill="#f5ebd4"/><circle cx="153" cy="200" r="4" fill="#f5ebd4"/><circle cx="178" cy="199" r="4" fill="#f5ebd4"/><circle cx="203" cy="195" r="4" fill="#f5ebd4"/><circle cx="224" cy="187" r="4" fill="#f5ebd4"/>
    <path d="m77 92 3 6 6 1-5 4 1 6-5-3-5 3 1-6-5-4 6-1 3-6Zm162-33 3 5 5 1-4 4 1 6-5-3-5 3 1-6-4-4 5-1 3-5Z" fill="#bdc69e"/>
    <path d="M235 122c-8-8-16 3-8 10l8 8 9-9c7-7-1-16-9-9Z" fill="#d9b3a1"/>
  </svg>`;
}

function eventTitle(event) {
  if (event.theme === 'anniversary') return `${event.years} 周年，还是想牵着你。`;
  return event.theme === 'girl-birthday' ? '愿她每一岁，都被温柔以待。' : '愿他每一岁，都有热爱与晴天。';
}

function seenKey(event, today) { return `our-little-days:celebration:${today}:${event.theme}`; }
function wasShown(event, today) {
  const key = seenKey(event, today);
  if (shownInMemory.has(key)) return true;
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}
function markShown(event, today) {
  const key = seenKey(event, today);
  shownInMemory.add(key);
  try { localStorage.setItem(key, '1'); } catch { /* A blocked localStorage still gets visit-level deduplication. */ }
}

function petalsMarkup() {
  return Array.from({ length: 30 }, (_, index) => {
    const x = (index * 43 + 7) % 101;
    const drift = (index % 2 ? 1 : -1) * (30 + (index * 23) % 85);
    return `<span class="celebration-petal petal-${index % 4}" style="--petal-x:${x}%;--petal-delay:${((index * 7) % 27) / -5}s;--petal-duration:${8 + index % 6}s;--petal-drift:${drift}px;--petal-rotate:${index * 37}deg;--petal-size:${7 + index % 5}px;--petal-static-y:${(index * 19 + 5) % 96}%"></span>`;
  }).join('');
}

/** Explicit previews never consume the automatic greeting for a future special day. */
export function openCelebration(state, theme = 'anniversary', { preview = true } = {}) {
  const resolvedTheme = Object.hasOwn(THEMES, theme) ? theme : 'anniversary';
  const today = todayISO();
  const event = getSpecialOccasions(state, today).find((item) => item.theme === resolvedTheme);
  disposeActiveDialog?.();
  const dialog = document.createElement('dialog');
  const controller = new AbortController();
  const previousFocus = document.activeElement;
  const names = [state?.profile?.nameA || '你', state?.profile?.nameB || '我'].map((name) => escapeHTML(String(name).slice(0, 80))).join(' <span>&amp;</span> ');
  const count = daysTogether(startDate(state), today);
  const isAnniversary = resolvedTheme === 'anniversary';
  dialog.className = `celebration-dialog theme-${resolvedTheme}`;
  dialog.setAttribute('aria-labelledby', 'celebration-title');
  dialog.setAttribute('aria-describedby', 'celebration-message');
  dialog.innerHTML = `<div class="celebration-petals" aria-hidden="true">${petalsMarkup()}</div><article class="celebration-sheet"><button class="celebration-close" type="button" aria-label="关闭庆祝">${closeIcon}</button><div class="celebration-stamp" aria-hidden="true">${heartIcon}</div><p class="celebration-eyebrow">${event.eyebrow}</p><p class="celebration-date">${prettyDate(event.date)} <span>·</span> ${preview ? '专属仪式预览' : '今天值得被好好珍藏'}</p>${isAnniversary ? bouquetArt() : cakeArt()}<div class="celebration-occasion">${isAnniversary ? `${event.years} 周年纪念` : event.label}<span></span></div><h1 id="celebration-title">${eventTitle(event)}</h1><p class="celebration-message" id="celebration-message">${isAnniversary ? '从心动的第一天，到每一个平凡的今天。<br>谢谢你，让日子有了想念，也有了归处。' : '把小小的心愿交给烛光，把大大的偏爱留给你。<br>新的一岁，想陪你去看更多风景，过更多可爱的日常。'}</p><div class="celebration-together"><span>从 ${prettyDate(startDate(state))} 到今天</span><p>我们一起走过了 <strong>${count.toLocaleString('zh-CN')}</strong> 天</p></div><p class="celebration-names">${names}</p><div class="celebration-actions"><button class="celebration-replay" type="button">${replayIcon}再撒一次小美好</button><button class="celebration-keep button primary" type="button" aria-label="收下祝福并关闭庆祝">收下这份小美好</button></div><small class="celebration-footnote">${preview ? '这是一份预览；真正的日子到来时，会为你们自动亮起。' : '这一页的故事，我们慢慢写。'}</small></article>`;
  document.body.append(dialog);
  const cleanup = () => {
    controller.abort();
    dialog.remove();
    if (activeDialog === dialog) { activeDialog = null; disposeActiveDialog = null; }
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
  };
  const close = () => { if (dialog.open) dialog.close(); else cleanup(); };
  disposeActiveDialog = close;
  activeDialog = dialog;
  dialog.addEventListener('close', cleanup, { once: true, signal: controller.signal });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); }, { signal: controller.signal });
  dialog.querySelector('.celebration-close').addEventListener('click', close, { signal: controller.signal });
  dialog.querySelector('.celebration-keep').textContent = '回到我们的小窝';
  dialog.querySelector('.celebration-keep').addEventListener('click', close, { signal: controller.signal });
  dialog.querySelector('.celebration-replay').addEventListener('click', (event) => {
    const petals = dialog.querySelector('.celebration-petals');
    petals.innerHTML = petalsMarkup();
    event.currentTarget.setAttribute('aria-label', '已重新洒下祝福；可以再次播放');
  }, { signal: controller.signal });
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else { dialog.setAttribute('open', ''); dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); }
  dialog.querySelector('.celebration-close').focus({ preventScroll: true });
  return close;
}

/** Call after render; dispose the prior mount before rendering again. Dialogs own their own lifetime. */
export function mountCelebrations(state, { force = false, theme = 'anniversary' } = {}) {
  const main = document.getElementById('main');
  if (!main) return () => {};
  main.querySelector('.celebration-banner')?.remove();
  const controller = new AbortController();
  const today = todayISO();
  const events = getSpecialOccasions(state, today);
  const next = force ? events.find((item) => item.theme === theme) || events.find((item) => item.theme === 'anniversary') : events[0];
  const isHome = !location.hash || location.hash === '#home';
  const isToday = next.remaining === 0;
  const isSoon = next.remaining > 0 && next.remaining <= 7;
  let banner = null;
  let autoTimer = null;
  if (force || isHome || isToday || isSoon) {
    banner = document.createElement('section');
    banner.className = `celebration-banner theme-${next.theme} ${isToday && !force ? 'is-today' : isSoon ? 'is-upcoming' : 'is-next'}`;
    banner.setAttribute('aria-label', force ? '特别日子的庆祝预览' : '我们的下一个特别日子');
    const label = next.theme === 'anniversary' ? `恋爱 ${next.years} 周年` : next.label;
    const title = isToday && !force ? `${label}快乐，把今天过成喜欢的样子。` : next.theme === 'anniversary' ? `下一站，是我们的 ${next.years} 周年。` : `下一份仪式感，留给${next.label}。`;
    banner.innerHTML = `<div class="celebration-banner-icon" aria-hidden="true">${next.icon === 'cake' ? cakeIcon : heartIcon}</div><div class="celebration-banner-copy"><small>${force ? 'SPECIAL DAY PREVIEW' : isToday ? 'TODAY IS OUR DAY' : 'SOMETHING LOVELY IS COMING'}</small><h2>${title}</h2><p>${prettyDate(next.date)} <span>·</span> ${isToday && !force ? '今天是属于我们的特别日子' : `还有 ${next.remaining} 天${isSoon ? '，小小期待正在靠近' : ''}`}</p></div><button class="celebration-banner-button" type="button" aria-haspopup="dialog">${isToday && !force ? '打开今日惊喜' : force ? '打开仪式预览' : '提前看看小惊喜'}</button>`;
    main.prepend(banner);
    banner.querySelector('button').addEventListener('click', () => {
      openCelebration(state, next.theme, { preview: force || !isToday });
      if (isToday && !force) markShown(next, today);
    }, { signal: controller.signal });
  }
  if (force || (isToday && !wasShown(next, today))) {
    autoTimer = setTimeout(() => {
      if (controller.signal.aborted || activeDialog?.open || (!force && document.querySelector('dialog[open]'))) return;
      openCelebration(state, next.theme, { preview: force });
      if (!force) markShown(next, today);
    }, 180);
  }
  return () => {
    controller.abort();
    if (autoTimer !== null) clearTimeout(autoTimer);
    banner?.remove();
  };
}
