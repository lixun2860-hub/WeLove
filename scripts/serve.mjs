import { createJournalServer } from '../server/app.mjs';
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT 必须是 1024–65535 的整数。');
try {
  const server = await createJournalServer();
  server.once('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `端口 ${port} 已被使用，请复用现有服务或设置其他 PORT。` : error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    console.log(`恋恋日记 · 私有服务：http://${host}:${port}/`);
    console.log('须登录后访问照片与日记。数据保存在私有目录，不会自动上传。');
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => { server.close(() => process.exit(0)); server.closeAllConnections(); });
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
