/* 麓商联 · 正式版接口层（M1：登录、门店 / 个人账号、活动、申报、积分；M2：权益兑换；M3：页面内容、公益捐赠、入会申请、凭证上传）
 * config.js 的 LSL_CONFIG.api 有值时启用，在 store.js 之后加载，替换 window.LSL 中对应的方法；
 * 页面内容（规则、Banner、工作人员等）以服务端为准；后台还没保存过的项，规则 / 入会 / 关于 / Banner / 统计 / 商学院入口显示演示默认内容，
 * 工作人员 / 商友 / 轮值 / 对接事项显示为空（不展示演示里的虚构人员）。
 *
 * 读取保持同步：服务端数据拉回后写进 LSL.db() 的对应集合（users / merchants / members / tasks / claims / ledger / districts），
 * （以及 rewards / orders）页面照旧同步读取；写操作返回 Promise<{ ok, msg }>（不会 reject），完成后重新拉取并通过 onChange('remote') 通知页面重绘。
 * 积分、年度分项、等级以服务端返回为准，前端不计算。
 */
(function (global) {
  'use strict';
  var cfg = global.LSL_CONFIG || {}, LSL = global.LSL;
  if (!cfg.api || !LSL) return;

  var BASE = String(cfg.api).replace(/\/$/, '');
  var TOKEN_KEY = 'lsl-api-token', CUR_KEY = 'lsl-current-merchant';
  var EMPTY = { donation: 0, synergy: 0, community: 0 };
  // 服务端数据快照
  var S = { user: null, accounts: [], pendingBinds: [], pendingApps: [], stores: [], districts: [], tasks: [], claims: [], ledger: [], members: [], rewards: [], orders: [], content: null, charity: [], stats: null, forAccount: '' };
  var SEED = JSON.parse(JSON.stringify({ content: LSL.db().content, academy: LSL.db().academy })); // 演示默认内容
  var EMPTY_IF_MISSING = { staff: 1, friends: 1, rotation: 1, topics: 1 };
  var ORDER_ST = { pending: '待处理', processing: '处理中', done: '已完成', cancelled: '已取消' };
  var listeners = [];

  function ls(key, val) {
    try { if (val === undefined) return localStorage.getItem(key); if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) { return null; }
  }
  function ts(x) { return x ? Date.parse(x) : 0; }
  function emit() { listeners.forEach(function (fn) { fn('remote'); }); }
  function fail(msg) { return { ok: false, msg: msg }; }

  /* ---------- 请求 ---------- */
  // 统一返回 { ok, data } 或 { ok: false, code, msg }；401 视为登录失效
  function req(method, path, body, opt) {
    opt = opt || {};
    var headers = {}, token = ls(TOKEN_KEY), acct = opt.account === undefined ? curId() : opt.account;
    if (token) headers.Authorization = 'Bearer ' + token;
    if (token && acct) headers['X-Account-Id'] = acct;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    for (var h in opt.headers || {}) headers[h] = opt.headers[h];
    return fetch(BASE + path, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) })
      .then(function (res) {
        return res.json().catch(function () { return { ok: false, msg: '服务器开小差了，请稍后再试' }; }).then(function (j) {
          if (res.status === 401 && token) { ls(TOKEN_KEY, null); S.user = null; project(); emit(); }
          return j;
        });
      }, function () { return fail('网络异常，请检查网络后重试'); });
  }
  function get(path, opt) { return req('GET', path, undefined, opt); }
  function data(r, def) { return r && r.ok ? r.data : def; }

  /* ---------- 同步：服务端 → 本地集合 ---------- */
  function curId() {
    var id = ls(CUR_KEY);
    if (S.accounts.some(function (a) { return a.id === id; })) return id;
    return S.accounts[0] ? S.accounts[0].id : '';
  }
  function merchantOf(a) {
    return { id: a.id, kind: a.kind === 'person' ? 'person' : 'store', name: a.name, category: a.category || '', unit: a.unit || '', code: a.code || '', bindCode: a.bindCode || '',
      districts: a.district ? [a.district.id] : [], memberType: a.memberType || '', status: 'active', points: a.points || 0, sections: a.sections || EMPTY, level: a.level, year: a.year, createdAt: 0 };
  }
  function project() {
    var db = LSL.db(), u = S.user, cur = curId(), byId = {}, merchants = [];
    function put(m) { if (byId[m.id]) { var i = merchants.indexOf(byId[m.id]); merchants[i] = m; } else merchants.push(m); byId[m.id] = m; }
    db.districts = S.districts.map(function (d, i) { return { id: d.id, name: d.name, desc: '', order: i + 1, active: true }; });
    S.stores.forEach(function (s) { put(merchantOf(s)); });
    if (u) {
      S.accounts.forEach(function (a) { put(merchantOf(a)); });
      S.pendingBinds.forEach(function (p) { if (!byId[p.accountId]) put(merchantOf({ id: p.accountId, kind: 'store', name: p.accountName })); });
    }
    db.merchants = merchants;
    db.users = u ? [{ id: u.id, phone: u.phone, name: u.name || '' }] : [];
    var members = [];
    if (u) {
      S.accounts.forEach(function (a) {
        if (a.id === S.forAccount && S.members.length) return; // 当前门店用服务端的完整成员列表
        members.push({ id: 'me-' + a.id, userId: u.id, merchantId: a.id, role: a.role, status: 'active', createdAt: 0 });
      });
      S.pendingBinds.forEach(function (p) { members.push({ id: p.id, userId: u.id, merchantId: p.accountId, role: 'staff', status: 'pending', createdAt: ts(p.createdAt) }); });
      S.members.forEach(function (m) {
        var uid = m.me ? u.id : 'mu-' + m.id;
        if (!m.me) db.users.push({ id: uid, phone: m.phone, name: m.name || '' });
        members.push({ id: m.me ? 'me-' + S.forAccount : m.id, userId: uid, merchantId: S.forAccount, role: m.role, status: 'active', createdAt: ts(m.createdAt) });
      });
    }
    db.members = members;
    db.sessions = [];
    db.applications = u ? S.pendingApps.map(function (a) { return { id: a.id, name: a.name, userId: u.id, status: 'pending', createdAt: ts(a.createdAt) }; }) : [];
    db.tasks = S.tasks.map(function (t) {
      return { id: t.id, title: t.title, cat: t.cat, section: t.section, audience: t.audience, form: t.form, points: t.points, pointsText: t.pointsText, verify: t.verify,
        desc: t.desc, signup: t.signup, join: t.join, finish: t.finish, districts: (t.districts || []).map(function (d) { return d.id; }), active: true, createdAt: 0 };
    });
    var fa = S.forAccount;
    db.claims = S.claims.map(function (c) {
      return { id: c.id, merchantId: fa, userId: '', taskId: c.taskId, projectId: c.projectId || '', amount: c.amount || 0, section: c.section, title: c.title, points: c.points, note: c.note, image: (c.imageUrls || [])[0] || '',
        status: c.status, reason: c.reason || '', createdAt: ts(c.createdAt), reviewedAt: ts(c.reviewedAt) };
    });
    db.ledger = S.ledger.map(function (l) { return { id: l.id, merchantId: fa, type: l.type, section: l.section || '', points: l.points, title: l.title, createdAt: ts(l.createdAt) }; });
    projectContent(db);
    db.charity = S.charity.map(function (p, i) {
      return { id: p.id, title: p.title, org: p.org, summary: p.summary, desc: p.desc, guide: p.guide, target: p.target, raised: p.raised, donors: p.donors, image: p.image, active: true, order: i + 1 };
    });
    db.rewards = S.rewards.map(function (r) {
      return { id: r.id, name: r.name, desc: r.desc, category: r.category, audience: r.audience, cost: r.cost, stock: r.stock, cond: r.cond, valid: r.valid, active: true, createdAt: 0 };
    });
    db.orders = S.orders.map(function (o) {
      return { id: o.id, no: o.no, merchantId: fa, rewardId: o.rewardId, name: o.name, cost: o.cost, status: ORDER_ST[o.status] || o.status, reason: o.reason || '', createdAt: ts(o.createdAt) };
    });
  }

  // 页面内容：服务端有的用服务端，没有的按上面的规则处理；轮值商户显示保存时记下的门店名
  function projectContent(db) {
    var srv = S.content || {}, ct = {};
    Object.keys(SEED.content).forEach(function (k) {
      ct[k] = srv[k] !== undefined ? srv[k] : EMPTY_IF_MISSING[k] ? [] : JSON.parse(JSON.stringify(SEED.content[k]));
    });
    ct.rotation = (ct.rotation || []).map(function (r) { return r.name ? r : Object.assign({}, r, { name: r.merchantName || '' }); });
    db.content = ct;
    db.staff = srv.staff || [];
    var ac = srv.academy || SEED.academy;
    db.academy = { poster: ac.poster || '', qr: ac.qr || '', link: ac.link || '', courses: [] };
  }

  // 拉取当前身份下的全部数据；同一时间只跑一次，期间再次调用会排队到下一轮
  var running = null, again = false;
  function refresh() {
    if (running) { again = true; return running; }
    running = load().then(function () { running = null; if (again) { again = false; return refresh(); } });
    return running;
  }
  function load() {
    var token = ls(TOKEN_KEY);
    var me = token ? get('/me', { account: '' }) : Promise.resolve(null);
    return me.then(function (r) {
      if (r && r.ok) { S.user = r.data.user; S.accounts = r.data.accounts; S.pendingBinds = r.data.pendingBinds; S.pendingApps = r.data.pendingApplications; }
      else { S.user = null; S.accounts = []; S.pendingBinds = []; S.pendingApps = []; }
      var cur = S.user ? curId() : '';
      if (cur) ls(CUR_KEY, cur);
      var acct = S.accounts.filter(function (a) { return a.id === cur; })[0];
      return Promise.all([
        get('/districts', { account: '' }),
        get('/tasks', { account: cur }),
        S.user ? get('/stores', { account: '' }) : null,
        cur ? get('/claims/mine?size=100', { account: cur }) : null,
        cur ? get('/ledger?size=100', { account: cur }) : null,
        acct && acct.kind === 'store' ? get('/members', { account: cur }) : null,
        get('/rewards', { account: cur }),
        cur ? get('/orders/mine?size=100', { account: cur }) : null,
        get('/content', { account: '' }), get('/charity', { account: '' }), get('/stats', { account: '' })
      ]).then(function (x) {
        S.districts = data(x[0], S.districts);
        S.tasks = data(x[1], S.tasks);
        S.stores = data(x[2], []);
        S.claims = (data(x[3], {}).items) || [];
        S.ledger = (data(x[4], {}).items) || [];
        S.members = (data(x[5], {}).members) || [];
        S.rewards = data(x[6], S.rewards);
        S.orders = (data(x[7], {}).items) || [];
        S.content = data(x[8], S.content); S.charity = data(x[9], S.charity); S.stats = data(x[10], S.stats);
        S.forAccount = cur;
        project(); emit();
      });
    });
  }
  // 写操作成功后重新拉取，再把结果交给页面
  function after(r, extra) {
    if (!r.ok) return Promise.resolve(fail(r.msg || '操作失败'));
    return refresh().then(function () { var o = { ok: true, data: r.data }; for (var k in extra) o[k] = extra[k]; return o; });
  }

  /* ---------- 覆盖 LSL ---------- */
  LSL.API = true;
  LSL.onChange = function (fn) { listeners.push(fn); };
  LSL.me = function () { return S.user ? LSL.db().users[0] : null; };

  LSL.sendCode = function (phone) {
    if (!LSL.validPhone(phone)) return Promise.resolve(fail('请输入正确的手机号'));
    return req('POST', '/auth/sms', { phone: phone }, { account: '' }).then(function (r) {
      return r.ok ? { ok: true, wait: 60, devCode: r.data.devCode } : fail(r.msg);
    });
  };
  LSL.login = function (phone, code) {
    if (!LSL.validPhone(phone)) return Promise.resolve(fail('请输入正确的手机号'));
    return req('POST', '/auth/login', { phone: phone, code: code }, { account: '' }).then(function (r) {
      if (!r.ok) return fail(r.msg);
      ls(TOKEN_KEY, r.data.token);
      var isNew = !r.data.user.name && !r.data.accounts.length && !r.data.pendingBinds.length;
      return refresh().then(function () { return { ok: true, user: LSL.me(), isNew: isNew }; });
    });
  };
  LSL.logout = function () {
    if (ls(TOKEN_KEY)) req('POST', '/auth/logout', undefined, { account: '' });
    ls(TOKEN_KEY, null); ls(CUR_KEY, null);
    S.user = null; S.accounts = []; S.claims = []; S.ledger = []; S.members = []; S.stores = []; S.orders = [];
    project(); refresh();
  };
  LSL.switchMerchant = function (mid) { ls(CUR_KEY, mid); S.claims = []; S.ledger = []; S.members = []; S.orders = []; S.forAccount = mid; project(); refresh(); };
  LSL.setUserName = function (userId, name) {
    return req('PATCH', '/me', { name: name }, { account: '' }).then(function (r) { return after(r); });
  };
  LSL.createPersonal = function () {
    var existed = S.accounts.filter(function (a) { return a.kind === 'person'; }).length > 0;
    return req('POST', '/accounts/personal', {}, { account: '' }).then(function (r) {
      if (r.ok) ls(CUR_KEY, r.data.id);
      return after(r, { existed: existed });
    });
  };
  LSL.bindByCode = function (userId, mid, code) {
    return req('POST', '/bind/code', { code: String(code || '').trim(), accountId: mid || undefined }, { account: '' }).then(function (r) {
      if (r.ok) ls(CUR_KEY, r.data.id);
      return after(r);
    });
  };
  // 图片先上传到私有存储（返回 key），再随申报 / 绑定申请提交；没有图片时直接返回空数组
  function uploads(dataUrls) {
    var list = (dataUrls || []).filter(Boolean);
    return Promise.all(list.map(function (d) { return req('POST', '/uploads', { dataUrl: d }, { account: '' }); })).then(function (rs) {
      var bad = rs.filter(function (r) { return !r.ok; })[0];
      if (bad) return { ok: false, msg: bad.msg || '图片上传失败，请重试' };
      return { ok: true, keys: rs.map(function (r) { return r.data.key; }) };
    });
  }
  LSL.requestBind = function (userId, mid, note, photo) {
    return uploads([photo]).then(function (u) {
      if (!u.ok) return u;
      return req('POST', '/bind/request', { accountId: mid, note: String(note || ''), photoUrl: u.keys[0] || '' }, { account: '' }).then(function (r) { return after(r); });
    });
  };
  LSL.apply = function (d) {
    var body = { name: String(d.name || '').trim(), category: String(d.category || ''), contact: String(d.contact || '').trim(), phone: d.phone, unit: String(d.unit || '').trim() };
    if (d.districts && d.districts[0]) body.districtId = d.districts[0];
    return req('POST', '/applications', body, { account: '' }).then(function (r) { return after(r); });
  };
  LSL.submitClaim = function (d) {
    return uploads([d.image]).then(function (u) {
      if (!u.ok) return u;
      return req('POST', '/claims', { taskId: d.taskId, note: String(d.note || ''), imageUrls: u.keys }, { account: d.merchantId }).then(function (r) { return after(r, { claim: r.data }); });
    });
  };
  LSL.submitCharity = function (d) {
    var amount = Math.floor(Number(d.amount) || 0);
    if (!amount) return Promise.resolve(fail('请填写捐赠金额'));
    if (!d.image) return Promise.resolve(fail('请上传到账截图或捐赠证书'));
    return uploads([d.image]).then(function (u) {
      if (!u.ok) return u;
      return req('POST', '/claims/charity', { projectId: d.projectId, amount: amount, note: String(d.note || ''), imageUrls: u.keys }, { account: d.merchantId }).then(function (r) { return after(r, { claim: r.data }); });
    });
  };
  LSL.submitLead = function (d) {
    return req('POST', '/leads', { name: d.name, phone: d.phone, company: d.company, type: d.type }, { account: '' }).then(function (r) { return after(r); });
  };
  LSL.removeMember = function (id) {
    return req('DELETE', '/members/' + encodeURIComponent(id)).then(function (r) { return after(r); });
  };
  // 兑换：每次点击一个幂等键，网络重试不会重复扣分
  LSL.redeem = function (mid, rid) {
    var key = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    return req('POST', '/orders', { rewardId: rid }, { account: mid, headers: { 'Idempotency-Key': key } }).then(function (r) { return after(r, { order: r.data }); });
  };
  LSL.withdrawClaim = function (mid, cid) {
    return req('POST', '/claims/' + encodeURIComponent(cid) + '/withdraw', {}, { account: mid }).then(function (r) { return after(r); });
  };
  LSL.cancelMyOrder = function (mid, oid) {
    return req('POST', '/orders/' + encodeURIComponent(oid) + '/cancel', {}, { account: mid }).then(function (r) { return after(r); });
  };
  // 首页统计：自动统计项用服务端口径（GET /stats）
  LSL.statValue = function (st) {
    if (st.mode === 'manual') return st.value;
    var v = S.stats && S.stats[st.metric];
    return v == null ? '—' : Number(v).toLocaleString('en-US');
  };

  // 回到前台时刷新（后台审核结果、积分变化）
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') refresh(); });

  project();
  LSL.ready = refresh();
})(window);
