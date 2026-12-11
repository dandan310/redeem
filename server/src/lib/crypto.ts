import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../env.ts';

/** 验证码只存 HMAC，不存明文 */
export const hashCode = (phone: string, code: string) => createHmac('sha256', env.JWT_APP_SECRET).update(phone + ':' + code).digest('hex');
export const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const randomDigits = (n: number) => Array.from({ length: n }, () => randomInt(0, 10)).join('');

// 绑定码：去掉易混淆字符
const BIND_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const randomBindCode = () => Array.from({ length: 6 }, () => BIND_CHARS[randomInt(0, BIND_CHARS.length)]).join('');
