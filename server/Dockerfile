# 麓商联积分系统 · 服务端镜像（构建上下文为 server/）
# 用 tsx 直接运行 TypeScript（与开发一致，不另出编译产物）
FROM node:22-slim
ENV NODE_ENV=production PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@8.15.4
WORKDIR /app

COPY package.json pnpm-lock.yaml ./
# tsx / prisma 在 devDependencies：运行与执行迁移都需要，所以装全部依赖
RUN pnpm install --frozen-lockfile --prod=false

COPY prisma.config.ts tsconfig.json ./
COPY prisma ./prisma
RUN pnpm db:generate
COPY src ./src
COPY scripts ./scripts

RUN mkdir -p /app/uploads && chown -R node:node /app/uploads
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# 启动前执行迁移（多实例部署时改为在发布步骤里单独执行一次）
CMD ["sh", "-c", "pnpm db:deploy && pnpm start"]
