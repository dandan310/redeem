/*
 * 图片存储。现在写本地磁盘（UPLOAD_DIR），M4 换成阿里云 OSS 时只改这个文件：
 *   public/   后台上传的 Banner、海报、二维码、公益配图、工作人员照片 → 公开地址
 *   private/  商户上传的申报凭证、绑定照片 → 只给有权限的人返回带过期时间的签名地址
 * 数据库里只存 key（如 private/u-<userId>/2026/12/<uuid>.jpg），读取时再换成地址。
 */
import { createHmac, randomUUID } from 'node:crypto';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../env.ts';
import { badRequest } from './errors.ts';
import { sameHash } from './crypto.ts';

export const FILE_PREFIX = '/api/files/';
const ROOT = path.resolve(env.UPLOAD_DIR);
const TYPES: Record<string, { ext: string; magic: (b: Buffer) => boolean }> = {
  'image/jpeg': { ext: 'jpg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': { ext: 'png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { ext: 'webp', magic: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
};
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const KEY_RE = /^(public|private)\/[\w-]+\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

/** 保存一张 data URL 图片（前端已压缩），按文件头校验真实类型；owner 用于私有文件的归属校验 */
export async function saveImage(dataUrl: string, visibility: 'public' | 'private', owner: string) {
  const m = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  const t = m && TYPES[m[1]!];
  if (!m || !t) throw badRequest('只支持 JPG / PNG / WebP 图片', 'BAD_IMAGE');
  const buf = Buffer.from(m[2]!, 'base64');
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) throw badRequest('图片不能超过 3 MB', 'BAD_IMAGE');
  if (!t.magic(buf)) throw badRequest('图片内容与格式不符', 'BAD_IMAGE');
  const d = new Date(Date.now() + 8 * 3600_000).toISOString();
  const key = `${visibility}/${owner}/${d.slice(0, 4)}/${d.slice(5, 7)}/${randomUUID()}.${t.ext}`;
  const file = path.join(ROOT, key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, buf, { flag: 'wx' });
  return key;
}

export const isKey = (k: string) => KEY_RE.test(k);
/** 私有文件归属：商户上传的 key 带 u-<userId> 前缀 */
export const userOwner = (userId: string) => 'u-' + userId;
export const ownsKey = (key: string, owner: string) => isKey(key) && key.startsWith(`private/${owner}/`);

export async function exists(key: string) {
  if (!isKey(key)) return false;
  return stat(path.join(ROOT, key)).then((s) => s.isFile(), () => false);
}

const sign = (key: string, exp: number) => createHmac('sha256', env.JWT_APP_SECRET).update(`file:${key}:${exp}`).digest('base64url');

/** 公开文件地址；私有文件返回 ttl 秒内有效的签名地址 */
export function fileUrl(key: string, ttl = 3600) {
  if (!key) return '';
  if (!isKey(key)) return key; // 兼容外部地址 / 演示素材路径
  if (key.startsWith('public/')) return FILE_PREFIX + key;
  const exp = Math.floor(Date.now() / 1000) + ttl;
  return `${FILE_PREFIX}${key}?e=${exp}&s=${sign(key, exp)}`;
}

/** 校验私有文件签名；通过时返回磁盘路径 */
export function resolveFile(key: string, e?: string, s?: string) {
  if (!isKey(key)) return null;
  if (key.startsWith('private/')) {
    const exp = Number(e);
    if (!s || !Number.isInteger(exp) || exp < Date.now() / 1000 || !sameHash(sign(key, exp), s)) return null;
  }
  return path.join(ROOT, key);
}
