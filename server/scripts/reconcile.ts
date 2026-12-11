/* 手动对账：可用积分 = 流水合计、年度分项 = 当年板块流水、每笔订单的扣分 / 退回流水与订单一致。不一致时退出码为 1 */
import { prisma } from '../src/db.ts';
import { reconcile } from '../src/modules/points/service.ts';

const r = await reconcile(prisma);
console.log(r.ok ? '对账一致' : '对账不一致：' + JSON.stringify({ points: r.points, sections: r.sections, orders: r.orders }, null, 2));
await prisma.$disconnect();
process.exit(r.ok ? 0 : 1);
