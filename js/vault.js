import {decode,encode,importKey,open,derive} from './crypto.js';
let config;
export async function unlock(username,password,secret) {
  if (!['wwb','wsy','admin'].includes(username)) throw new Error('账号或暗号不对，再想想我们的小约定。');
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new Error('请先使用专属链接，或粘贴链接中的 43 位钥匙。');
  const meta=await (await fetch('./vault.json',{cache:'no-store'})).json();
  const raw=await derive(password,secret,meta.salt);
  try {
    const key=await importKey(raw);
    const response=await fetch('./vault/index.bin'); if(!response.ok) throw new Error();
    await open(key,await response.arrayBuffer());
  } catch {throw new Error('暗号或专属钥匙不正确，无法解密回忆。');}
  sessionStorage.setItem('welove-session',JSON.stringify({username,raw:encode(raw)}));
}
export async function session() {
  let data; try { data=JSON.parse(sessionStorage.getItem('welove-session')); }catch{}
  if (!data || !['wwb','wsy','admin'].includes(data.username)) throw Object.assign(new Error('请先解锁小窝。'),{code:'AUTH_REQUIRED'});
  if(!config) {
    const key=await importKey(decode(data.raw));
    const response=await fetch('./vault/index.bin'); if(!response.ok)throw new Error('回忆暂时无法下载，请检查网络。');
    const bundle=JSON.parse(new TextDecoder().decode(await open(key,await response.arrayBuffer())));
    config={key,raw:data.raw,...bundle};
    if(!('serviceWorker' in navigator))throw new Error('请使用支持 Service Worker 的现代浏览器，并通过 HTTPS 打开。');
    const send=(worker)=>worker?.postMessage({type:'unlock',raw:config.raw,media:config.media});
    navigator.serviceWorker.addEventListener('message',event=>{if(event.data?.type==='need-key' && config)event.ports[0]?.postMessage({raw:config.raw,media:config.media});});
    await navigator.serviceWorker.register('./sw.js',{type:'module'});
    await navigator.serviceWorker.ready;
    if(!navigator.serviceWorker.controller) await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
    await new Promise(resolve=>{const channel=new MessageChannel();channel.port1.onmessage=resolve;navigator.serviceWorker.controller.postMessage({type:'unlock',raw:config.raw,media:config.media},[channel.port2]);});
  }
  return {user:{username:data.username},csrfToken:'static',config};
}
export async function logout() {
  sessionStorage.removeItem('welove-session');config=null;
  navigator.serviceWorker.controller?.postMessage({type:'lock'});
}
