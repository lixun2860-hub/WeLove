import {createServer} from 'node:http';
import {readFile,stat,realpath} from 'node:fs/promises';
import {resolve,relative,extname,sep} from 'node:path';
const root=await realpath(new URL('../dist-pages/',import.meta.url));
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.json':'application/json','.txt':'text/plain','.bin':'application/octet-stream'};
const port=Number(process.env.PORT||4174);
createServer(async(req,res)=>{try{let path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);if(path.startsWith('/WeLove/'))path=path.slice(7);if(path.endsWith('/'))path+='index.html';const file=await realpath(resolve(root,'.'+path)),rel=relative(root,file);if(rel==='..'||rel.startsWith('..'+sep)||(await stat(file)).isDirectory())throw new Error();const bytes=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(req.method==='HEAD'?undefined:bytes);}catch{res.writeHead(404);res.end('Not found');}}).listen(port,'127.0.0.1',()=>console.log(`WeLove 静态版：http://127.0.0.1:${port}/WeLove/`));
