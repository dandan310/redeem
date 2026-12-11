import { buildApp } from './app.ts';
import { prisma } from './db.ts';
import { env } from './env.ts';
import { startJobs } from './jobs/index.ts';

const app = await buildApp();
const stopJobs = startJobs(app.log);

const shutdown = async () => {
  stopJobs();
  await app.close();
  await prisma.$disconnect();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: env.PORT, host: env.HOST });
