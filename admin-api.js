/* 麓商联 · 运营后台接口层（M1：登录、审核中心、商户 / 个人账号、门店成员、商圈、活动、后台账号、操作日志；M2：权益、兑换订单；
 * M3：内容管理 / Banner / 工作人员 / 商学院入口（内容文档）、公益项目、商学院课程与到场发分、入会申请、图片上传）
 * config.js 的 LSL_CONFIG.api 有值时启用，在 store.js 之后加载，替换 window.LSL 中对应的方法。
 * 与商户端 api.js 相同的做法：服务端数据写进 LSL.db() 的对应集合，页面同步读取；写操作返回 Promise<{ ok, msg }>（不会 reject），
 * 完成后重新拉取并 onChange('remote')。
 * 内容文档（db.content.* / db.staff / db.academy 的海报与链接）仍由 admin.js 直接修改后调用 LSL.save()：这里比较保存前后的差异，
 * 只把变动的文档整份 PUT 到服务端（带版本号，别人改过会被拒绝）；其中的 data: 图片先上传换成地址。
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
  var S = { admin: null, admins: [], pending: [], recent: [], apps: [], binds: [], stores: [], persons: [], districts: [], tasks: [], logs: [], rewards: [], orders: [], contents: {}, charity: [], courses: [], leads: [], stats: null };
  var SEED = JSON.parse(JSON.stringify({ content: LSL.db().content, academy: LSL.db().academy }));
  var EMPTY_IF_MISSING = { staff: 1, friends: 1, rotation: 1, topics: 1 };
  var SNAP = {}; // 各内容文档最近一次与服务端一致的 JSON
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
    db.claims = S.pending.concat(S.recent.filter(function (c) { return c.status !== 'pending' && c.status !== 'withdrawn'; })).map(function (c) {
      return { id: c.id, merchantId: ref(c.account), userId: user(c.user && { id: 'u-' + c.id, phone: c.user.phone, name: c.user.name }), taskId: c.taskId, projectId: c.projectId || '', amount: c.amount || 0, section: c.section, title: c.title,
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
    projectContent(db);
    db.charity = S.charity.map(function (p) {
      return { id: p.id, title: p.title, org: p.org, summary: p.summary, desc: p.desc, guide: p.guide, target: p.target, raised: p.raised, donors: p.donors, image: p.image, active: p.active, order: p.sort, pending: p.pending || 0 };
    });
    db.leads = S.leads.map(function (l) {
      return { id: l.id, name: l.name, company: l.company, phone: l.phone, type: l.type, status: l.status, note: l.note || '', stores: l.stores || [], createdAt: ts(l.createdAt) };
    });
    db.admins = S.admins.map(adminOf);
    db.adminLogs = S.logs.map(function (l) {
      var d = l.detail || {}, what = d.name || d.title || d.username || '';
      return { id: l.id, adminName: l.admin ? (l.admin.name || l.admin.username) : '系统', action: l.action + (what ? '：' + what : ''), createdAt: ts(l.createdAt) };
    });
    db.ledger = []; db.sessions = [];
  }

  /* ---------- 内容文档 ---------- */
  function docOf(db, k) { return k === 'staff' ? db.staff : k === 'academy' ? { poster: db.academy.poster || '', qr: db.academy.qr || '', link: db.academy.link || '' } : db.content[k]; }
  function contentKeys() { return Object.keys(SEED.content).concat(['staff', 'academy']); }
  function projectContent(db) {
    var srv = S.contents, ct = {};
    Object.keys(SEED.content).forEach(function (k) {
      ct[k] = srv[k] ? srv[k].value : EMPTY_IF_MISSING[k] ? [] : JSON.parse(JSON.stringify(SEED.content[k]));
    });
    db.content = ct;
    db.staff = srv.staff ? srv.staff.value : [];
    var ac = srv.academy ? srv.academy.value : SEED.academy;
    db.academy = { poster: ac.poster || '', qr: ac.qr || '', link: ac.link || '', courses: S.courses.map(function (c) {
      return { id: c.id, title: c.title, teacher: c.teacher, start: ts(c.startAt), place: c.place, points: c.points, desc: c.desc, active: c.active, awarded: c.awarded || [] };
    }) };
    contentKeys().forEach(function (k) { SNAP[k] = JSON.stringify(docOf(db, k)); });
  }
  // data: 图片上传后换成地址；SVG（演示默认 Banner 等）先在浏览器里转成 JPG，服务端不接收 SVG
  function rasterize(dataUrl) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () {
        var w = im.naturalWidth || 800, h = im.naturalHeight || 800, cv = document.createElement('canvas');
        cv.width = w; cv.height = h; var g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im, 0, 0, w, h);
        resolve(cv.toDataURL('image/jpeg', 0.86));
      };
      im.onerror = function () { resolve(''); };
      im.src = dataUrl;
    });
  }
  function uploadOne(d) {
    var p = /^data:image\/(jpeg|png|webp);base64,/.test(d) ? Promise.resolve(d) : rasterize(d);
    return p.then(function (x) {
      if (!x) return { ok: false, msg: '图片无法读取，请重新上传' };
      return req('POST', '/uploads', { dataUrl: x });
    });
  }
  function withUploads(v) {
    var jobs = [];
    (function walk(o) {
      if (Array.isArray(o)) return o.forEach(walk);
      if (o && typeof o === 'object') Object.keys(o).forEach(function (k) {
        if (typeof o[k] === 'string' && /^data:image\//.test(o[k])) jobs.push(uploadOne(o[k]).then(function (r) { if (!r.ok) throw r; o[k] = r.data.url; }));
        else walk(o[k]);
      });
    })(v);
    return Promise.all(jobs).then(function () { return { ok: true, value: v }; }, function (r) { return fail(r.msg || '图片上传失败'); });
  }
  function notify(msg) { try { global.dispatchEvent(new CustomEvent('lsl-error', { detail: msg })); } catch (e) { /* 旧浏览器 */ } }
  // 把有变动的内容文档存到服务端；失败时提示并重新拉取，页面回到服务端的状态
  var saving = Promise.resolve();
  function saveContents() {
    var db = LSL.db();
    var dirty = contentKeys().filter(function (k) { return JSON.stringify(docOf(db, k)) !== SNAP[k]; });
    if (!dirty.length) return saving;
    saving = saving.then(function () {
      return Promise.all(dirty.map(function (k) {
        var value = JSON.parse(JSON.stringify(docOf(db, k)));
        if (k === 'rotation') value.forEach(function (r) { var m = r.merchantId && LSL.find('merchants', r.merchantId); r.merchantName = m ? m.name : ''; });
        SNAP[k] = JSON.stringify(docOf(db, k)); // 同一份改动只提交一次
        return withUploads(value).then(function (u) {
          if (!u.ok) return u;
          return req('PUT', '/contents/' + k, { value: u.value, version: S.contents[k] ? S.contents[k].version : 0 }).then(function (r) {
            if (r.ok) S.contents[k] = { value: u.value, version: r.data.version };
            return r;
          });
        });
      })).then(function (rs) {
        var bad = rs.filter(function (r) { return !r.ok; })[0];
        if (bad) notify(bad.msg || '保存失败');
        return refresh();
      });
    });
    return saving;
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
        get('/rewards'), get('/orders?size=100'),
        get('/contents'), get('/charity'), get('/courses'), get('/leads'),
        fetch(String(cfg.api).replace(/\/$/, '') + '/stats').then(function (r) { return r.json(); }, function () { return null; }),
        get('/stats/overview')
      ]).then(function (x) {
        S.pending = items(x[0]); S.recent = items(x[1]); S.apps = items(x[2]); S.binds = items(x[3]);
        S.stores = items(x[4]); S.persons = items(x[5]); S.districts = items(x[6]); S.tasks = items(x[7]);
        S.admins = items(x[8]); S.logs = items(x[9]);
        S.rewards = items(x[10]); S.orders = items(x[11]);
        if (x[12] && x[12].ok) S.contents = x[12].data;
        S.overview = x[17] && x[17].ok ? x[17].data : S.overview;
        S.charity = items(x[13]); S.courses = items(x[14]); S.leads = items(x[15]); S.stats = x[16] && x[16].ok ? x[16].data : S.stats;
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
  var orig = { upsert: LSL.upsert, remove: LSL.remove, log: LSL.log, save: LSL.save };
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
  // admin.js 改完内容文档后调用 save()：只提交有变动的文档
  LSL.save = function () { return saveContents(); };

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
    if (list === 'charity') {
      if (item.id && item.title === undefined) { // 上下线 / 排序
        var mb = {};
        if (item.active !== undefined) mb.active = !!item.active;
        if (item.order !== undefined) mb.sort = Number(item.order) || 0;
        return req('PATCH', '/charity/' + id(item.id) + '/meta', mb).then(function (r) { return after(r); });
      }
      var cb = { title: item.title, org: item.org || '', summary: item.summary || '', desc: item.desc || '', guide: item.guide || '', target: Number(item.target) || 0,
        raised: Number(item.raised) || 0, donors: Number(item.donors) || 0, image: item.image || '' };
      if (!item.id) cb.sort = Number(item.order) || 0;
      return withUploads(cb).then(function (u) {
        if (!u.ok) return u;
        return (item.id ? req('PATCH', '/charity/' + id(item.id), u.value) : post('/charity', u.value)).then(function (r) { return after(r); });
      });
    }
    if (list === 'academy.courses') {
      var co = { title: item.title, teacher: item.teacher || '', startAt: new Date(item.start).toISOString(), place: item.place || '', points: Number(item.points) || 0, desc: item.desc || '' };
      return (item.id ? req('PATCH', '/courses/' + id(item.id), co) : post('/courses', co)).then(function (r) { return after(r); });
    }
    if (list === 'merchants') {
      var b = {};
      ['name', 'category', 'unit', 'contact', 'memberType'].forEach(function (k) { if (item[k] !== undefined) b[k] = String(item[k] || ''); });
      if (item.districts) b.districtId = item.districts[0] || null;
      return req('PATCH', '/accounts/' + id(item.id), b).then(function (r) { return after(r); });
    }
    var o = orig.upsert(list, item); saveContents(); // 工作人员、Banner、商友等内容列表
    return o;
  };
  LSL.remove = function (list, rid) {
    if (list === 'tasks' || list === 'districts' || list === 'merchants' || list === 'rewards' || list === 'charity') return Promise.resolve(fail('正式版不支持删除，请改为停用 / 下架'));
    if (list === 'academy.courses') return req('DELETE', '/courses/' + id(rid)).then(function (r) { return after(r); });
    var o = orig.remove(list, rid); saveContents();
    return o;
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
  /* 商学院到场发分 */
  LSL.awardCourse = function (cid, mids) {
    return post('/courses/' + id(cid) + '/award', { accountIds: mids }).then(function (r) { return after(r, r.ok ? { count: r.data.count, points: r.data.points } : {}); });
  };
  /* 入会申请 */
  LSL.setLeadStatus = function (lid, status) { return req('PATCH', '/leads/' + id(lid), { status: status }).then(function (r) { return after(r, { marked: r.ok ? r.data.marked : [] }); }); };
  LSL.setLeadNote = function (lid, note) { return req('PATCH', '/leads/' + id(lid), { note: String(note || '') }).then(function (r) { return after(r); }); };
  LSL.merchantsOfPhone = function (phone) {
    var l = S.leads.filter(function (x) { return x.phone === phone; })[0];
    return l ? l.stores.map(function (s) { return { id: s.id, name: s.name, memberType: s.memberType }; }) : [];
  };
  /* 数据统计：服务端口径（GET /stats/overview） */
  LSL.overview = function () { return S.overview || null; };
  /* CSV 导出：服务端生成（带登录凭证下载，再交给浏览器保存） */
  LSL.exportCsv = function (type, from, to) {
    var q = '?type=' + encodeURIComponent(type) + (from ? '&from=' + encodeURIComponent(from) : '') + (to ? '&to=' + encodeURIComponent(to) : '');
    return fetch(BASE + '/stats/export' + q, { headers: { Authorization: 'Bearer ' + (ls(TOKEN_KEY) || '') } }).then(function (res) {
      if (!res.ok) return res.json().then(function (j) { return fail(j.msg || '导出失败'); }, function () { return fail('导出失败'); });
      var cd = res.headers.get('Content-Disposition') || '', m = /filename\*=UTF-8''([^;]+)/.exec(cd);
      return res.blob().then(function (b) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(b); a.download = m ? decodeURIComponent(m[1]) : 'lsl-' + type + '.csv';
        document.body.appendChild(a); a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
        return { ok: true };
      });
    }, function () { return fail('网络异常，请检查网络后重试'); });
  };
  /* 首页统计：内容管理里的「当前显示」 */
  LSL.statValue = function (st) {
    if (st.mode === 'manual') return st.value;
    var v = S.stats && S.stats[st.metric];
    return v == null ? '—' : Number(v).toLocaleString('en-US');
  };
  LSL.reset = function () {};

  project();
  LSL.ready = refresh();
})(window);
