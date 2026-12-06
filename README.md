# 当前版本：GitHub Pages 加密静态版

默认 `npm run build` / `npm start` 现在使用无后端版本，详见 [PAGES.md](PAGES.md)。下面的私有服务说明作为旧版参考。

# 恋恋日记 · 两个人的小窝

一份只给两个人看的生活手账：专属登录、共同保存的 Moment、时光时间线、照片与 Live Photo、纪念日、生日仪式和心愿清单。当前本地版可用，WeLove 云端部署配置与迁移方式见 [DEPLOYMENT.md](DEPLOYMENT.md)；配置准备不代表网站已经上线。

## 这一版的定制

- 两个登录账号：`wwb`、`wsy`，已按本次要求在本机初始化。密码只以独立盐值的 scrypt 哈希保存在 `.private/accounts.json`，前端和源码不保存初始密码。
- 在一起的时间：**2023 年 4 月 26 日**，当天计第 1 天。
- 恋爱纪念日 **4 月 26 日**、女生生日 **12 月 12 日**、男生生日 **6 月 13 日**。没有提供出生年份，因此不会推断年龄，也不推断哪个账号对应男生或女生。
- 暖白、鼠尾草绿、胶片手账视觉；登录前没有私人照片，登录后才读取日记和媒体。
- 当天自动庆祝，近期预告；普通日子可在纪念日页面预览三套仪式。支持关闭、重播和减少动态效果，没有自动播放声音。
- Moment 支持多图、心情、天气、地点、珍藏、封面排序、年份筛选、年月时间线和随机回忆。
- 两个账号共同维护一份日记；回到页面时检查更新。并发保存采用版本校验，旧窗口不会直接覆盖另一人的新记录。
- 原有浏览器记录只在共享日记尚为空时迁移，保留旧 IndexedDB 原件。初始照片文案仍是示例，可以编辑成你们的真实故事。

## 本地启动

需要 Node.js 22+。主服务没有 npm 第三方依赖。HEIC、照片与 MOV 转码还需要 Python 和媒体工具：

```powershell
cd F:\NewWeb
python -m pip install -r requirements-media.txt
npm start
```

