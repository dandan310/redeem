# 麓商联积分系统 · 正式版服务端

Node.js（TypeScript）+ Fastify + Prisma + PostgreSQL。方案见 [`../docs/正式版技术方案.md`](../docs/正式版技术方案.md)。

当前进度：**M1 核心闭环**（短信登录、门店绑定 / 入驻、个人账号、活动与申报、后台审核发分 / 撤回、积分明细与年度贡献值、后台登录与操作日志）。前端仍是演示版，尚未接入本服务。

## 本地运行

需要 Node 22+、pnpm、Docker。

```bash
# 1. 本地数据库（端口 54329）
docker run -d --name lsl-pg -e POSTGRES_USER=lsl -e POSTGRES_PASSWORD=lsl -e POSTGRES_DB=lsl -p 54329:5432 postgres:16-alpine

# 2. 安装与配置
pnpm install
cp .env.example .env          # 填 ADMIN_INIT_PASSWORD（至少 8 位，含字母和数字）

# 3. 建表、生成客户端、初始化管理员与商圈
pnpm db:deploy && pnpm db:generate && pnpm seed

# 4. 启动（默认 http://localhost:3000）
pnpm dev
```

- `SMS_MODE=dev` 时验证码不真正发送：打印在服务日志里，并在 `POST /api/auth/sms` 的返回中带 `devCode`（生产环境禁止此模式）。
- 首个超级管理员首次登录后必须先修改密码，其他接口才可用。

## 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm test` | 运行测试（自动重建独立的 `lsl_test` 库，需要上面的 Docker 数据库） |
| `pnpm typecheck` | 类型检查 |
| `pnpm db:migrate --name xxx` | 修改 `prisma/schema.prisma` 后生成并应用迁移 |
| `pnpm db:deploy` | 生产 / 测试环境执行迁移 |

## 约定

- 响应：成功 `{ ok: true, data }`，失败 `{ ok: false, code, msg }`，HTTP 状态码同步。
- 商户端：`Authorization: Bearer <token>`；需要账号的接口再带 `X-Account-Id`（门店或个人账号 id），服务端校验该用户确实绑定了这个账号。
- 后台：`/api/admin/*`，独立 token 与密钥。每个写操作都在同一事务里记一条 `audit_logs`。
- **积分只能经 `src/modules/points/service.ts` 修改**（`grant` / `revokeGrant`），保证可用积分、年度分项、流水三者在一个事务里同时变动；`reconcile()` 用于对账。
- 审核类操作用 `updateMany({ where: { id, status: 'pending' } })` 判断影响行数，防止重复审核。

## 接口（M1）

商户端：`POST /api/auth/sms` · `POST /api/auth/login` · `POST /api/auth/logout` · `GET/PATCH /api/me` · `POST /api/accounts/personal` · `POST /api/bind/code` · `POST /api/bind/request` · `POST /api/applications` · `GET /api/districts` · `GET /api/stores` · `GET /api/members` · `GET /api/tasks` · `GET /api/tasks/:id` · `POST /api/claims` · `GET /api/claims/mine` · `GET /api/ledger` · `GET /api/contrib`

后台：`POST /api/admin/auth/login|logout|password` · `GET /api/admin/me` · `GET /api/admin/claims` · `POST /api/admin/claims/:id/approve|reject|revoke` · `GET /api/admin/applications` · `POST /api/admin/applications/:id/review` · `GET /api/admin/members` · `POST /api/admin/members/:id/review` · `GET/POST/PATCH /api/admin/districts` · `GET/POST/PATCH /api/admin/tasks` · `POST /api/admin/tasks/:id/toggle` · `GET /api/admin/accounts` · `GET /api/admin/audit-logs`
