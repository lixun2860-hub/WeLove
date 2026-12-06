import {read} from './js/db.js';
import {decode,importKey,open} from './js/crypto.js';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('message',event=>{
  if(event.data?.type==='unlock') event.ports[0]?.postMessage('ready');
});
async function getConfig(clientId) {
  // Ask the requesting tab each time: a locked/closed tab never inherits another tab's session.
  const client=await self.clients.get(clientId); if(!client)return null;
  return new Promise(resolve=>{const channel=new MessageChannel();const timer=setTimeout(()=>{channel.port1.close();resolve(null);},3000);channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();resolve(event.data);};client.postMessage({type:'need-key'},[channel.port2]);});
}
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url),base=new URL(self.registration.scope);
  if(url.origin!==base.origin || !url.pathname.startsWith(base.pathname))return;
  const path=url.pathname.slice(base.pathname.length);
  if(!/^(assets\/(photos|live)\/|media\/)/.test(path))return;
  event.respondWith((async()=>{
    const config=await getConfig(event.clientId);if(!config)return new Response('Locked',{status:401});
    try {
      let item=config.media[path],bytes;
      if(item){const r=await fetch(new URL(item.file,self.registration.scope));if(!r.ok)throw new Error();bytes=await r.arrayBuffer();}
      else {item=await read(path);if(!item)return new Response('Missing',{status:404});bytes=item.bytes;}
      const key=await importKey(decode(config.raw));
      const plain=await open(key,bytes);
      const headers={'Content-Type':item.type,'Cache-Control':'no-store','Accept-Ranges':'bytes'};
      const range=event.request.headers.get('range');
      if(range){const m=/^bytes=(\d*)-(\d*)$/.exec(range);let start=0,end=plain.byteLength-1;if(!m||(!m[1]&&!m[2]))return new Response(null,{status:416});if(!m[1])start=Math.max(0,plain.byteLength-Number(m[2]));else{start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]));}if(start>end||start>=plain.byteLength)return new Response(null,{status:416,headers:{'Content-Range':`bytes */${plain.byteLength}`}});headers['Content-Range']=`bytes ${start}-${end}/${plain.byteLength}`;headers['Content-Length']=String(end-start+1);return new Response(event.request.method==='HEAD'?null:plain.slice(start,end+1),{status:206,headers});}
      return new Response(event.request.method==='HEAD'?null:plain,{headers});
    }catch{return new Response('Unable to decrypt',{status:422});}
  })());
});
