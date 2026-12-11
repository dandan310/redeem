import { defineConfig } from 'vitest/config';

// 测试使用独立数据库 lsl_test（每次运行前重建并执行全部迁移）
const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://lsl:lsl@localhost:54329/lsl_test';

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 60000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB,
      JWT_APP_SECRET: 'test-app-secret-0123456789abcdef0123456789',
      JWT_ADMIN_SECRET: 'test-admin-secret-0123456789abcdef012345678',
      SMS_MODE: 'dev',
      UPLOAD_DIR: 'node_modules/.cache/lsl-test-uploads',
    },
  },
});
