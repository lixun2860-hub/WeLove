import { isValidDate } from './dates.js';

export const MAX_BACKUP_BYTES = 150 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 30 * 1024 * 1024;
const MAX_IMAGE_CHARACTERS = 16 * 1024 * 1024;
const MEDIA_ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const MEDIA_IMAGE = new RegExp(`^media/${MEDIA_ID}\\.(?:webp|jpe?g|png|gif|avif)$`, 'i');
const MEDIA_VIDEO = new RegExp(`^media/${MEDIA_ID}\\.(?:mp4|webm)$`, 'i');

function invalid(message) {
  throw new TypeError(`备份内容无效：${message}`);
}

function record(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(`${path} 应为对象`);
  return value;
}

function text(value, path, maxLength, allowEmpty = false) {
  if (typeof value !== 'string') invalid(`${path} 应为文字`);
  const result = value.trim();
  if ((!allowEmpty && !result) || result.length > maxLength) invalid(`${path} 长度不正确`);
  return result;
}

function date(value, path) {
  if (!isValidDate(value)) invalid(`${path} 应为真实的 YYYY-MM-DD 日期`);
  return value;
}

function capturedAt(value, path) {
  if (typeof value !== 'string' || value.length > 35) invalid(`${path} 拍摄时间格式不正确`);
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:Z|[+-](\d{2}):(\d{2}))?$/.exec(value);
  if (!match || !isValidDate(match[1]) || Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4]) > 59
    || (match[5] !== undefined && (Number(match[5]) > 23 || Number(match[6]) > 59))) {
    invalid(`${path} 应为真实的 YYYY-MM-DDTHH:mm:ss 拍摄时间，可附 Z 或 ±HH:mm 时区`);
  }
  return value;
}

function coordinates(value, path) {
  record(value, path);
  const { latitude, longitude } = value;
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    invalid(`${path}.latitude 应为 -90 到 90 之间的有限数值`);
  }
  if (typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    invalid(`${path}.longitude 应为 -180 到 180 之间的有限数值`);
  }
  return { latitude, longitude };
}

function bool(value, path) {
  if (typeof value !== 'boolean') invalid(`${path} 应为布尔值`);
  return value;
}

function list(value, path, maxLength, transform, uniqueIds = true) {
  if (!Array.isArray(value) || value.length > maxLength) invalid(`${path} 应为不超过 ${maxLength} 项的数组`);
  const result = value.map((entry, index) => transform(entry, `${path}[${index}]`));
  if (uniqueIds) {
    const ids = result.map((entry) => entry.id);
    if (new Set(ids).size !== ids.length) invalid(`${path} 包含重复记录编号`);
  }
  return result;
}

function id(value, path) {
  const result = text(value, path, 128);
  if (!/^[A-Za-z0-9_-]+$/.test(result)) invalid(`${path} 包含不支持的字符`);
  return result;
}

function imageSource(value, path) {
  if (typeof value !== 'string' || value.length > MAX_IMAGE_CHARACTERS) invalid(`${path} 图片数据过大或格式不正确`);
  if (/^assets\/photos\/[A-Za-z0-9][A-Za-z0-9._-]{0,160}\.(?:webp|jpe?g|png)$/i.test(value) && !value.includes('..')) return value;
  if (MEDIA_IMAGE.test(value)) return value;
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) invalid(`${path} 仅支持本站照片或 JPEG、PNG、WebP 图片`);
  // Check the format signature as well as the declared MIME type.
  let header;
  try {
    header = atob(match[2].slice(0, 24));
  } catch {
    invalid(`${path} 图片编码不完整`);
  }
  const type = match[1];
  const valid = type === 'jpeg'
    ? header.charCodeAt(0) === 0xff && header.charCodeAt(1) === 0xd8 && header.charCodeAt(2) === 0xff
    : type === 'png'
      ? header.startsWith('\x89PNG\r\n\x1a\n')
      : header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP';
  if (!valid) invalid(`${path} 图片实际格式与文件类型不符`);
  return value;
}

function liveVideoSource(value, path) {
  if (typeof value !== 'string') invalid(`${path} Live 视频地址应为文字`);
  if (MEDIA_VIDEO.test(value)) return value;
  if (/^assets\/live\/[A-Za-z0-9][A-Za-z0-9._-]{0,160}\.mp4$/i.test(value) && !value.includes('..')) return value;
  // Limit the encoded length before scanning or decoding a large data URL.
  if (value.length > Math.ceil(MAX_VIDEO_BYTES / 3) * 4 + 32) invalid(`${path} 单段 Live 视频不能超过 30 MB`);
  const prefix = 'data:video/mp4;base64,';
  if (!value.startsWith(prefix)) invalid(`${path} 仅支持本站 MP4、WebM 或 MP4 视频数据`);
  const encoded = value.slice(prefix.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) invalid(`${path} 视频编码不完整`);
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  if (encoded.length / 4 * 3 - padding > MAX_VIDEO_BYTES) invalid(`${path} 单段 Live 视频不能超过 30 MB`);
  let header;
  try { header = atob(encoded.slice(0, 32)); } catch { invalid(`${path} 视频编码不完整`); }
  if (header.slice(4, 8) !== 'ftyp') invalid(`${path} 视频实际格式与 MP4 类型不符`);
  return value;
}

function optionalDimension(value, path) {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value < 1 || value > 30_000) invalid(`${path} 图片尺寸不正确`);
  return value;
}

