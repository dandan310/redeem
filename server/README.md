# 麓商联积分系统 · 正式版服务端

Node.js（TypeScript）+ Fastify + Prisma + PostgreSQL。方案见 [`../docs/正式版技术方案.md`](../docs/正式版技术方案.md)。

当前进度：**M1 核心闭环**（短信登录、门店绑定 / 入驻、个人账号、活动与申报、后台审核发分 / 撤回、积分明细与年度贡献值、后台登录与操作日志）+ **M2 权益兑换**（权益管理、兑换下单（幂等、并发不超兑 / 不超扣）、订单流转与取消退分、对账）+ **M3 内容运营**（内容文档：规则 / Banner / 工作人员 / 商学院入口等，公益项目与捐赠折算，商学院到场发分，入会申请，首页统计，图片上传）。商户端（`api.js`）与运营后台（`admin-api.js`）页面已全部接入。

**M4 上线准备**（代码部分）：阿里云短信（验证码 + 审核 / 兑换通知）、阿里云 OSS 图片存储、后台数据统计与 CSV 导出、Docker 镜像、Nginx 配置、数据库备份脚本、GitHub Actions 测试。还需要麓湖与阿里云侧提供的见下方「上线清单」。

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
pnpm dev-data                 # 示例活动、权益、公益项目、课程与 6 家门店（打印各店绑定码），可重复执行，生产环境拒绝
WEB_ROOT=.. pnpm dev          # 由本服务同时提供页面：http://localhost:3000/ 与 /admin.html
```

- `WEB_ROOT` 指向仓库根目录时，服务端提供商户端与运营后台页面，并让 `/config.js` 返回 `{ api: '/api' }` 打开接口模式；只放行根目录的 html / js / css 与 `assets/`，仓库其他文件一律 404。
- 运营后台用 `pnpm seed` 建的超级管理员登录（首次登录须改密）。页面内容在后台保存过一次后才存到服务端，之前商户端显示演示默认内容。
- 上传的图片存在 `UPLOAD_DIR`（默认 `server/uploads/`，不入库）；M4 换成阿里云 OSS 时只改 `src/lib/storage.ts`。
- 直接用 `python3 -m http.server` 打开仓库根目录时 `config.js` 的 `api` 为空，仍是演示版。
- 生产环境由 Nginx 提供静态文件并反代 `/api`，部署时把 `config.js` 的 `api` 改成 `'/api'`。

## 上线

部署文件在仓库根目录 `deploy/`：

- `server/Dockerfile`：服务端镜像，启动时先执行 `prisma migrate deploy`（多实例时改为发布步骤里执行一次）；`deploy/docker-compose.yml` 在 ECS 上运行它，只监听本机 3000 端口。
- `deploy/nginx.conf`：HTTPS、静态页面（只放行页面文件与 `assets/`）、`/api` 反代、上传大小限制。部署页面时把 `config.js` 的 `api` 改成 `'/api'`。
- `deploy/backup.sh`：每日 `pg_dump` 逻辑备份（可选上传 OSS），保留 14 天；RDS 自带的自动备份仍然开启。
- `.github/workflows/server.yml`：推送 `server/` 改动时跑类型检查与全部测试。

生产环境 `.env`：`NODE_ENV=production`、RDS 地址、两个随机 JWT 密钥（各 32 位以上且不同）、`TRUST_PROXY=true`、`SMS_MODE=aliyun` 与短信配置、`STORAGE=oss` 与 OSS 配置。配置不全时服务拒绝启动。

短信模板（在阿里云控制台申请，签名用麓湖资质；变量名必须一致，变量值超过 20 字会截断）：

| 环境变量 | 类型 | 模板示例 |
|---|---|---|
| `SMS_TPL_CODE` | 验证码 | 您的验证码为 ${code}，5 分钟内有效，请勿泄露。 |
| `SMS_TPL_REVIEW` | 通知 | 您提交的“${title}”${result}，详情请登录麓商联查看。 |
| `SMS_TPL_ORDER` | 通知 | 您兑换的“${title}”${status}，详情请登录麓商联查看。 |

**目前的规则：短信只用于注册登录**，只申请 `SMS_TPL_CODE` 一个模板，`SMS_TPL_REVIEW` / `SMS_TPL_ORDER` 留空（留空即不发）。以后需要时再申请模板填上：审核类通知覆盖入驻申请、门店绑定、积分申报（通过 / 退回）；兑换通知覆盖处理中、已完成、已取消（退回积分）。通知在事务提交后发送，失败只记日志。

**H5 测试环境**（单台服务器，数据库也跑在 Docker 里，不开 RDS / OSS）：见 [`deploy/H5测试环境部署.md`](../deploy/H5测试环境部署.md)。

OSS：Bucket 设为私有；`public/` 前缀的对象上传时设为公共读（Banner、海报等），`private/` 只通过 1 小时有效的签名地址访问。图片仍经服务端上传（≤ 3 MB，服务端校验文件头），没有用前端直传。

**上线清单（需要麓湖 / 阿里云侧）**：备案子域名与 DNS、SSL 证书；短信签名资质与验证码模板审核；阿里云 RAM 子账号（短信 + OSS 权限）、OSS Bucket（与 ECS 同地域）、RDS PostgreSQL 16；首个超级管理员密码；真实门店 / 商圈 / 店长手机号数据（导入脚本待数据格式确定后编写）；基金会月度捐赠数据格式（对账导入同上）；小程序业务域名配置。上线前做一次压测与备份恢复演练（`pg_restore` 到临时库后跑 `pnpm reconcile`）。

## 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm test` | 运行测试（自动重建独立的 `lsl_test` 库，需要上面的 Docker 数据库） |
| `pnpm typecheck` | 类型检查 |
| `pnpm dev-data` | 写入本地联调示例数据（活动、权益、公益项目、课程、门店） |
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
- 图片：商户 `POST /api/uploads`、后台 `POST /api/admin/uploads`，请求体 `{ dataUrl }`（JPG / PNG / WebP，≤ 3 MB，按文件头校验）。数据库只存 key：`public/…` 直接以 `/api/files/public/…` 访问；`private/u-<userId>/…`（申报凭证、绑定照片）只能由上传者本人引用，读取时返回 1 小时有效的签名地址。
- 内容文档（`contents` 表，一个 key 一份 JSON）：`PUT /api/admin/contents/:key { value, version }` 整份覆盖，`version` 与当前不一致返回 409（新建传 0）；图片字段只接受本系统公开文件、`assets/` 或 https 地址，链接字段不能含空格 / 引号。
- 公益捐赠：申报金额存为分；审核时不改分值则按年度累计折算（每 100 元 10 分，零头记入 `account_year_sections.donation_carry`，跨年清零），并计入项目已筹金额与人次，撤回时扣回。
- 商学院到场发分：`course_awards` 以（课程, 门店）为主键，同一门店同一课程只发一次。

