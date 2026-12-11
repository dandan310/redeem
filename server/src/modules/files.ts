/* 图片上传与读取：商户上传私有凭证，后台上传公开图片；读取私有文件需要签名地址 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAdmin, requireUser } from '../lib/auth.ts';
import { notFound } from '../lib/errors.ts';
import { ok, parse } from '../lib/http.ts';
import { hit } from '../lib/ratelimit.ts';
import { fileUrl, resolveFile, saveImage, userOwner } from '../lib/storage.ts';

const body = z.object({ dataUrl: z.string().max(5 * 1024 * 1024, '图片不能超过 3 MB') });
const UPLOAD = { bodyLimit: 5 * 1024 * 1024 };
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export default async function fileRoutes(app: FastifyInstance) {
  // 商户：申报凭证、绑定照片（私有）。返回 key 用于提交，url 用于预览
  app.post('/api/uploads', UPLOAD, async (req) => {
    const { user } = await requireUser(req);
    await hit(`upload:${user.id}`, 60, 3600, '上传太频繁，请稍后再试');
    const key = await saveImage(parse(body, req.body).dataUrl, 'private', userOwner(user.id));
    return ok({ key, url: fileUrl(key) });
  });

  // 后台：Banner、海报、二维码、公益配图、工作人员照片（公开）
  app.post('/api/admin/uploads', UPLOAD, async (req) => {
    const { admin } = await requireAdmin(req);
    const key = await saveImage(parse(body, req.body).dataUrl, 'public', 'a-' + admin.id);
    return ok({ key, url: fileUrl(key) });
  });

  app.get('/api/files/*', async (req, reply) => {
    const key = (req.params as { '*': string })['*'];
    const q = req.query as { e?: string; s?: string };
    const file = resolveFile(key, q.e, q.s);
    const st = file ? await stat(file).catch(() => null) : null;
    if (!file || !st?.isFile()) throw notFound('文件不存在或链接已过期');
    const pub = key.startsWith('public/');
    return reply
      .type(MIME[key.split('.').pop()!] ?? 'application/octet-stream')
      .header('Cache-Control', pub ? 'public, max-age=31536000, immutable' : 'private, max-age=600')
      .header('X-Content-Type-Options', 'nosniff')
      .send(createReadStream(file));
  });
}
