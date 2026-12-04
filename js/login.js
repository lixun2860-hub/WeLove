const form = document.querySelector('#login-form');
const error = document.querySelector('#login-error');
const password = document.querySelector('#password');
const toggle = document.querySelector('#toggle-password');
toggle.addEventListener('click', () => {
  const visible = password.type === 'password';
  password.type = visible ? 'text' : 'password';
  toggle.setAttribute('aria-label', visible ? '隐藏密码' : '显示密码');
  toggle.setAttribute('aria-pressed', String(visible));
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  error.textContent = '';
  button.querySelector('span').textContent = '正在打开我们的小窝…';
  try {
    const response = await fetch('./api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: form.elements.username.value.trim().toLowerCase(), password: password.value }) });
    const result = await response.json();
    if (!response.ok) throw new Error(response.status === 429 ? '刚才试了太多次，请稍后再来敲门。' : response.status === 401 ? '账号或暗号不对，再想想我们的小约定。' : result.error || result.message || '暂时没能打开小窝，请稍后重试。');
    password.value = '';
    location.replace('./');
  } catch (failure) { error.textContent = failure.message === 'Failed to fetch' ? '暂时连接不到小窝，请确认本地服务已启动。' : failure.message; }
  finally { button.disabled = false; button.querySelector('span').textContent = '打开我们的小窝'; }
});
fetch('./api/session', { credentials: 'same-origin', cache: 'no-store' }).then((response) => { if (response.ok) location.replace('./'); }).catch(() => {});
