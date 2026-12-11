/* 麓商联 · 运营后台接口层（M1：登录、审核中心、商户 / 个人账号、门店成员、商圈、活动、后台账号、操作日志；M2：权益、兑换订单）
 * config.js 的 LSL_CONFIG.api 有值时启用，在 store.js 之后加载，替换 window.LSL 中对应的方法。
 * 与商户端 api.js 相同的做法：服务端数据写进 LSL.db() 的对应集合，页面同步读取；写操作返回 Promise<{ ok, msg }>（不会 reject），
 * 完成后重新拉取并 onChange('remote')。公益、商学院、Banner、内容、工作人员、入会申请仍是本地演示数据（刷新即恢复）。
 */
(function (global) {
  'use strict';
  var cfg = global.LSL_CONFIG || {}, LSL = global.LSL;
  if (!cfg.api || !LSL) return;

  var BASE = String(cfg.api).replace(/\/$/, '') + '/admin';
  var TOKEN_KEY = 'lsl-admin-token';
  var EMPTY = { donation: 0, synergy: 0, community: 0 };
  // 服务端角色 operator ↔ 演示版 ops
  var ROLE_IN = { 'super': 'super', operator: 'ops' }, ROLE_OUT = { 'super': 'super', ops: 'operator' };
  var S = { admin: null, admins: [], pending: [], recent: [], apps: [], binds: [], stores: [], persons: [], districts: [], tasks: [], logs: [], rewards: [], orders: [] };
  var ORDER_ST = { pending: '待处理', processing: '处理中', done: '已完成', cancelled: '已取消' }, ORDER_KEY = { '待处理': 'pending', '处理中': 'processing', '已完成': 'done', '已取消': 'cancelled' };
  var listeners = [];

  function ls(key, val) {
    try { if (val === undefined) return localStorage.getItem(key); if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) { return null; }
  }
  function ts(x) { return x ? Date.parse(x) : 0; }
  function emit() { listeners.forEach(function (fn) { fn('remote'); }); }
  function fail(msg) { return { ok: false, msg: msg }; }

  function req(method, path, body) {
    var headers = {}, token = ls(TOKEN_KEY);
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(BASE + path, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) })
      .then(function (res) {
        return res.json().catch(function () { return fail('服务器开小差了，请稍后再试'); }).then(function (j) {
          if (res.status === 401 && token) { ls(TOKEN_KEY, null); S.admin = null; project(); emit(); }
          return j;
        });
      }, function () { return fail('网络异常，请检查网络后重试'); });
  }
  function get(path) { return req('GET', path); }
  function items(r) { return r && r.ok ? (r.data.items || r.data) : []; }

  /* ---------- 服务端 → 本地集合 ---------- */
  function adminOf(a) { return { id: a.id, username: a.username, name: a.name || a.username, phone: a.phone || '', role: ROLE_IN[a.role] || 'ops', status: a.status, mustChange: a.mustChange, lastLoginAt: ts(a.lastLoginAt), createdAt: ts(a.createdAt) }; }
  function merchantOf(a) {
    return { id: a.id, kind: a.kind === 'person' ? 'person' : 'store', name: a.name, category: a.category || '', unit: a.unit || '', code: a.code || '', bindCode: a.bindCode || '',
      contact: a.contact || '', phone: a.phone || '', districts: a.district ? [a.district.id] : [], memberType: a.memberType || '', status: a.status || 'active',
      points: a.points || 0, sections: a.sections || EMPTY, memberCount: a.members || 0, createdAt: ts(a.createdAt) };
  }
  function project() {
    var db = LSL.db(), merchants = [], byId = {}, users = [], uById = {};
    function put(m) { if (!byId[m.id]) { byId[m.id] = m; merchants.push(m); } }
    function user(u) { if (u && !uById[u.id]) { uById[u.id] = { id: u.id, phone: u.phone || '', name: u.name || '', lastLoginAt: ts(u.lastLoginAt) }; users.push(uById[u.id]); } return u ? u.id : ''; }
    S.stores.concat(S.persons).forEach(function (a) { put(merchantOf(a)); });
    // 列表只取了前 100 个账号；申报 / 绑定里引用到的其他账号补一个简要条目
    function ref(a) { if (a) put(merchantOf({ id: a.id, kind: a.kind, name: a.name, code: a.code })); return a ? a.id : ''; }

    db.districts = S.districts.map(function (d) { return { id: d.id, name: d.name, desc: '', order: d.sort, active: d.active }; });
    db.claims = S.pending.concat(S.recent.filter(function (c) { return c.status !== 'pending'; })).map(function (c) {
      return { id: c.id, merchantId: ref(c.account), userId: user(c.user && { id: 'u-' + c.id, phone: c.user.phone, name: c.user.name }), taskId: c.taskId, section: c.section, title: c.title,
        points: c.points, note: c.note || '', image: (c.imageUrls || [])[0] || '', status: c.status, reason: c.reason || '', createdAt: ts(c.createdAt), reviewedAt: ts(c.reviewedAt) };
    });
    db.applications = S.apps.map(function (a) {
      return { id: a.id, name: a.name, category: a.category, unit: a.unit, contact: a.contact, phone: a.phone, districts: a.districtId ? [a.districtId] : [], status: a.status, createdAt: ts(a.createdAt) };
    });
    db.members = S.binds.map(function (m) {
      return { id: m.id, userId: user(m.user), merchantId: ref(m.account), role: m.role, status: m.status, note: m.note || '', photo: m.photoUrl || '', createdAt: ts(m.createdAt) };
    });
    db.merchants = merchants;
    db.users = users;
    db.tasks = S.tasks.map(function (t) {
      return { id: t.id, title: t.title, cat: t.cat, section: t.section, audience: t.audience, form: t.form, points: t.points, pointsText: t.pointsText, verify: t.verify, desc: t.desc,
        signup: t.signup, join: t.join, finish: t.finish, districts: (t.districts || []).map(function (d) { return d.id; }), active: t.active, sort: t.sort, createdAt: ts(t.createdAt) };
    });
    db.rewards = S.rewards.map(function (r) {
      return { id: r.id, name: r.name, desc: r.desc, category: r.category, audience: r.audience, cost: r.cost, stock: r.stock, cond: r.cond, valid: r.valid, active: r.active, sort: r.sort, createdAt: ts(r.createdAt) };
    });
    db.orders = S.orders.map(function (o) {
      return { id: o.id, no: o.no, merchantId: ref(o.account), rewardId: o.rewardId, name: o.name, cost: o.cost, status: ORDER_ST[o.status] || o.status, reason: o.reason || '', createdAt: ts(o.createdAt) };
    });
    db.admins = S.admins.map(adminOf);
    db.adminLogs = S.logs.map(function (l) {
      var d = l.detail || {}, what = d.name || d.title || d.username || '';
      return { id: l.id, adminName: l.admin ? (l.admin.name || l.admin.username) : '系统', action: l.action + (what ? '：' + what : ''), createdAt: ts(l.createdAt) };
    });
    db.ledger = []; db.sessions = [];
  }

  var running = null, again = false;
  function refresh() {
    if (running) { again = true; return running; }
    running = load().then(function () { running = null; if (again) { again = false; return refresh(); } });
    return running;
  }
  function load() {
    if (!ls(TOKEN_KEY)) { S.admin = null; project(); emit(); return Promise.resolve(); }
    return get('/me').then(function (r) {
      S.admin = r && r.ok ? r.data : null;
      if (!S.admin || S.admin.mustChange) { project(); emit(); return; } // 未改初始密码时其他接口都会拒绝
      var sup = S.admin.role === 'super';
      return Promise.all([
        get('/claims?status=pending&size=100'), get('/claims?size=30'), get('/applications?status=pending&size=100'), get('/members?status=pending&size=100'),
        get('/accounts?kind=store&size=100'), get('/accounts?kind=person&size=100'), get('/districts'), get('/tasks?size=100'),
        sup ? get('/admins') : null, sup ? get('/audit-logs?size=50') : null,
        get('/rewards'), get('/orders?size=100')
      ]).then(function (x) {
        S.pending = items(x[0]); S.recent = items(x[1]); S.apps = items(x[2]); S.binds = items(x[3]);
        S.stores = items(x[4]); S.persons = items(x[5]); S.districts = items(x[6]); S.tasks = items(x[7]);
        S.admins = items(x[8]); S.logs = items(x[9]);
        S.rewards = items(x[10]); S.orders = items(x[11]);
        project(); emit();
      });
    });
  }
  function after(r, extra) {
    if (!r || !r.ok) return Promise.resolve(fail((r && r.msg) || '操作失败'));
    return refresh().then(function () { var o = { ok: true, data: r.data }; for (var k in extra) o[k] = extra[k]; return o; });
  }
  function post(path, body) { return req('POST', path, body === undefined ? {} : body); }
  function id(x) { return encodeURIComponent(x); }

  /* ---------- 覆盖 LSL ---------- */
  var orig = { upsert: LSL.upsert, remove: LSL.remove, log: LSL.log };
  LSL.API = true;
  LSL.onChange = function (fn) { listeners.push(fn); };
  LSL.admin = function () { return S.admin ? adminOf(S.admin) : null; };
  LSL.isSuper = function () { return !!(S.admin && S.admin.role === 'super'); };

  LSL.adminLogin = function (username, pw) {
    return req('POST', '/auth/login', { username: String(username || '').trim(), password: String(pw || '') }).then(function (r) {
      if (!r.ok) return fail(r.msg);
      ls(TOKEN_KEY, r.data.token); S.admin = r.data.admin;
      return refresh().then(function () { return { ok: true, admin: adminOf(r.data.admin) }; });
    });
  };
  LSL.adminLogout = function () {
    if (ls(TOKEN_KEY)) post('/auth/logout');
    ls(TOKEN_KEY, null); S.admin = null; project();
  };
  LSL.changeOwnPassword = function (oldPw, newPw) {
    return post('/auth/password', { oldPassword: oldPw, newPassword: newPw }).then(function (r) { return after(r); });
  };
  // 操作日志由服务端在每个写操作里记录
  LSL.log = function () {};

  /* 审核中心 */
  LSL.approveClaim = function (cid, pts) {
    var n = pts === '' || pts == null ? undefined : Number(pts);
    return post('/claims/' + id(cid) + '/approve', n === undefined ? {} : { points: n }).then(function (r) { return after(r, { points: r.ok ? r.data.points : 0 }); });
  };
  LSL.rejectClaim = function (cid, reason) { return post('/claims/' + id(cid) + '/reject', { reason: String(reason || '') }).then(function (r) { return after(r); }); };
  LSL.revokeClaim = function (cid, reason) { return post('/claims/' + id(cid) + '/revoke', { reason: String(reason || '') }).then(function (r) { return after(r); }); };
  LSL.reviewApplication = function (aid, pass) {
    var a = LSL.find('applications', aid);
    return post('/applications/' + id(aid) + '/review', { pass: !!pass }).then(function (r) { return after(r, { name: a ? a.name : '' }); });
  };
  LSL.reviewMember = function (mid, pass) { return post('/members/' + id(mid) + '/review', { pass: !!pass }).then(function (r) { return after(r); }); };

  /* 商户与成员 */
  function accountBody(d) {
    return { name: String(d.name || '').trim(), category: String(d.category || ''), unit: String(d.unit || ''), contact: String(d.contact || ''),
      districtId: (d.districts || [])[0] || null, memberType: d.memberType || '' };
  }
  LSL.addMerchant = function (d) {
    return post('/accounts', accountBody(d)).then(function (r) { return after(r, { bindCode: r.ok ? r.data.bindCode : '' }); });
  };
  LSL.resetBindCode = function (mid) { return post('/accounts/' + id(mid) + '/bind-code/reset').then(function (r) { return after(r, { bindCode: r.ok ? r.data.bindCode : '' }); }); };
  // 门店成员按需拉取（列表只含待审核的绑定申请）
  LSL.storeMembers = function (mid) {
    return get('/members?status=active&size=100&accountId=' + id(mid)).then(function (r) {
      return items(r).map(function (m) {
        return { id: m.id, userId: m.user.id, phone: m.user.phone, name: m.user.name || '', lastLoginAt: ts(m.user.lastLoginAt), role: m.role, status: m.status };
      });
    });
  };
  LSL.setMemberRole = function (mid, role) { return req('PATCH', '/members/' + id(mid), { role: role }).then(function (r) { return after(r); }); };
  LSL.removeMember = function (mid) { return req('DELETE', '/members/' + id(mid)).then(function (r) { return after(r); }); };
  LSL.forceLogout = function (userId) { return post('/users/' + id(userId) + '/force-logout').then(function (r) { return after(r); }); };

  /* 商圈 / 活动 / 商户编辑：走接口；其余集合仍是本地演示数据 */
  function taskBody(t) {
    return { title: t.title, cat: t.cat, audience: t.audience || 'all', form: t.form || '', points: Number(t.points) || 0, pointsText: t.pointsText || '', verify: t.verify || '', desc: t.desc || '',
      signup: t.signup || '', join: t.join || '', finish: t.finish || '', districtIds: t.districts || [], active: t.active !== false };
  }
  LSL.upsert = function (list, item) {
    if (list === 'districts') {
      var body = {};
      if (item.name !== undefined) body.name = item.name;
      if (item.active !== undefined) body.active = !!item.active;
      if (item.order !== undefined) body.sort = Number(item.order) || 0;
      var p = item.id ? req('PATCH', '/districts/' + id(item.id), body) : post('/districts', body);
      return p.then(function (r) { return after(r); });
    }
    if (list === 'tasks') {
      if (item.id && item.title === undefined) { // 只切换状态
        var cur = LSL.find('tasks', item.id);
        if (cur && cur.active === !!item.active) return Promise.resolve({ ok: true });
        return post('/tasks/' + id(item.id) + '/toggle').then(function (r) { return after(r); });
      }
      return (item.id ? req('PATCH', '/tasks/' + id(item.id), taskBody(item)) : post('/tasks', taskBody(item))).then(function (r) { return after(r); });
    }
    if (list === 'rewards') {
      if (item.id && item.name === undefined) { // 只切换上下架
        var rw = LSL.find('rewards', item.id);
        if (rw && rw.active === !!item.active) return Promise.resolve({ ok: true });
        return post('/rewards/' + id(item.id) + '/toggle').then(function (r) { return after(r); });
      }
      var rb = { name: item.name, desc: item.desc || '', category: item.category || '', audience: item.audience || 'all', cost: Number(item.cost) || 0, stock: Number(item.stock) || 0,
        cond: item.cond || '', valid: item.valid || '', active: item.active !== false };
      return (item.id ? req('PATCH', '/rewards/' + id(item.id), rb) : post('/rewards', rb)).then(function (r) { return after(r); });
    }
    if (list === 'merchants') {
      var b = {};
      ['name', 'category', 'unit', 'contact', 'memberType'].forEach(function (k) { if (item[k] !== undefined) b[k] = String(item[k] || ''); });
      if (item.districts) b.districtId = item.districts[0] || null;
      return req('PATCH', '/accounts/' + id(item.id), b).then(function (r) { return after(r); });
    }
    return orig.upsert(list, item);
  };
  LSL.remove = function (list, rid) {
    if (list === 'tasks' || list === 'districts' || list === 'merchants' || list === 'rewards') return Promise.resolve(fail('正式版不支持删除，请改为停用 / 下架'));
    return orig.remove(list, rid);
  };

  /* 后台账号（仅超级管理员） */
  LSL.addAdmin = function (d) {
    return post('/admins', { username: String(d.username || '').trim(), name: String(d.name || '').trim(), phone: String(d.phone || ''), role: ROLE_OUT[d.role] || 'operator', password: String(d.password || '') })
      .then(function (r) { return after(r, r.ok ? { admin: adminOf(r.data.admin), password: r.data.password } : {}); });
  };
  LSL.updateAdmin = function (aid, d) {
    return req('PATCH', '/admins/' + id(aid), { name: String(d.name || '').trim(), phone: String(d.phone || ''), role: ROLE_OUT[d.role] || 'operator' }).then(function (r) { return after(r); });
  };
  LSL.resetAdminPassword = function (aid) { return post('/admins/' + id(aid) + '/reset-password').then(function (r) { return after(r, { password: r.ok ? r.data.password : '' }); }); };
  LSL.setAdminStatus = function (aid, status) { return post('/admins/' + id(aid) + '/status', { status: status }).then(function (r) { return after(r); }); };
  LSL.deleteAdmin = function () { return Promise.resolve(fail('正式版不删除后台用户（保留操作记录），请改为停用')); };
  /* 兑换订单：取消时服务端同一事务退回积分与库存 */
  LSL.setOrderStatus = function (oid, label) { return req('PATCH', '/orders/' + id(oid), { status: ORDER_KEY[label] || label }).then(function (r) { return after(r); }); };
  LSL.cancelOrder = function (oid, reason) { return req('PATCH', '/orders/' + id(oid), { status: 'cancelled', reason: String(reason || '') }).then(function (r) { return after(r); }); };
  LSL.reset = function () {};

  project();
  LSL.ready = refresh();
})(window);
