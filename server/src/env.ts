import 'dotenv/config';
import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.string().min(1),
    JWT_APP_SECRET: z.string().min(32, 'JWT_APP_SECRET 至少 32 位'),
    JWT_ADMIN_SECRET: z.string().min(32, 'JWT_ADMIN_SECRET 至少 32 位'),
    // dev：验证码只写日志并在接口中返回（仅非生产环境）；aliyun：阿里云短信服务
    SMS_MODE: z.enum(['dev', 'aliyun']).default('dev'),
    ALIYUN_ACCESS_KEY_ID: z.string().default(''),
    ALIYUN_ACCESS_KEY_SECRET: z.string().default(''),
    SMS_SIGN_NAME: z.string().default(''),
    SMS_TPL_CODE: z.string().default(''), // 验证码模板，变量 code
    SMS_TPL_REVIEW: z.string().default(''), // 审核结果通知，变量 title、result；留空不发
    SMS_TPL_ORDER: z.string().default(''), // 兑换状态通知，变量 title、status；留空不发
    PORT: z.coerce.number().int().default(3000),
    HOST: z.string().default('0.0.0.0'),
    // 允许跨域的前端来源，逗号分隔；同域部署可留空
    CORS_ORIGIN: z.string().default(''),
    // 反向代理（Nginx / SLB）后面运行时打开，才能取到真实客户端 IP
    TRUST_PROXY: z.coerce.boolean().default(false),
    // 站点挂在子路径下时填写（如 /redeem，Nginx 把 /redeem/api/ 反代到本服务的 /api/）：本地图片地址带上这个前缀；挂在根路径留空
    BASE_PATH: z.string().regex(/^(\/[\w-]+)*$/, 'BASE_PATH 应为空或形如 /redeem').default(''),
    // 本地联调：由本服务直接提供商户端页面（仓库根目录），并让 /config.js 打开接口模式；生产环境由 Nginx 提供静态文件
    WEB_ROOT: z.string().default(''),
    // 图片存储：local 存 UPLOAD_DIR（相对路径按服务启动目录解析）；oss 存阿里云 OSS（私有 Bucket，公开图片对象设为公共读）
    STORAGE: z.enum(['local', 'oss']).default('local'),
    UPLOAD_DIR: z.string().default('uploads'),
    OSS_BUCKET: z.string().default(''),
    OSS_ENDPOINT: z.string().default(''), // 如 oss-cn-chengdu.aliyuncs.com（ECS 同地域可用 -internal 内网地址上传）
    OSS_PUBLIC_BASE: z.string().default(''), // 公开图片的访问地址前缀（CDN 域名），留空用 https://<bucket>.<endpoint>
    OSS_SIGN_BASE: z.string().default(''), // 私有图片签名地址的前缀，留空用 https://<bucket>.<endpoint>（内网 endpoint 时必须填外网地址）
  })
  .refine((e) => !(e.NODE_ENV === 'production' && e.SMS_MODE === 'dev'), { message: '生产环境不能使用 SMS_MODE=dev' })
  .refine((e) => e.JWT_APP_SECRET !== e.JWT_ADMIN_SECRET, { message: '商户端与后台的 JWT 密钥必须不同' })
  .refine((e) => e.STORAGE !== 'oss' || (e.ALIYUN_ACCESS_KEY_ID && e.ALIYUN_ACCESS_KEY_SECRET && e.OSS_BUCKET && e.OSS_ENDPOINT), {
    message: 'STORAGE=oss 需要配置 ALIYUN_ACCESS_KEY_ID / ALIYUN_ACCESS_KEY_SECRET / OSS_BUCKET / OSS_ENDPOINT',
  })
  .refine((e) => e.SMS_MODE !== 'aliyun' || (e.ALIYUN_ACCESS_KEY_ID && e.ALIYUN_ACCESS_KEY_SECRET && e.SMS_SIGN_NAME && e.SMS_TPL_CODE), {
    message: 'SMS_MODE=aliyun 需要配置 ALIYUN_ACCESS_KEY_ID / ALIYUN_ACCESS_KEY_SECRET / SMS_SIGN_NAME / SMS_TPL_CODE',
  });

export const env = schema.parse(process.env);
export type Env = typeof env;
