/*
 * 本地联调用的示例数据：演示版的活动与 6 家门店（不含积分，积分只能经审核发放产生）。
 * 用法：pnpm seed && pnpm dev-data；生产环境拒绝执行；已有活动 / 同名门店时跳过，可重复执行。
 */
import { prisma } from '../src/db.ts';
import { env } from '../src/env.ts';
import { CAT_SECTION } from '../src/lib/rules.ts';
import { uniqueBindCode, uniqueCode } from '../src/modules/accounts.ts';

if (env.NODE_ENV === 'production') {
  console.error('生产环境不能写入示例数据');
  process.exit(1);
}

const d = Object.fromEntries((await prisma.district.findMany()).map((x) => [x.name, x.id]));
if (!d['CPI'] || !d['麓坊中心']) {
  console.error('请先执行 pnpm seed 创建商圈');
  process.exit(1);
}

type T = { title: string; cat: keyof typeof CAT_SECTION; audience: 'all' | 'merchant' | 'person'; form: string; districts: string[]; points: number; pointsText: string; verify: string; desc: string; signup: string; join: string; finish: string };
const TASKS: T[] = [
  { title: '社区旧衣物资收捐点', cat: '公益活动', audience: 'merchant', form: '社区活动', districts: [], points: 40, pointsText: '40 分 / 月', verify: '负责人确认 + 现场照片', desc: '门店设置旧衣物资收捐点，满一个月由社区负责人确认。', signup: '联系社区负责人领取收捐箱', join: '门店内摆放收捐箱，每周交接一次物资', finish: '连续设置满 1 个月，负责人确认后计分' },
  { title: '商圈消费体验问卷', cat: '点评/体验任务', audience: 'all', form: '线上参与', districts: ['CPI'], points: 20, pointsText: '20 分 / 份', verify: '系统记录', desc: 'CPI 商圈本季度消费体验问卷。', signup: '无需报名', join: '在线填写问卷，约 8 分钟', finish: '提交有效问卷后申报，核验通过计分' },
  { title: '重点调研 · 夜间经济访谈', cat: '商圈共创', audience: 'merchant', form: '线上参与', districts: ['麓坊中心'], points: 60, pointsText: '30–100 分', verify: '项目确认', desc: '麓坊中心夜间经营情况深度访谈。', signup: '在本页申报意向，工作人员联系约时间', join: '参加 45 分钟访谈', finish: '访谈完成，按调研深度确认 30–100 分' },
  { title: '周末湖畔市集 · 联合摆摊', cat: '商圈共创', audience: 'merchant', form: '线下市集', districts: ['CPI'], points: 50, pointsText: '50 分 / 场', verify: '现场签到 + 项目确认', desc: '周六 CPI 湖畔草坪联合市集。', signup: '联系活动运营报名，确认摊位', join: '周六 10:00–18:00 出摊', finish: '完成整场出摊并现场签到后计分' },
  { title: '社区议事会 · 街区公共空间', cat: '公益活动', audience: 'all', form: '社区活动', districts: [], points: 20, pointsText: '20 分 / 次', verify: '活动签到', desc: '月度社区议事，讨论街区外摆与公共空间。', signup: '无需报名，现场签到', join: '每月最后一个周三 19:00', finish: '全程参会并签到后计分' },
  { title: '湖岸净滩志愿行动', cat: '公益活动', audience: 'all', form: '社区活动', districts: ['麓坊中心'], points: 30, pointsText: '30 分 / 次', verify: '活动签到 + 现场照片', desc: '麓坊中心湖岸净滩志愿服务。', signup: '联系活动运营报名', join: '周日早 8 点集合，2 小时', finish: '完成服务并签到、上传现场照片后计分' },
  { title: '商学院分享嘉宾招募', cat: '商圈共创', audience: 'merchant', form: '商学院课程', districts: [], points: 100, pointsText: '100 分', verify: '项目确认', desc: '分享你的经营经验，担任一期商学院分享嘉宾。', signup: '申报意向，商学院负责人联系确认', join: '准备并完成一期 30 分钟分享', finish: '分享完成，项目确认后计分' },
  { title: '湖畔餐厅体验点评', cat: '点评/体验任务', audience: 'person', form: '线上参与', districts: ['CPI'], points: 15, pointsText: '15 分 / 篇', verify: '点评截图', desc: '到 CPI 商圈任一合作餐厅消费后，在点评平台发布真实体验。', signup: '无需报名', join: '到店消费并发布 50 字以上图文点评', finish: '上传点评截图申报，核验通过计分' },
  { title: '麓坊中心新店体验官', cat: '点评/体验任务', audience: 'person', form: '线下市集', districts: ['麓坊中心'], points: 20, pointsText: '20 分 / 次', verify: '体验问卷 + 现场照片', desc: '体验麓坊中心新开业门店，帮助商户改进服务。', signup: '在本页申报意向，工作人员确认体验名额', join: '到店体验并填写体验问卷', finish: '提交问卷与现场照片，核验通过计分' },
];

const STORES = [
  ['湖畔手冲咖啡', '餐饮 · 咖啡', '林晓', 'A-102', 'CPI'], ['麓野烘焙', '餐饮 · 烘焙', '周野', 'A-108', 'CPI'], ['跃动瑜伽馆', '运动 · 健身', '许妍', 'B-201', '麓坊中心'],
  ['水岸花事', '零售 · 花艺', '陈默', 'A-115', 'CPI'], ['小麓书房', '文化 · 书店', '何川', 'C-003', '麓坊中心'], ['湖光骑行社', '运动 · 户外', '吴越', 'B-012', '麓坊中心'],
];

if ((await prisma.task.count()) === 0) {
  for (const [i, t] of TASKS.entries()) {
    const { districts, ...rest } = t;
    await prisma.task.create({ data: { ...rest, section: CAT_SECTION[t.cat], sort: i, districts: { create: districts.map((n) => ({ districtId: d[n]! })) } } });
  }
  console.log(`活动：${TASKS.length} 项`);
} else console.log('已有活动，跳过');

for (const [name, category, contact, unit, district] of STORES) {
  let a = await prisma.account.findFirst({ where: { kind: 'store', name } });
  if (!a) a = await prisma.account.create({ data: { kind: 'store', name, category, contact, unit, districtId: d[district], code: await uniqueCode(prisma, 'M'), bindCode: await uniqueBindCode(prisma) } });
  console.log(`门店 ${a.name}（${unit}）绑定码 ${a.bindCode}`);
}
await prisma.$disconnect();
