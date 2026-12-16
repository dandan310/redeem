/*
 * 图片存储，STORAGE 选择后端：
 *   local：写服务器磁盘 UPLOAD_DIR，经 /api/files/* 读取（私有文件校验签名）
 *   oss：阿里云 OSS（私有 Bucket；public/ 对象上传时设为公共读，private/ 只给签名地址）
 *   public/   后台上传的 Banner、海报、二维码、公益配图、工作人员照片 → 公开地址
 *   private/  商户上传的申报凭证、绑定照片 → 只给有权限的人返回带过期时间的签名地址
 * 数据库里只存 key（如 private/u-<userId>/2026/12/<uuid>.jpg），读取时再换成地址。
 */
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../env.ts';
import { badRequest } from './errors.ts';
import { sameHash } from './crypto.ts';

export const FILE_PREFIX = env.BASE_PATH + '/api/files/'; // 子路径部署时带前缀，如 /redeem/api/files/
const ROOT = path.resolve(env.UPLOAD_DIR);
const TYPES: Record<string, { ext: string; magic: (b: Buffer) => boolean }> = {
  'image/jpeg': { ext: 'jpg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': { ext: 'png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { ext: 'webp', magic: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
};
export const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const KEY_RE = /^(public|private)\/[\w-]+\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

/* ---------- 后端 ---------- */
interface Backend {
  put(key: string, buf: Buffer, mime: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  url(key: string, ttl: number): string;
}

const localSign = (key: string, exp: number) => createHmac('sha256', env.JWT_APP_SECRET).update(`file:${key}:${exp}`).digest('base64url');
const local: Backend = {
  async put(key, buf) {
    const file = path.join(ROOT, key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, buf, { flag: 'wx' });
  },
  exists: (key) => stat(path.join(ROOT, key)).then((s) => s.isFile(), () => false),
  url(key, ttl) {
    if (key.startsWith('public/')) return FILE_PREFIX + key;
    const exp = Math.floor(Date.now() / 1000) + ttl;
    return `${FILE_PREFIX}${key}?e=${exp}&s=${localSign(key, exp)}`;
  },
};

/** OSS 签名 v1：VERB\nContent-MD5\nContent-Type\nDate(或 Expires)\nCanonicalizedOSSHeaders + /bucket/key */
export function ossSignature(secret: string, verb: string, md5: string, type: string, date: string, ossHeaders: Record<string, string>, resource: string) {
  const canon = Object.entries(ossHeaders).map(([k, v]) => [k.trim().toLowerCase(), String(v).trim()] as const).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}:${v}\n`).join('');
  return createHmac('sha1', secret).update(`${verb}\n${md5}\n${type}\n${date}\n${canon}${resource}`).digest('base64');
}
const ossHost = () => `https://${env.OSS_BUCKET}.${env.OSS_ENDPOINT}`;
const encKey = (key: string) => key.split('/').map(encodeURIComponent).join('/');
async function ossFetch(verb: 'PUT' | 'HEAD', key: string, body?: Buffer, mime = '', headers: Record<string, string> = {}) {
  const date = new Date().toUTCString();
  const md5 = body ? createHash('md5').update(body).digest('base64') : '';
  const sig = ossSignature(env.ALIYUN_ACCESS_KEY_SECRET, verb, md5, mime, date, headers, `/${env.OSS_BUCKET}/${key}`);
  return fetch(`${ossHost()}/${encKey(key)}`, {
    method: verb,
    headers: { Date: date, Authorization: `OSS ${env.ALIYUN_ACCESS_KEY_ID}:${sig}`, ...(body ? { 'Content-MD5': md5, 'Content-Type': mime } : {}), ...headers },
    body: body ? new Uint8Array(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
}
const oss: Backend = {
  async put(key, buf, mime) {
    // 公开图片设为公共读；x-oss-forbid-overwrite 防止覆盖已有对象
    const h: Record<string, string> = { 'x-oss-forbid-overwrite': 'true', ...(key.startsWith('public/') ? { 'x-oss-object-acl': 'public-read' } : {}) };
    const res = await ossFetch('PUT', key, buf, mime, h);
    if (!res.ok) throw new Error(`OSS 上传失败：${res.status} ${(await res.text()).slice(0, 200)}`);
  },
  exists: (key) => ossFetch('HEAD', key).then((r) => r.ok, () => false),
  url(key, ttl) {
    if (key.startsWith('public/')) return `${(env.OSS_PUBLIC_BASE || ossHost()).replace(/\/$/, '')}/${encKey(key)}`;
    const exp = Math.floor(Date.now() / 1000) + ttl;
    const sig = ossSignature(env.ALIYUN_ACCESS_KEY_SECRET, 'GET', '', '', String(exp), {}, `/${env.OSS_BUCKET}/${key}`);
    return `${(env.OSS_SIGN_BASE || ossHost()).replace(/\/$/, '')}/${encKey(key)}?OSSAccessKeyId=${encodeURIComponent(env.ALIYUN_ACCESS_KEY_ID)}&Expires=${exp}&Signature=${encodeURIComponent(sig)}`;
  },
};

const backend = env.STORAGE === 'oss' ? oss : local;
export const isLocal = env.STORAGE === 'local';

/* ---------- 对外 ---------- */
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
  await backend.put(key, buf, m[1]!);
  return key;
}

export const isKey = (k: string) => KEY_RE.test(k);
/** 私有文件归属：商户上传的 key 带 u-<userId> 前缀 */
export const userOwner = (userId: string) => 'u-' + userId;
export const ownsKey = (key: string, owner: string) => isKey(key) && key.startsWith(`private/${owner}/`);
export const exists = (key: string) => (isKey(key) ? backend.exists(key) : Promise.resolve(false));

/** 公开文件地址；私有文件返回 ttl 秒内有效的签名地址；非 key（外部地址 / 演示素材路径）原样返回 */
export function fileUrl(key: string, ttl = 3600) {
  if (!key) return '';
  return isKey(key) ? backend.url(key, ttl) : key;
}

/** 本地存储：校验私有文件签名，通过时返回磁盘路径 */
export function resolveFile(key: string, e?: string, s?: string) {
  if (!isLocal || !isKey(key)) return null;
  if (key.startsWith('private/')) {
    const exp = Number(e);
    if (!s || !Number.isInteger(exp) || exp < Date.now() / 1000 || !sameHash(localSign(key, exp), s)) return null;
  }
  return path.join(ROOT, key);
}
