import Fastify from 'fastify';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { serveWeb } from '../src/app.ts';

// 本地联调时由服务端提供前端页面：只能取到页面文件，仓库其他内容一律 404
describe('前端静态文件', async () => {
  const app = Fastify();
  await serveWeb(app, path.resolve(import.meta.dirname, '../..'));
  afterAll(() => app.close());

  it('页面、脚本、图片可访问，/config.js 打开接口模式', async () => {
    for (const url of ['/', '/index.html', '/admin.html', '/store.js', '/api.js', '/styles.css?v=1', '/assets/academy-poster.jpg']) {
      expect((await app.inject(url)).statusCode, url).toBe(200);
    }
    const c = await app.inject('/config.js');
    expect(c.body).toContain("api: '/api'");
  });

  it('仓库里的其他文件不外露', async () => {
    for (const url of ['/server/.env', '/server/package.json', '/docs/正式版技术方案.md', '/.git/config', '/README.md', '/%2e%2e/etc/passwd', '/assets/../server/.env', '/CLAUDE.md']) {
      expect((await app.inject(url)).statusCode, url).toBe(404);
    }
  });
});
