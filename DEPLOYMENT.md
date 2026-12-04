# WeLove 云端部署

当前目标是完整 Node.js 服务，而不是 GitHub Pages 静态站。源码仓库为私有的 [lixun2860-hub/WeLove](https://github.com/lixun2860-hub/WeLove)。站点名使用 WeLove；平台生成的实际 HTTPS 地址须以部署结果为准，不能保证未注册的 `welove.onrender.com` 可用。

## 准备好的方案

- 单实例 Docker：Node.js 22、Python/Pillow/HEIF、FFmpeg，保留现有登录、共享日记和 Live 上传。
- 同源 HTTPS：前端、API、照片都由同一个服务提供；不把登录保护拆成跨站 Cookie。
- 持久化数据盘：挂载 `/var/data`，运行数据为 `/var/data/private`。
- 公网地址从 `PUBLIC_ORIGIN` 或 Render 提供的 `RENDER_EXTERNAL_URL` 读取；生产 Cookie 使用 Secure 和 HttpOnly。
- 首次启动先校验完整备份的 SHA-256，再恢复照片与日记，完成后才启动网站；后续重启保留数据，绝不重新覆盖。

源码及镜像不携带真实照片、Live、账号文件、密码、运行数据或本机 `.qa`。私密数据通过单独的受保护迁移包进入数据盘。迁移包内没有账号文件，云端账号首次初始化使用运行时秘密变量。

## Render 配置草案

`render.yaml` 配置 Web Service、Docker 和 2 GiB 持久化盘。Starter 计算资源与持久盘会产生费用；以创建服务时 Render 显示的套餐和账单为准，配置文件的存在不代表已经开通计费资源。

参考：[Docker](https://render.com/docs/docker)、[持久化磁盘](https://render.com/docs/disks)、[价格](https://render.com/pricing)、[默认环境变量](https://render.com/docs/environment-variables)。

首次部署需要设置：

| 变量 | 内容 |
| --- | --- |
| `JOURNAL_INITIAL_PASSWORD` | 两个账号的初始密码，在托管后台作为秘密变量设置 |
| `JOURNAL_BOOTSTRAP_URL` | 私密 ZIP 的短期 HTTPS 下载地址，不提交到 Git |
| `JOURNAL_BOOTSTRAP_SHA256` | 迁移包 SHA-256，用于完整性校验 |
| `PRIVATE_DIR` | `/var/data/private` |
| `HOST` | `0.0.0.0` |
| `PORT` | 平台提供的端口，配置默认 10000 |
| `NODE_ENV` | `production` |

已存在 `journal.json` 时不会再次下载或覆盖数据；已存在账号文件时不会覆盖密码。初始化秘密值在启动流程中清理，避免传给后续媒体转换子进程。不要把密码或带签名的下载地址放进 Docker ARG、日志、仓库或部署说明。

## 数据迁移

本机现有迁移包：`.private/backups/complete-library-20261204.zip`，约 324.6 MB，包含 521 张照片、347 组 Live、原有 4 条 Moment 及时间地点元数据。其内容已与当前共享日记对照，账号文件不包含在内。

发布时会将迁移包放入私有仓库的私有 Release，临时签名下载地址只通过托管后台的秘密变量传递。源码仓库本身不跟踪该 ZIP 或原始照片。签名地址只需在首次启动期间有效；以后从持久化数据盘读取。

如果首次部署前继续修改了本地记录，应重新生成迁移包，不能用旧包覆盖新内容。公网启用前验证：未登录读取照片返回 401；两个账号登录成功；521 张照片及 347 组 Live 数量一致；添加记录、上传和视频 Range 可用；重启后数据仍保留。

## 需要的外部连接

GitHub 访问已经验证。真正创建服务前，还需要连接托管账号，并确认使用付费计算资源和持久化盘。完成这两步后才能得到实际网站地址。当前文档和部署文件不代表网站已经上线。
