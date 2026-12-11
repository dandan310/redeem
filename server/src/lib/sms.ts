/*
 * 短信：验证码 + 业务通知（审核结果、兑换状态）。
 *   dev：不真正发送，记在内存里（测试读取），开发环境打印到日志
 *   aliyun：阿里云短信服务 SendSms（签名用麓湖资质；模板在阿里云控制台申请，模板变量见 server/README.md）
 * 业务通知只在事务提交后发送，失败只记日志、不影响业务结果；没配置对应模板时不发。
 */
import { createHmac, randomUUID } from 'node:crypto';
import { env } from '../env.ts';
import { AppError } from './errors.ts';

export type Notice = 'review' | 'order';
interface Transport { send(phone: string, template: string, params: Record<string, string>): Promise<void> }

/* ---------- dev ---------- */
export const devOutbox = new Map<string, string>(); // 手机号 → 最近一次验证码
export const devNotices: { phone: string; kind: Notice; params: Record<string, string> }[] = [];
const devTransport: Transport = { async send() {} };

/* ---------- 阿里云（RPC 签名 v1，不依赖 SDK） ---------- */
/** 阿里云 POP 规范的 URL 编码 */
export const popEncode = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%7E/g, '~');

export function popSign(params: Record<string, string>, secret: string, method = 'GET') {
  const query = Object.keys(params).sort().map((k) => popEncode(k) + '=' + popEncode(params[k]!)).join('&');
  const toSign = `${method}&${popEncode('/')}&${popEncode(query)}`;
  return { query, signature: createHmac('sha1', secret + '&').update(toSign).digest('base64') };
}

const aliyunTransport: Transport = {
  async send(phone, template, params) {
    const p: Record<string, string> = {
      AccessKeyId: env.ALIYUN_ACCESS_KEY_ID,
      Action: 'SendSms',
      Format: 'JSON',
      PhoneNumbers: phone,
      RegionId: 'cn-hangzhou',
      SignName: env.SMS_SIGN_NAME,
      SignatureMethod: 'HMAC-SHA1',
      SignatureNonce: randomUUID(),
      SignatureVersion: '1.0',
      TemplateCode: template,
      TemplateParam: JSON.stringify(params),
      Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      Version: '2017-05-25',
    };
    const { query, signature } = popSign(p, env.ALIYUN_ACCESS_KEY_SECRET);
    const res = await fetch(`https://dysmsapi.aliyuncs.com/?Signature=${popEncode(signature)}&${query}`, { signal: AbortSignal.timeout(8000) });
    const body = (await res.json().catch(() => ({}))) as { Code?: string; Message?: string };
    if (body.Code !== 'OK') throw new Error(`阿里云短信发送失败：${body.Code ?? res.status} ${body.Message ?? ''}`);
  },
};

const transport = env.SMS_MODE === 'aliyun' ? aliyunTransport : devTransport;
// 阿里云模板变量最长 35 字（验证码类 6 位），超长截断
const clip = (s: string, n = 20) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export const sms = {
  async sendCode(phone: string, code: string) {
    if (env.SMS_MODE === 'dev') {
      devOutbox.set(phone, code);
      if (env.NODE_ENV === 'development') console.info(`[sms:dev] ${phone} 验证码 ${code}`);
      return;
    }
    try {
      await transport.send(phone, env.SMS_TPL_CODE, { code });
    } catch (e) {
      console.error(e);
      throw new AppError(502, 'SMS_FAILED', '短信发送失败，请稍后再试');
    }
  },

  /**
   * 业务通知（不抛错）。review：{ title, result }；order：{ title, status }
   * 例：「您提交的“${title}”${result}，详情请登录麓商联查看。」
   */
  notify(phone: string | null | undefined, kind: Notice, params: Record<string, string>) {
    if (!phone) return;
    const p = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, clip(v)]));
    if (env.SMS_MODE === 'dev') { devNotices.push({ phone, kind, params: p }); return; }
    const tpl = kind === 'review' ? env.SMS_TPL_REVIEW : env.SMS_TPL_ORDER;
    if (!tpl) return;
    transport.send(phone, tpl, p).catch((e) => console.warn(`[sms] 通知发送失败 ${phone.slice(0, 3)}****${phone.slice(-4)}：`, (e as Error).message));
  },
};
