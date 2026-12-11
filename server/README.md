# 麓商联积分系统 · 正式版服务端

Node.js（TypeScript）+ Fastify + Prisma + PostgreSQL。方案见 [`../docs/正式版技术方案.md`](../docs/正式版技术方案.md)。

当前进度：**M1 核心闭环**（短信登录、门店绑定 / 入驻、个人账号、活动与申报、后台审核发分 / 撤回、积分明细与年度贡献值、后台登录与操作日志）+ **M2 权益兑换**（权益管理、兑换下单（幂等、并发不超兑 / 不超扣）、订单流转与取消退分、对账）。商户端（`api.js`）与运营后台（`admin-api.js`）页面已接入；公益、商学院、Banner、内容等栏目仍是演示数据（M3）。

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

### 页面联调（商户端 + 运营后台）

```bash
pnpm dev-data                 # 示例活动与 6 家门店（打印各店绑定码），可重复执行，生产环境拒绝
WEB_ROOT=.. pnpm dev          # 由本服务同时提供页面：http://localhost:3000/ 与 /admin.html
```

- `WEB_ROOT` 指向仓库根目录时，服务端提供商户端与运营后台页面，并让 `/config.js` 返回 `{ api: '/api' }` 打开接口模式；只放行根目录的 html / js / css 与 `assets/`，仓库其他文件一律 404。
- 运营后台用 `pnpm seed` 建的超级管理员登录（首次登录须改密）；接口模式下尚未接入的栏目顶部有提示，修改不保存。
- 直接用 `python3 -m http.server` 打开仓库根目录时 `config.js` 的 `api` 为空，仍是演示版。
- 生产环境由 Nginx 提供静态文件并反代 `/api`，部署时把 `config.js` 的 `api` 改成 `'/api'`。

## 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm test` | 运行测试（自动重建独立的 `lsl_test` 库，需要上面的 Docker 数据库） |
| `pnpm typecheck` | 类型检查 |
| `pnpm dev-data` | 写入本地联调示例数据（活动、权益、门店） |
| `pnpm reconcile` | 手动对账（积分 = 流水合计、年度分项、订单扣分 / 退回流水），不一致时退出码 1；服务内的定时任务也会跑同一检查 |
| `pnpm db:migrate --name xxx` | 修改 `prisma/schema.prisma` 后生成并应用迁移 |
| `pnpm db:deploy` | 生产 / 测试环境执行迁移 |

## 约定

- 响应：成功 `{ ok: true, data }`，失败 `{ ok: false, code, msg }`，HTTP 状态码同步。
- 商户端：`Authorization: Bearer <token>`；需要账号的接口再带 `X-Account-Id`（门店或个人账号 id），服务端校验该用户确实绑定了这个账号。
- 后台：`/api/admin/*`，独立 token 与密钥。每个写操作都在同一事务里记一条 `audit_logs`。
- **积分只能经 `src/modules/points/service.ts` 修改**（发分 `grant` / `revokeGrant`；兑换 `spend` / `refund` 只动可用积分与流水、不动年度分项），保证在调用方的同一个事务里一起变动；`reconcile()` 用于对账。
- 兑换：同一事务里条件扣库存（`stock > 0`）→ 建订单 → 条件扣分（`points >= cost`），任一步失败整体回滚；`Idempotency-Key` 请求头（按账号唯一）保证重试 / 连点只生成一笔订单。数据库另有 `stock >= 0` 的 CHECK 约束兜底。
- 审核类操作用 `updateMany({ where: { id, status: 'pending' } })` 判断影响行数，防止重复审核。

## 接口（M1 / M2）

商户端：`POST /api/auth/sms` · `POST /api/auth/login` · `POST /api/auth/logout` · `GET/PATCH /api/me` · `POST /api/accounts/personal` · `POST /api/bind/code` · `POST /api/bind/request` · `POST /api/applications` · `GET /api/districts` · `GET /api/stores` · `GET /api/members` · `DELETE /api/members/:id`（店长移除店员） · `GET /api/tasks` · `GET /api/tasks/:id` · `POST /api/claims` · `GET /api/claims/mine` · `GET /api/ledger` · `GET /api/contrib` · `GET /api/rewards` · `POST /api/orders`（带 `Idempotency-Key`）· `GET /api/orders/mine`

后台：`POST /api/admin/auth/login|logout|password` · `GET /api/admin/me` · `GET /api/admin/claims` · `POST /api/admin/claims/:id/approve|reject|revoke` · `GET /api/admin/applications` · `POST /api/admin/applications/:id/review` · `GET /api/admin/members` · `POST /api/admin/members/:id/review` · `GET/POST/PATCH /api/admin/districts` · `GET/POST/PATCH /api/admin/tasks` · `POST /api/admin/tasks/:id/toggle` · `GET/POST /api/admin/accounts` · `PATCH /api/admin/accounts/:id` · `POST /api/admin/accounts/:id/bind-code/reset` · `PATCH/DELETE /api/admin/members/:id` · `POST /api/admin/users/:id/force-logout` · `GET/POST /api/admin/admins`、`PATCH /api/admin/admins/:id`、`POST /api/admin/admins/:id/reset-password|status`（仅超级管理员）· `GET/POST /api/admin/rewards`、`PATCH /api/admin/rewards/:id`、`POST /api/admin/rewards/:id/toggle` · `GET /api/admin/orders`、`PATCH /api/admin/orders/:id { status, reason }`（待处理 → 处理中 → 已完成；未完成可取消，取消时同一事务退回积分与库存）· `GET /api/admin/audit-logs`