## 接口（M1–M4）

商户端：`POST /api/auth/sms` · `POST /api/auth/login` · `POST /api/auth/logout` · `GET/PATCH /api/me` · `POST /api/accounts/personal` · `POST /api/bind/code` · `POST /api/bind/request` · `POST /api/applications` · `GET /api/districts` · `GET /api/stores` · `GET /api/members` · `DELETE /api/members/:id`（店长移除店员） · `GET /api/tasks` · `GET /api/tasks/:id` · `POST /api/claims` · `POST /api/claims/:id/withdraw`（审核前撤回） · `GET /api/claims/mine` · `GET /api/ledger` · `GET /api/contrib` · `GET /api/rewards` · `POST /api/orders`（带 `Idempotency-Key`）· `POST /api/orders/:id/cancel`（待处理时自行取消，退回积分与库存） · `GET /api/orders/mine` · `POST /api/uploads` · `GET /api/files/*` · `GET /api/content` · `GET /api/charity` · `POST /api/claims/charity` · `GET /api/stats` · `POST /api/leads`（游客可提交）

后台：`POST /api/admin/auth/login|logout|password` · `GET /api/admin/me` · `GET /api/admin/claims` · `POST /api/admin/claims/:id/approve|reject|revoke` · `GET /api/admin/applications` · `POST /api/admin/applications/:id/review` · `GET /api/admin/members` · `POST /api/admin/members/:id/review` · `GET/POST/PATCH /api/admin/districts` · `GET/POST/PATCH /api/admin/tasks` · `POST /api/admin/tasks/:id/toggle` · `GET/POST /api/admin/accounts` · `PATCH /api/admin/accounts/:id` · `POST /api/admin/accounts/:id/bind-code/reset` · `PATCH/DELETE /api/admin/members/:id` · `POST /api/admin/users/:id/force-logout` · `GET/POST /api/admin/admins`、`PATCH /api/admin/admins/:id`、`POST /api/admin/admins/:id/reset-password|status`（仅超级管理员）· `GET/POST /api/admin/rewards`、`PATCH /api/admin/rewards/:id`、`POST /api/admin/rewards/:id/toggle` · `GET /api/admin/orders`、`PATCH /api/admin/orders/:id { status, reason }`（待处理 → 处理中 → 已完成；未完成可取消，取消时同一事务退回积分与库存）· `POST /api/admin/uploads` · `GET /api/admin/contents`、`PUT /api/admin/contents/:key` · `GET/POST /api/admin/charity`、`PATCH /api/admin/charity/:id`、`PATCH /api/admin/charity/:id/meta`（上下线 / 排序）· `GET/POST /api/admin/courses`、`PATCH/DELETE /api/admin/courses/:id`（已发分的不能删）、`POST /api/admin/courses/:id/award { accountIds }` · `GET /api/admin/leads`、`PATCH /api/admin/leads/:id { status, note }`（通过时该手机号绑定的门店标记会员）· `GET /api/admin/stats/overview` · `GET /api/admin/stats/export?type=accounts|ledger|claims|orders|leads&from=&to=`（CSV，Excel 可直接打开，导出记操作日志）· `GET /api/admin/audit-logs`
