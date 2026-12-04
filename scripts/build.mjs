import { copyFile, lstat, mkdir, readdir, realpath, rm, writeFile, readFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const output = resolve(root, 'dist');
const siteFiles = ['index.html', 'login.html', 'login.css', 'styles.css', 'favicon.svg', 'js', 'assets'];
const runtimeFiles = ['server', 'scripts/serve.mjs', 'scripts/init-accounts.mjs', 'scripts/convert-media.py', 'scripts/photo_metadata.py', 'scripts/restore-archive.mjs', 'scripts/restore-archive.py', 'requirements-media.txt'];
const allowed = new Set(['.html','.css','.js','.mjs','.json','.svg','.webp','.jpg','.jpeg','.png','.avif','.gif','.ico','.woff','.woff2','.mp4','.webm','.mp3','.py','.txt']);
const within = (parent, path) => {
  const child = relative(parent, path);
  return child && !isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`);
};
async function inspect(source) {
  const info = await lstat(source);
  if (info.isSymbolicLink() || !within(root, await realpath(source))) throw new Error(`拒绝打包符号链接或项目外文件：${source}`);
  return info;
}
for (const entry of [...siteFiles, ...runtimeFiles, 'package.json']) await inspect(resolve(root, entry));
if (dirname(output) !== root || !within(root, output)) throw new Error('输出目录必须是当前项目的 dist。');
try {
  const info = await lstat(output);
  if (!info.isDirectory() || info.isSymbolicLink() || await realpath(output) !== output) throw new Error('dist 不是项目内的普通目录。');
} catch (error) { if (error.code !== 'ENOENT') throw error; }
// The resolved absolute removal target has been verified to be this project's dist.
await rm(output, {recursive:true, force:true});
await mkdir(output);
let count = 0;
let bytes = 0;
async function copy(source, destination) {
  const info = await inspect(source);
  if (!within(output, destination)) throw new Error('拒绝向 dist 以外写入。');
  if (info.isDirectory()) {
    await mkdir(destination, {recursive:true});
    for (const entry of await readdir(source, {withFileTypes:true})) {
      if (entry.name.startsWith('.') || entry.name === '__pycache__') continue;
      await copy(resolve(source, entry.name), resolve(destination, entry.name));
    }
  } else if (info.isFile()) {
    if (!allowed.has(extname(source).toLowerCase())) throw new Error(`不允许打包的文件：${source}`);
    await mkdir(dirname(destination), {recursive:true});
    await copyFile(source, destination);
    count += 1;
    bytes += info.size;
  } else throw new Error('不支持的文件类型。');
}
for (const entry of siteFiles) await copy(resolve(root, entry), resolve(output, 'site', entry));
for (const entry of runtimeFiles) await copy(resolve(root, entry), resolve(output, entry));
const sourcePackage = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const runtimePackage = {name:sourcePackage.name, version:sourcePackage.version, private:true, type:'module', engines:{node:'>=22'},
  scripts:{start:'node scripts/serve.mjs', 'init:accounts':'node scripts/init-accounts.mjs'}};
await writeFile(resolve(output, 'package.json'), JSON.stringify(runtimePackage, null, 2));
await writeFile(resolve(output, 'PRIVATE-SERVER-ONLY.txt'), 'This package MUST run behind the authenticated Node server. Never publish site/ or its photos to a static host or GitHub Pages. Initialize accounts separately and mount a private data volume.\n');
console.log(`已生成私有 Node 服务包 dist：${count + 2} 个文件，素材及运行文件 ${(bytes/1024/1024).toFixed(2)} MB。`);
console.log('本包没有根 index.html，不含账户或共享数据；禁止部署为 GitHub Pages 静态网站。');
