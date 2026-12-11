# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概况

麓商联商户积分系统**演示版**：纯前端静态站点，没有构建步骤、没有依赖、没有测试和 lint。所有文件直接被浏览器加载（ES5 风格 IIFE，`'use strict'`，不用模块 / 打包器）。界面文案、注释、提交信息都用中文。

产品说明、演示账号、积分规则、后台各栏目功能见 `README.md`；第一版功能清单见 `docs/`；正式版（Node.js + PostgreSQL + 阿里云）的架构、数据模型、接口与分期见 `docs/正式版技术方案.md`。改动功能时同步更新 README 中对应的描述。

## 本地运行

```bash
python3 -m http.server 8000
```

- 商户端：`http://localhost:8000/index.html`
- 运营后台：`http://localhost:8000/admin.html`（`#<栏目key>` 直达栏目，如 `#users`）

需通过 HTTP 打开：`file://` 下两个页面可能无法共享 localStorage。验证改动用浏览器打开页面检查即可。

## 架构

两个独立页面共用一个数据层，脚本按固定顺序加载：`store.js` → `fx.js` → `app.js` / `admin.js`。

- **`store.js` → `window.LSL`**：唯一的数据与业务逻辑层。整个数据库是一个 JSON 对象，存在 localStorage 键 `lsl-points-db-v7`；首次加载时由 `seed()` 生成演示数据。会话等另存于 `lsl-session`、`lsl-current-merchant`、`lsl-current-district`、`lsl-admin-session`、`lsl-sms`。
  - 读：`LSL.db()` 返回内存缓存；写：直接改对象后调用 `LSL.save()`，或调用封装好的业务方法（审核、发分、兑换、绑定门店、后台账号管理等）。业务方法统一返回 `{ ok, msg, ... }`。
  - `LSL.onChange(fn)`：本页保存（`'local'`）或另一个标签页通过 `storage` 事件改动（`'remote'`）时回调——商户端与后台就是靠它实时互通的。
  - **积分发放的不变式**：发分时必须同时更新 `merchant.points`（可用积分）、`merchant.sections[板块]`（分项），并写一条 `ledger` 流水；年度贡献值 = 三个分项之和（`LSL.annual`），兑换只扣可用积分、不扣贡献值。新增发分 / 撤回路径时沿用已有内部函数，不要单独改某一项。
  - 三大板块（`donation` / `synergy` / `community`）的名称、等级档位、各类枚举定义在文件顶部常量中，并通过 `LSL.SECTIONS` 等导出给两端；各板块的规则文案在 `db.content.rules`（后台可改，用 `LSL.rules()` 读取）。
  - 商圈：`db.districts`，门店 `merchant.districts` 只放一个商圈（单选，数组形式保留；`load()` 会把旧数据截成一个），活动 `task.districts` 为空表示全域活动；当前商圈用 `LSL.currentDistrict()` / `LSL.setDistrict()`。公益项目捐赠走 `LSL.submitCharity`（申报带 `projectId`，审核通过 / 撤回时同步项目已筹金额）。
  - **非商户个人用户**：个人账号也存在 `db.merchants` 里，`kind: 'person'`（`LSL.isPerson`），复用积分发放 / 申报 / 兑换路径；凡是“门店”含义的列表、统计、绑定都要用 `LSL.stores()` 排除个人账号。活动与权益的 `audience`（`all` / `merchant` / `person`）由 `LSL.audienceOk` 判断，`submitClaim` / `redeemInto` 内部也会校验。活动分类 `task.cat` 固定对应积分板块（`LSL.CAT_SECTION`），保存活动时 `section` 由分类决定。
  - 后台权限判断（`LSL.isSuper()`、至少保留一名超级管理员等）在 store 方法内部做，UI 层只负责隐藏入口。
  - 如果改动数据结构导致旧的 localStorage 数据不兼容，需要提升 `DB_KEY` 的版本号（并同步 README），或在控制台 `LSL.reset()` 恢复演示数据。
- **`app.js`（商户端）**：模拟手机外框内的单页应用。`state.tab` 为底部 4 个 tab，`state.stack` 为二级页面栈（`push` / `back`）；`VIEWS` 表把视图名映射到返回 HTML 字符串的函数，`render()` 整体重写 `#page` 的 `innerHTML`，然后运行 `LSLFX.run`。交互全部通过 `#page` 上的一个委托点击监听，按 `data-*` 属性分发（`data-push`、`data-go`、`data-claim`……）——新增按钮时要把属性加进那个 `closest(...)` 选择器列表。需要登录 / 绑定门店的操作包在 `need(fn)` 里。所有插值文本要过 `esc()`。
- **`admin.js`（运营后台）**：结构相同——`MENU` 定义侧栏，`cur` 由 URL hash 决定，`VIEWS[cur]()` 返回 HTML，`tabs` 记录各栏目内部子 tab（`data-tab="group:key"`），同样使用委托事件。`superOnly` 栏目对运营人员显示 403。
- **`fx.js` → `window.LSLFX`**：粒子汇聚成字、滚动进场（`.rv`）、彩纸礼花。元素加 `data-fx` + `data-fx-key`，同一 key 只播放一次（数值变化时换 key 才会重播）。尊重 `prefers-reduced-motion`。
- **视觉风格**：只保留「晶格」一套。`index.html` 固定 `<html data-theme="delaunay">`；`styles.css` 是基础结构与默认变量（含后台样式），`themes.css` 用 `[data-theme="delaunay"]` 覆盖变量并放置商户端的新组件样式。粒子颜色在 `app.js` 的 `TH` 中。

