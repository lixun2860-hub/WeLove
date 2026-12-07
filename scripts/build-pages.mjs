import {readFile,writeFile,mkdir,cp,readdir,rm,realpath} from 'node:fs/promises';
import {resolve,relative,extname} from 'node:path';
import {randomBytes,createCipheriv,pbkdf2Sync,randomUUID} from 'node:crypto';
import {validateBackup} from '../js/schema.js';
const root=await realpath(new URL('..',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'));
const uiOnly=process.argv.includes('--ui-only');
const out=resolve(root,'dist-pages');await mkdir(out,{recursive:true});
// Never clean or copy the original private data; output is an allowlist only.
if((await readdir(out)).length){if(await realpath(out)!==resolve(root,'dist-pages'))throw new Error('输出目录不安全');try{await readFile(resolve(out,'.welove-build'));}catch{throw new Error('dist-pages 不是已标记的构建目录，拒绝覆盖。');}if(!uiOnly){await rm(out,{recursive:true});await mkdir(out);}}
const privateFile=resolve(root,'.private/pages-key.json');let credentials;
try{credentials=JSON.parse(await readFile(privateFile,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;if(!process.env.WELOVE_PASSWORD)throw new Error('首次构建请在本机通过 WELOVE_PASSWORD 设置暗号。');credentials={secret:randomBytes(32).toString('base64url'),salt:randomBytes(16).toString('base64'),password:process.env.WELOVE_PASSWORD};await writeFile(privateFile,JSON.stringify(credentials),{mode:0o600});}
if(uiOnly){const meta=JSON.parse(await readFile(resolve(out,'vault.json'),'utf8'));if(meta.salt!==credentials.salt)throw new Error('已发布相册的密钥配置不匹配');await readFile(resolve(out,'vault/index.bin'));}
const key=pbkdf2Sync(`${credentials.secret}:${credentials.password}`,Buffer.from(credentials.salt,'base64'),310000,32,'sha256');
const encrypt=bytes=>{const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);return Buffer.concat([iv,c.update(bytes),c.final(),c.getAuthTag()]);};
for(const file of ['index.html','login.html','login.css','styles.css','favicon.svg','js'])await cp(resolve(root,file),resolve(out,file),{recursive:true});
await mkdir(resolve(out,'assets'),{recursive:true});
for(const file of await readdir(resolve(root,'assets')))if(/\.(css|txt)$/.test(file))await cp(resolve(root,'assets',file),resolve(out,'assets',file));
for(const file of ['crypto.js','db.js','vault.js','store.js','login.js'])await cp(resolve(root,'static',file),resolve(out,'js',file));
await cp(resolve(root,'static/sw.js'),resolve(out,'sw.js'));
const original=JSON.parse(await readFile(resolve(root,'.private/journal.json'),'utf8'));
const state=validateBackup(original.state),sources=new Set();
state.photos.forEach(p=>['src','thumbnail','liveVideo'].forEach(k=>{if(p[k])sources.add(p[k]);}));state.moments.forEach(m=>m.photos.forEach(p=>sources.add(p)));
const media={};await mkdir(resolve(out,'vault'),{recursive:true});let total=0;
if(!uiOnly) for(const src of sources){if(src.startsWith('data:'))continue;const path=resolve(root,src.startsWith('media/')?'.private/'+src:src);const rel=relative(root,path);if(rel.startsWith('..')||rel.startsWith('.private/')&&!src.startsWith('media/'))throw new Error('Invalid source');const bytes=await readFile(path),file=`vault/${randomUUID()}.bin`;await writeFile(resolve(out,file),encrypt(bytes));media[src]={file,type:extname(src)==='.mp4'?'video/mp4':extname(src)==='.webm'?'video/webm':extname(src)==='.jpg'?'image/jpeg':`image/${extname(src).slice(1)}`};total+=bytes.length;}
if(!uiOnly) await writeFile(resolve(out,'vault/index.bin'),encrypt(Buffer.from(JSON.stringify({state,media}))));
if(!uiOnly) await writeFile(resolve(out,'vault.json'),JSON.stringify({version:1,salt:credentials.salt}));
let app=await readFile(resolve(out,'js/app.js'),'utf8');
app=app.replace('getSession, uploadMedia','getSession, uploadMedia, logout');
const start=app.indexOf("    const current = await getSession();",app.indexOf("action === 'logout'"));const end=app.indexOf('    state = null;',start);if(start<0||end<0)throw new Error('logout patch failed');app=app.slice(0,start)+'    await logout();\n'+app.slice(end);
const bstart=app.indexOf('  const copy = structuredClone(state);',app.indexOf('async function downloadBackup'));const bend=app.indexOf('  const url = URL.createObjectURL(blob);',bstart);if(bstart<0||bend<0)throw new Error('backup patch failed');app=app.slice(0,bstart)+'  const blob = await exportBackup(state);\n'+app.slice(bend);
app=app.replace('}.json`;','}.welove`;');
const mstart=app.indexOf("    const response = await fetch('./assets/photos/manifest.json');"),mend=app.indexOf('    thumbnailMap =',mstart);if(mstart<0||mend<0)throw new Error('manifest patch failed');app=app.slice(0,mstart)+'    const photos = [];\n'+app.slice(mend);
app=app.replace(/<section class="settings-section"><h3>两个人，同一本日记<\/h3>[\s\S]*?<\/section><section class="settings-section"><h3>让回忆，多一份安心<\/h3>[\s\S]*?<\/section>/,'<section class="settings-section"><h3>装在这台设备里的小世界</h3><p>当前身份：${esc(session?.user.username || "")}。原有相册以加密文件发布。新增 Moment、照片和修改仅加密保存在当前浏览器，两个人需要导出与导入备份来交换新记录。清理浏览器数据会丢失未备份的新增内容。</p></section><section class="settings-section"><h3>把新回忆，好好带走</h3><p>加密备份包含当前日记和本机新增照片、Live。原有相册继续从网站解密读取。请在相同网站使用同一专属钥匙导入；导入会替换当前日记，请先备份。</p><div class="backup-actions"><button type="button" class="button primary" data-action="export">导出加密备份</button><label class="button secondary backup-import">导入加密备份<input type="file" id="import-file" accept=".welove,application/octet-stream" aria-label="选择加密备份"></label></div></section>');
app=app.replaceAll('HEIC / JPG 和 MOV / MP4','JPG / PNG 和 MP4 / WebM').replaceAll('选择对应的 MOV 或 MP4 短片','选择对应的 MP4 或 WebM 短片').replaceAll('当前服务仅在本机运行。','新增内容只保存在当前浏览器。').replaceAll('两个人的共享记录','当前浏览器的记录').replaceAll('JSON 备份','加密备份').replaceAll('当前共享记录','当前设备记录').replaceAll('image/heic,image/heif,.heic,.heif,.mov,.mp4,video/mp4,video/quicktime','video/webm,.webm,.mp4,video/mp4').replaceAll('.mov,.mp4,video/quicktime,video/mp4','.mp4,.webm,video/mp4,video/webm');
// Existing upload pairing recognises browser-compatible WebM as well.
app=app.replaceAll('mov|mp4','mov|mp4|webm');
await writeFile(resolve(out,'js/app.js'),app);
for(const file of ['index.html','login.html']){let html=await readFile(resolve(out,file),'utf8');html=html.replace('<head>','<head>\n<meta name="robots" content="noindex,nofollow,noarchive">\n<meta name="referrer" content="no-referrer">\n<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; media-src \'self\' data: blob:; connect-src \'self\' data:; worker-src \'self\'; object-src \'none\'; base-uri \'self\'; form-action \'self\'">');await writeFile(resolve(out,file),html);}
await writeFile(resolve(out,'.welove-build'),'encrypted-static-v1');await writeFile(resolve(out,'.nojekyll'),'');await writeFile(resolve(out,'robots.txt'),'User-agent: *\nDisallow: /\n');
await writeFile(resolve(root,'.private/pages-access.txt'),`专属解锁链接（请勿公开）\nhttps://lixun2860-hub.github.io/WeLove/login.html#key=${credentials.secret}\n账号 wwb / wsy / admin，暗号请使用你们约定的密码\n`);
console.log(JSON.stringify({photos:state.photos.length,live:state.photos.filter(p=>p.liveVideo).length,moments:state.moments.length,encryptedFiles:sources.size,uiOnly,MB:(total/1024/1024).toFixed(1)}));
