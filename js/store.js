import {validateBackup} from './schema.js';
import {session,logout} from './vault.js';
import {read,write,entries} from './db.js';
import {seal,open} from './crypto.js';
export {validateBackup,logout};
export const getSession=session;
export async function saveAdminUndo(moments) {
  const {user,config}=await session();if(user.username!=='admin')throw new Error('请使用小窝管家身份。');
  await write('admin-undo',await seal(config.key,new TextEncoder().encode(JSON.stringify(moments))));
}
export async function readAdminUndo() {
  const {user,config}=await session();if(user.username!=='admin')throw new Error('请使用小窝管家身份。');
  const bytes=await read('admin-undo');return bytes?JSON.parse(new TextDecoder().decode(await open(config.key,bytes))):[];
}
let revision=null;
export async function loadState() {
  const {config}=await session();const saved=await read('state');
  revision=saved?.revision||0;
  return validateBackup(saved?JSON.parse(new TextDecoder().decode(await open(config.key,saved.bytes))):config.state);
}
export async function saveState(state) {
  const clean=validateBackup(state),{config}=await session();
  const bytes=await seal(config.key,new TextEncoder().encode(JSON.stringify(clean)));
  // Compare and write in a single IndexedDB transaction to protect other tabs.
  const {db}=await import('./db.js');const d=await db();
  try{await new Promise((resolve,reject)=>{const t=d.transaction('vault','readwrite'),s=t.objectStore('vault'),r=s.get('state');let conflict=false;r.onsuccess=()=>{if((r.result?.revision||0)!==revision){conflict=true;t.abort();return;}s.put({bytes,revision:revision+1},'state');};t.oncomplete=resolve;t.onabort=()=>reject(conflict?new Error('另一个标签页刚更新了记录，请刷新后再保存。'):t.error);});revision++;}finally{d.close();}
  return clean;
}
export async function uploadMedia(file) {
  const {config}=await session();let blob=file,type=file.type,extension;
  const video=/\.(mp4|webm|mov)$/i.test(file.name)||type.startsWith('video/');
  if(video){if(!['video/mp4','video/webm'].includes(type))throw new Error('静态版请先将 MOV 转成 MP4，再与同名照片配对。');if(file.size>30*1024*1024)throw new Error('短片请控制在 30 MB 内。');extension=type==='video/webm'?'webm':'mp4';}
  else {
    if(file.size>20*1024*1024)throw new Error('照片请控制在 20 MB 内。');
    let image;try{image=await createImageBitmap(file);}catch{throw new Error('浏览器无法读取这张照片，请将 HEIC 导出为 JPG 后重试。');}
    if(image.width*image.height>50000000){image.close();throw new Error('照片尺寸过大，请缩小后再试。');}
    const scale=Math.min(1,1920/Math.max(image.width,image.height)),canvas=document.createElement('canvas');canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale);canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);image.close();
    blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',.88));if(!blob)throw new Error('照片转换失败。');type='image/webp';extension='webp';
  }
  const src=`media/${crypto.randomUUID()}.${extension}`;
  await write(src,{type,bytes:await seal(config.key,await blob.arrayBuffer())});return {src};
}
export async function exportBackup(state) {
  const {config}=await session();
  const records=(await entries()).filter(([id])=>id.startsWith('media/'));
  // The published album remains encrypted on Pages; include only local additions.
  const media=[];
  for(const [id,item]of records){const data=await new Promise(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.readAsDataURL(new Blob([item.bytes]));});media.push([id,{type:item.type,data}]);}
  const bytes=await seal(config.key,new TextEncoder().encode(JSON.stringify({format:'welove-static-v1',state:validateBackup(state),media})));
  return new Blob([new TextEncoder().encode('WELOVE1\n'),bytes],{type:'application/octet-stream'});
}
export async function importBackup(file) {
  if(file.size>512*1024*1024)throw new Error('备份超过 512 MB，请分批整理照片。');
  const bytes=new Uint8Array(await file.arrayBuffer());if(new TextDecoder().decode(bytes.slice(0,8))!=='WELOVE1\n')throw new Error('请选择此静态版导出的 .welove 加密备份。');
  const {config}=await session();let data;try{data=JSON.parse(new TextDecoder().decode(await open(config.key,bytes.slice(8))));}catch{throw new Error('无法解密备份，请使用导出时相同的专属钥匙和暗号。');}
  const state=validateBackup(data.state);if(data.format!=='welove-static-v1'||!Array.isArray(data.media))throw new Error('备份格式不正确。');
  for(const [id,item]of data.media){if(!/^media\/[0-9a-f-]{36}\.(webp|mp4|webm)$/.test(id)||!['image/webp','video/mp4','video/webm'].includes(item.type)||!/^data:application\/octet-stream;base64,/.test(item.data))throw new Error('备份媒体格式不正确。');}
  // Fresh IDs prevent an unconfirmed import from replacing existing local media.
  const replacements=new Map();for(const [id,item]of data.media){const next=`media/${crypto.randomUUID()}.${id.split('.').pop()}`;await write(next,{type:item.type,bytes:await(await fetch(item.data)).arrayBuffer()});replacements.set(id,next);}
  state.photos.forEach(p=>{for(const k of ['src','thumbnail','liveVideo'])if(replacements.has(p[k]))p[k]=replacements.get(p[k]);});state.moments.forEach(m=>m.photos=m.photos.map(src=>replacements.get(src)||src));
  return state;
}