## 正式版服务端（`server/`）

Node.js + TypeScript + Fastify + Prisma 7（`@prisma/adapter-pg`）+ PostgreSQL，开发命令与接口列表见 `server/README.md`。本地数据库用 Docker（`lsl-pg`，端口 54329），`pnpm test` 会重建独立的 `lsl_test` 库并跑全部测试。

- 源码导入写 `.ts` 后缀（`allowImportingTsExtensions`，用 tsx 运行，不编译产物）；Prisma 客户端生成在 `src/generated/prisma`（不入库，改 schema 后 `pnpm db:generate`）。
- 积分只能经 `src/modules/points/service.ts` 修改：发分 `grant` / `revokeGrant`（与演示版的不变式相同），兑换 `spend` / `refund`（只动可用积分与流水）；年度分项按北京时间自然年存在 `account_year_sections`。改动积分路径后跑 `reconcile()`（测试里有）确认对账一致。
- 业务常量（板块、分类→板块、参与对象、等级）在 `src/lib/rules.ts`，与 `store.js` 顶部常量保持一致。
- 后台写操作在同一事务里调用 `audit()`；审核类操作用带状态条件的 `updateMany` 防止重复处理。
- 短信通知（`sms.notify`）在事务提交后调用，不放进事务里；图片读写只经 `src/lib/storage.ts`（`STORAGE=local|oss`）。部署文件在 `deploy/`，CI 在 `.github/workflows/server.yml`。

### 页面接入（`config.js` + `api.js` / `admin-api.js`）

- `index.html` 加载顺序：`config.js` → `store.js` → `api.js` → `fx.js` → `app.js`。`config.js` 的 `LSL_CONFIG.api` 为空是演示版；有值时 `store.js` 不读写 localStorage（每次用种子数据），`api.js` 覆盖 `window.LSL` 中登录、账号、绑定、入驻、活动、申报、积分、成员相关方法。
- `api.js` 把服务端数据写进 `LSL.db()` 的 `users / merchants / members / tasks / claims / ledger / districts / rewards / orders / charity / content / staff / academy`，页面读取仍是同步的；写方法返回 `Promise<{ ok, msg }>`（不 reject），完成后重新拉取并 `onChange('remote')`。`LSL.API` 为真表示接口模式，`LSL.ready` 为首轮拉取。
- `app.js` 调业务写方法一律用 `when(r, fn, btn)`，同时兼容演示版的同步返回。新增写操作时同样处理。
- 页面内容（规则、Banner、工作人员、商学院入口等）是服务端的「内容文档」（`GET /content`）；服务端还没有的 key 用种子数据兜底（工作人员 / 商友 / 轮值 / 对接事项为空）。凭证与绑定照片先 `POST /uploads` 存私有存储，提交时只传 key，读取时服务端返回带过期时间的签名地址。兑换走 `POST /orders`，`api.js` 每次点击生成一个 `Idempotency-Key`；订单状态在前端仍用中文（待处理 / 处理中 / 已完成 / 已取消），接口层与服务端英文枚举互转。
- 运营后台：`admin.html` 加载 `config.js` → `store.js` → `admin-api.js` → `fx.js` → `admin.js`。`admin-api.js` 覆盖后台登录、审核、商户 / 成员、商圈、活动、权益与订单、公益项目、商学院课程与到场发分、入会申请（`LSL.upsert` / `remove` 按集合走接口）、后台账号；内容文档仍由 `admin.js` 直接改 `db.content` / `db.staff` / `db.academy` 后调 `LSL.save()`，`admin-api.js` 比较差异、把变动的文档带版本号整份 PUT（其中 `data:` 图片先上传换成地址，SVG 先转 JPG），失败通过 `lsl-error` 事件提示；角色在前端仍叫 `ops`，与服务端 `operator` 互转。`admin.js` 里写操作用 `when()` / `saved()`（弹窗 `onSave` 可返回 Promise，失败返回 `false` 保持弹窗）；`API` 为真时隐藏删除等服务端不支持的入口；还没接入接口的栏目放进 `LOCAL_ONLY`（目前为空），顶部会提示演示数据。

## 注意

这是演示版：验证码固定 `1234`、密码在前端用同步 SHA-256 校验、会话存在浏览器本地。不要把这些当作可上线的实现；README 末尾列出了正式版需要迁到服务端的部分。
