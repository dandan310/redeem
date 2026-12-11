import 'dotenv/config';
import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.string().min(1),
    JWT_APP_SECRET: z.string().min(32, 'JWT_APP_SECRET 至少 32 位'),
    JWT_ADMIN_SECRET: z.string().min(32, 'JWT_ADMIN_SECRET 至少 32 位'),
    // dev：验证码只写日志并在接口中返回（仅非生产环境）；aliyun：阿里云短信服务（M4 接入）
    SMS_MODE: z.enum(['dev', 'aliyun']).default('dev'),
    PORT: z.coerce.number().int().default(3000),
    HOST: z.string().default('0.0.0.0'),
    // 允许跨域的前端来源，逗号分隔；同域部署可留空
    CORS_ORIGIN: z.string().default(''),
    // 反向代理（Nginx / SLB）后面运行时打开，才能取到真实客户端 IP
    TRUST_PROXY: z.coerce.boolean().default(false),
    // 本地联调：由本服务直接提供商户端页面（仓库根目录），并让 /config.js 打开接口模式；生产环境由 Nginx 提供静态文件
    WEB_ROOT: z.string().default(''),
    // 图片存储目录（M4 换成 OSS）；相对路径按服务启动目录解析
    UPLOAD_DIR: z.string().default('uploads'),
  })
  .refine((e) => !(e.NODE_ENV === 'production' && e.SMS_MODE === 'dev'), { message: '生产环境不能使用 SMS_MODE=dev' })
  .refine((e) => e.JWT_APP_SECRET !== e.JWT_ADMIN_SECRET, { message: '商户端与后台的 JWT 密钥必须不同' });

export const env = schema.parse(process.env);
export type Env = typeof env;
