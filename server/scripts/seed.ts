/*
 * 初始化：创建第一个超级管理员（首次登录必须改密）与初始商圈。
 * 用法：ADMIN_INIT_USERNAME=admin ADMIN_INIT_PASSWORD=xxxx pnpm seed
 * 已有管理员 / 同名商圈时跳过，可重复执行。
 */
import { prisma } from '../src/db.ts';
import { hashPassword, passwordSchema } from '../src/modules/admin/auth.ts';

const DISTRICTS = ['CPI', '麓坊中心'];

const username = process.env.ADMIN_INIT_USERNAME?.trim();
const password = process.env.ADMIN_INIT_PASSWORD ?? '';

if ((await prisma.admin.count()) === 0) {
  if (!username || !passwordSchema.safeParse(password).success) {
    console.error('请设置 ADMIN_INIT_USERNAME 与 ADMIN_INIT_PASSWORD（至少 8 位，含字母和数字）');
    process.exit(1);
  }
  await prisma.admin.create({ data: { username, name: '超级管理员', role: 'super', passwordHash: await hashPassword(password), mustChange: true } });
  console.log(`已创建超级管理员 ${username}（首次登录需修改密码）`);
} else console.log('已有管理员，跳过');

for (const [i, name] of DISTRICTS.entries()) {
  await prisma.district.upsert({ where: { name }, create: { name, sort: i + 1 }, update: {} });
}
console.log('商圈：' + DISTRICTS.join('、'));
await prisma.$disconnect();
