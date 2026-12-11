import { env } from '../env.ts';

export interface SmsSender {
  sendCode(phone: string, code: string): Promise<void>;
}

/** 开发 / 测试：不真正发送，最近一次验证码记在内存里供测试读取 */
export const devOutbox = new Map<string, string>();
const devSender: SmsSender = {
  async sendCode(phone, code) {
    devOutbox.set(phone, code);
    if (env.NODE_ENV === 'development') console.info(`[sms:dev] ${phone} 验证码 ${code}`);
  },
};

// 阿里云短信服务（签名使用麓湖资质），M4 接入
const aliyunSender: SmsSender = {
  async sendCode() {
    throw new Error('阿里云短信尚未接入（M4）');
  },
};

export const sms: SmsSender = env.SMS_MODE === 'aliyun' ? aliyunSender : devSender;
