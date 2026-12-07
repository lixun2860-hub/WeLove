import {unlock} from './vault.js';
const form=document.querySelector('#login-form'),error=document.querySelector('#login-error'),password=document.querySelector('#password');
const key=document.createElement('input');key.id='secret-key';key.type='password';key.autocomplete='off';key.placeholder='首次访问请粘贴专属链接或钥匙';key.setAttribute('aria-label','专属钥匙');key.style.cssText='width:100%;padding:12px;border:1px solid #c6d3c6;border-radius:10px;margin-bottom:12px';
form.insertBefore(key,form.firstChild);
const params=new URLSearchParams(location.hash.slice(1));const secret=params.get('key');
if(secret){key.value=secret;history.replaceState(null,'',location.pathname+location.search);}
document.querySelector('.card-description').textContent='凭专属链接与暗号，解密只属于我们的回忆。';
const note=document.createElement('p');note.className='field-hint';note.textContent='加密静态版 · 新增内容保存在当前浏览器，请定期导出加密备份。';form.append(note);
document.querySelector('#toggle-password').onclick=()=>{const visible=password.type==='password';password.type=visible?'text':'password';document.querySelector('#toggle-password').setAttribute('aria-pressed',String(visible));};
form.onsubmit=async event=>{event.preventDefault();const button=form.querySelector('[type=submit]');button.disabled=true;error.textContent='正在解密回忆…';try{let secret=key.value.trim();if(secret.includes('#'))secret=new URLSearchParams(secret.split('#')[1]).get('key')||'';await unlock(form.elements.username.value.trim().toLowerCase(),password.value,secret);password.value='';key.value='';location.replace(form.elements.username.value.trim().toLowerCase() === 'admin' ? './#admin' : './');}catch(e){error.textContent=e.message;}finally{button.disabled=false;}};