打开 [本地小窝](http://127.0.0.1:4173/)。未登录会先进入登录页。保持服务终端运行，修改源码后刷新即可。

当前机器已经初始化过账号，不要覆盖账户文件。在另一台全新机器首次运行时，先设置初始密码并初始化：

```powershell
$journalPassword = Read-Host '设置两个账号的初始密码' -AsSecureString
$env:JOURNAL_INITIAL_PASSWORD = [Net.NetworkCredential]::new('', $journalPassword).Password
npm run init:accounts
Remove-Item Env:JOURNAL_INITIAL_PASSWORD
Remove-Variable journalPassword
npm start
```

初始化脚本拒绝覆盖已存在的账号文件。服务默认监听 `127.0.0.1:4173`；`HOST`、`PORT`、`PRIVATE_DIR` 可配置。不要同时启动旧版静态服务器。

## Live Photo 怎么用

已为 3 张原有照片配好真实 Live 动态，静态图与短片来自同一组 iPhone 原始文件。相册和时间线中的 `LIVE` 表示可播放；点开后点击「播放 LIVE」，播放结束回到静态照片。也可通过视频控件调整声音。

1. 添加 Moment 或照片时，同时选择同名的静态图和短片，例如 `IMG_1234.HEIC` 与 `IMG_1234.MOV`，程序自动配对，也支持 JPG/WebP 与 MP4。
2. 已有照片可以在照片编辑窗口中单独选择对应的 MOV/MP4 短片，再点击「好好收藏」。

仅选静态图时作为普通照片收藏；短片没有同名静态图时会提示重新选择，不会猜测配对关系。

网页 Live 使用「静态封面 + 浏览器可播放的短片」，不是 Apple 原生 Live Photo 文件的完整复刻。HEIC 转 WebP，MOV 转 H.264 MP4，移除位置等元数据；电脑原文件不改动。兼容性依据见 [MDN 视频格式说明](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Video_codecs)。

图片上传上限 20 MB、视频 80 MB；转换期间显示处理状态。完整 JSON 备份上限 150 MB，单段嵌入 Live 视频上限 30 MB。

## 记录与完整备份

### 新照片导入与时间地点

2026-12-04 已导入本机相册：新增 505 张，连同原有 16 张共 521 张，覆盖 2022-11-25 至 2026-11-16；347 组静态图和原始 MOV 配为 Live。独立的 6 段视频没有擅自配成 Live。

484 张日期来自 EXIF，37 张来自明确的文件名；不使用文件修改时间假装拍摄日。412 张有明确拍摄时区，其余保留拍摄墙钟时间并提示未记录时区。363 张保留 GPS；330 张通过本机离线地名库匹配邻近地点，均标为「附近」，不代表精确拍摄地址。缺失地点留空，原始坐标可在照片详情查看。

地名来自 [GeoNames cities15000](https://download.geonames.org/export/dump/readme.txt)，按 CC BY 4.0 使用，署名见 `assets/geonames-attribution.txt`。坐标没有上传到 GeoNames 或地图服务。WebP 和 Live 视频本身已清除 EXIF/GPS/XMP，时间地点放在需要登录的日记数据里。

时光相册支持按月翻阅、照片墙、年份/日期范围/地点/Live 筛选；先展示 72 张缩略图，再分批继续加载。照片详情可直接写 Moment，也能最多挑选 12 张一起写；默认带入照片日期和地点，跨多天时明确提示采用最早日期，不改变原相册信息，也不自动编写故事。

原图不变，内容 SHA 去重；原有标题、手工填写的地点和 4 条日记均保留。首次导入前的原状态已自动保存到 `.private/backups/before-photo-import-*.json`。再次运行本批次导入不会重复增加现存照片。

正常网页上传也会从原文件提取 EXIF 日期/GPS，再转码；不再先在浏览器里重编码导致元数据丢失。手工改日期或地点会明确标记为手动来源。

`.private/` 保存服务端账户哈希、共享日记和上传媒体，不允许通过网页请求直接读取。

设置中的「下载完整相册包 ZIP」适合大量照片：服务端逐段输出日记资料和所有引用照片/Live，不将数百 MB 放进浏览器内存，也不包含账号文件。支持最多 2 GiB 的包。JSON 备份仍可导出、独立恢复，限 150 MB；本次完整相册请优先使用 ZIP。

ZIP 恢复提供本地离线工具，先检查：

```powershell
node scripts/restore-archive.mjs --archive '你的相册备份.zip' --private-dir .private --dry-run
```

确认恢复前先停止全部日记服务，然后运行：

```powershell
node scripts/restore-archive.mjs --archive '你的相册备份.zip' --private-dir .private --apply --server-stopped
npm start
```

恢复会替换共享日记，保留账号密码、旧媒体文件和原日记快照。JSON 导入在页面内操作，也会先确认；不会改动账号密码。ZIP 不接受在网页 JSON 导入口直接恢复。

请保留私有数据目录的离线备份。只备份代码不能保住日记；删除 `.private/` 会影响账户和上传内容。退出登录不会删除记录。

若保存时提示另一位刚刚更新日记，本次输入仍在编辑窗口，请先复制保留文字，再刷新读取新版本。

## 隐私与上线策略

本版已升级为需要服务端的私有网站。[GitHub Pages 是静态托管，不运行服务端应用](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)，单独加前端密码页无法保护公开照片。因此本版不能直接作为 GitHub Pages 静态网站发布，原 Pages 发布工作流已停用。

云端方案：GitHub 私有仓库管理源码；单实例 Docker 主机负责认证、共享记录和受保护的媒体访问；配置 HTTPS，并将 `.private/` 放在持久化数据卷中定期备份。站点名为 WeLove，域名可以对所有人开放，未登录访客只看到登录页。Render 配置已备好，创建计费资源前需确认套餐，实际地址以平台发布结果为准。

当前采用单 Node 实例管理日记版本和写入队列；不要让多个进程同时写同一个私有目录。重启服务会撤销内存中的登录会话，需要重新登录，已保存的日记和媒体仍会保留。

认证使用服务端随机会话、HttpOnly Cookie、同源与 CSRF 校验、登录失败限流。图片、视频、日记 API 和主应用脚本都要求会话。Cookie 依据见 [MDN 安全 Cookie 配置](https://developer.mozilla.org/en-US/docs/Web/Security/Practical_implementation_guides/Cookies)。本地按要求设置的短密码供先体验；公网开放前建议换成长密码，并正确配置 HTTPS 与 `PUBLIC_ORIGIN`。

真实照片、Live 样例、`.private/`、备份和测试产物默认不进入 Git。服务包会包含受保护素材，不包含账户和运行数据；不要将包内网页与素材单独交给公共静态托管。

## 验证与构建

```powershell
npm test
npm run build
```

构建仅生成本地服务包，不上传、不发布。包也必须通过配套 Node.js 服务访问。

新版隔离检查：`python tests/private_qa.py`。它使用临时私有目录和随机测试密码启动独立服务，检查登录、未授权媒体访问、双账号共享、HEIC/MOV 上传、Live 播放、视频 Range、退出保护和三类节日，不改主 `.private/`。

旧的 `browser_qa.py`、`timeline_qa.py` 保留静态原型检查记录，不适合直接运行在带真实共享数据的主服务上。

## 主要文件

| 路径 | 用途 |
| --- | --- |
| `login.html` / `login.css` / `js/login.js` | 公开登录页，无私人照片 |
| `index.html` / `styles.css` / `assets/*.css` | 登录后的手账与庆祝效果 |
| `js/app.js` / `js/store.js` | 页面交互、共享 API 与旧记录迁移 |
| `js/schema.js` | 前后端共用的校验 |
| `js/celebrations.js` | 上海日期、纪念日和生日仪式 |
| `server/` | 认证、共享日记、媒体转换、受保护访问 |
| `scripts/convert-media.py` | HEIC 等照片转码 |
| `.private/` | 本机私有运行数据，不发布或进入 Git |
| `.qa/` | 隔离测试、报告与截图，不发布 |