function authorFields(entry, path) {
  const result = {};
  if (entry.createdBy !== undefined) {
    if (!['wwb', 'wsy', 'admin'].includes(entry.createdBy)) invalid(`${path}.createdBy 不是有效的小窝身份`);
    result.createdBy = entry.createdBy;
  }
  if (entry.createdAt !== undefined) result.createdAt = capturedAt(entry.createdAt, `${path}.createdAt`);
  return result;
}

/** Validate and return a clean, independent object with only recognized fields. */
export function validateBackup(data) {
  record(data, '根节点');
  if (data.version !== 1) invalid('不支持此备份版本');
  const profile = record(data.profile, 'profile');
  const result = {
    version: 1,
    profile: {
      nameA: text(profile.nameA, 'profile.nameA', 40),
      nameB: text(profile.nameB, 'profile.nameB', 40),
      startDate: date(profile.startDate, 'profile.startDate'),
      subtitle: text(profile.subtitle, 'profile.subtitle', 280, true),
    },
    moments: list(data.moments, 'moments', 5_000, (entry, path) => {
      record(entry, path);
      const result = {
        id: id(entry.id, `${path}.id`),
        title: text(entry.title, `${path}.title`, 100),
        body: text(entry.body, `${path}.body`, 10_000, true),
        date: date(entry.date, `${path}.date`),
        category: text(entry.category, `${path}.category`, 30),
        photos: list(entry.photos, `${path}.photos`, 12, imageSource, false),
        liked: bool(entry.liked, `${path}.liked`),
        ...authorFields(entry, path),
      };
      for (const [field, maxLength] of [['mood', 30], ['weather', 30], ['location', 160]]) {
        if (entry[field] !== undefined) result[field] = text(entry[field], `${path}.${field}`, maxLength, true);
      }
      return result;
    }),
    anniversaries: list(data.anniversaries, 'anniversaries', 500, (entry, path) => {
      record(entry, path);
      if (entry.repeat !== 'yearly' && entry.repeat !== 'once') invalid(`${path}.repeat 应为 yearly 或 once`);
      return {
        id: id(entry.id, `${path}.id`),
        title: text(entry.title, `${path}.title`, 100),
        date: date(entry.date, `${path}.date`),
        repeat: entry.repeat,
        emoji: text(entry.emoji, `${path}.emoji`, 24),
      };
    }),
    wishes: list(data.wishes, 'wishes', 2_000, (entry, path) => {
      record(entry, path);
      return {
        id: id(entry.id, `${path}.id`),
        title: text(entry.title, `${path}.title`, 280),
        done: bool(entry.done, `${path}.done`),
      };
    }),
    photos: list(data.photos, 'photos', 10_000, (entry, path) => {
      record(entry, path);
      const result = {
        id: id(entry.id, `${path}.id`),
        src: imageSource(entry.src, `${path}.src`),
        ...authorFields(entry, path),
        title: text(entry.title, `${path}.title`, 100),
        date: date(entry.date, `${path}.date`),
        category: text(entry.category, `${path}.category`, 30),
      };
      const width = optionalDimension(entry.width, `${path}.width`);
      const height = optionalDimension(entry.height, `${path}.height`);
      if (width !== undefined) result.width = width;
      if (height !== undefined) result.height = height;
      if (entry.thumbnail !== undefined) result.thumbnail = imageSource(entry.thumbnail, `${path}.thumbnail`);
      if (entry.liveVideo !== undefined) result.liveVideo = liveVideoSource(entry.liveVideo, `${path}.liveVideo`);
      if (entry.capturedAt !== undefined) result.capturedAt = capturedAt(entry.capturedAt, `${path}.capturedAt`);
      if (entry.dateSource !== undefined) {
        if (!['exif', 'filename', 'manual'].includes(entry.dateSource)) invalid(`${path}.dateSource 应为 exif、filename 或 manual`);
        result.dateSource = entry.dateSource;
      }
      if (entry.location !== undefined) result.location = text(entry.location, `${path}.location`, 160, true);
      if (entry.locationSource !== undefined) {
        if (!['exif', 'offline-nearby', 'manual'].includes(entry.locationSource)) invalid(`${path}.locationSource 应为 exif、offline-nearby 或 manual`);
        result.locationSource = entry.locationSource;
      }
      if (entry.coordinates !== undefined) result.coordinates = coordinates(entry.coordinates, `${path}.coordinates`);
      if (entry.sourceHash !== undefined) {
        if (typeof entry.sourceHash !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.sourceHash)) invalid(`${path}.sourceHash 应为 64 位十六进制摘要`);
        result.sourceHash = entry.sourceHash;
      }
      return result;
    }),
  };
  const serialized = JSON.stringify(result);
  if (new Blob([serialized]).size > MAX_BACKUP_BYTES) invalid('数据超过 150 MB，请减少照片或视频后重试');
  return result;
}

export function exportBackup(state) {
  // Compact output keeps a valid near-limit backup importable at the same limit.
  return new Blob([JSON.stringify(validateBackup(state))], { type: 'application/json;charset=utf-8' });
}

/** Import is deliberately separate from save so the UI can confirm replacement first. */
export async function importBackup(file) {
  if (!file || typeof file.text !== 'function' || typeof file.size !== 'number') invalid('请选择 JSON 备份文件');
  if (file.size > MAX_BACKUP_BYTES) invalid('文件超过 150 MB');
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    invalid('文件不是可读取的 JSON 备份');
  }
  return validateBackup(data);
}
