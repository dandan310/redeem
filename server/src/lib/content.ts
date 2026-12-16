/* 内容文档：允许的 key 与校验（图片字段只能是本系统的公开文件、演示素材或 https 地址，防止注入页面） */
import { env } from '../env.ts';
import { badRequest } from './errors.ts';

export const CONTENT_KEYS = ['rules', 'join', 'about', 'stats', 'banners', 'follow', 'friends', 'rotation', 'topics', 'staff', 'academy'] as const;
export type ContentKey = (typeof CONTENT_KEYS)[number];

const IMAGE_FIELDS = new Set(['image', 'longImage', 'detailImage', 'photo', 'poster', 'qr', 'coverUrl']);
const IMAGE_RE = new RegExp('^(?:' + env.BASE_PATH.replace(/\//g, '\\/') + String.raw`\/api\/files\/public\/[\w./-]+|assets\/[\w./-]+|https:\/\/[^\s"'<>\`\\]+)$`);
const UNSAFE = /["'<>`\\\s]/; // 链接字段会进 href / data 属性
const MAX_BYTES = 512 * 1024;

function walk(v: unknown, at: string): void {
  if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${at}[${i}]`));
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'string' && IMAGE_FIELDS.has(k) && x && !IMAGE_RE.test(x)) throw badRequest(`图片地址不正确：${at}.${k}`, 'BAD_CONTENT');
      if (typeof x === 'string' && (k === 'link' || k === 'url') && UNSAFE.test(x)) throw badRequest(`链接不能包含空格或引号：${at}.${k}`, 'BAD_CONTENT');
      walk(x, `${at}.${k}`);
    }
  }
}

export function checkContent(key: string, value: unknown) {
  if (!(CONTENT_KEYS as readonly string[]).includes(key)) throw badRequest('内容项不存在', 'BAD_CONTENT');
  const listKeys = ['stats', 'banners', 'friends', 'rotation', 'topics', 'staff'];
  if (listKeys.includes(key) ? !Array.isArray(value) : !value || typeof value !== 'object' || Array.isArray(value)) throw badRequest('内容格式不正确', 'BAD_CONTENT');
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_BYTES) throw badRequest('内容过大（图片请上传后使用地址）', 'BAD_CONTENT');
  walk(value, key);
}

export const isImageUrl = (s: string) => !s || IMAGE_RE.test(s);
