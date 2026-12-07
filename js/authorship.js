export const AUTHORS = ['wwb', 'wsy', 'admin'];

export function renderSignature(record) {
  const author = AUTHORS.includes(record?.createdBy) ? record.createdBy : null;
  return author
    ? `<span class="memory-signature" aria-label="由 ${author} 记录"><span class="signature-from">from</span> <strong>${author}</strong><span class="signature-heart" aria-hidden="true">♡</span></span>`
    : '<span class="memory-signature is-shared" aria-label="我们的回忆，原上传者未记录">our little days <span class="signature-heart" aria-hidden="true">♡</span></span>';
}

export function creationStamp(username, now = new Date()) {
  if (!AUTHORS.includes(username)) throw new Error('请先解锁小窝，再记录这一刻。');
  return { createdBy: username, createdAt: now.toISOString().replace(/\.\d{3}Z$/, 'Z') };
}
