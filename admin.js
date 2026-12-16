/* 麓商联 · 运营后台 */
(function () {
  'use strict';

  var $root = document.getElementById('root');
  var $side, $main;
  var cur = (location.hash || '#review').slice(1);
  var tabs = { content: 'stats', leads: 'all', merchants: 'store' };

  var MENU = [
    { grp: '业务' },
    { key: 'review', name: '审核中心', en: 'REVIEW' },
    { key: 'merchants', name: '商户管理', en: 'MERCHANTS' },
    { key: 'districts', name: '商圈管理', en: 'DISTRICTS' },
    { key: 'tasks', name: '本月活动', en: 'TASKS' },
    { key: 'charity', name: '公益项目', en: 'CHARITY' },
    { key: 'rewards', name: '权益兑换', en: 'REWARDS' },
    { key: 'orders', name: '兑换订单', en: 'ORDERS' },
    { key: 'academy', name: '商学院', en: 'ACADEMY' },
    { grp: '内容' },
    { key: 'banners', name: 'Banner 管理', en: 'BANNERS' },
    { key: 'content', name: '内容管理', en: 'CONTENT' },
    { key: 'staff', name: '工作人员', en: 'STAFF' },
    { key: 'leads', name: '入会申请', en: 'JOIN' },
    { grp: '数据' },
    { key: 'stats', name: '数据统计', en: 'STATS' },
    { grp: '系统', superOnly: true },
    { key: 'users', name: '用户管理', en: 'USERS', superOnly: true }
  ];
  var ORDER_FLOW = ['待处理', '处理中', '已完成'];

  /* ---------- 工具 ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtDate(ts) { if (!ts) return '—'; var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fmtNum(n) { return Number(n || 0).toLocaleString('en-US'); }
  function chip(sec) { var s = LSL.section(sec); return s ? '<span class="chip ' + s.key + '">' + s.name + '</span>' : '<span class="chip plain">—</span>'; }
  function mName(id) { var m = LSL.find('merchants', id); return m ? m.name + (LSL.isPerson(m) ? '（个人）' : '') : '（已删除）'; }
  function uPhone(id) { var u = LSL.find('users', id); return u ? u.phone : '—'; }
  function dNames(ids) { return (ids || []).map(function (id) { return LSL.districtName(id); }).filter(Boolean).join(' · '); }
  function dCell(ids) { return ids && ids.length ? esc(dNames(ids)) : '<span class="chip plain">全域</span>'; }
  // 业务写方法：演示版同步返回，接口模式返回 Promise；等待期间禁用按钮
  function when(r, fn, btn) {
    if (!r || typeof r.then !== 'function') return fn(r || { ok: true });
    if (btn) btn.disabled = true;
    r.then(function (x) { if (btn) btn.disabled = false; fn(x || { ok: true }); });
  }
  var API = !!LSL.API;
  // 接口模式下仍是本地演示数据的栏目（刷新页面即恢复）
  var LOCAL_ONLY = {};
  function toast(msg) { var t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(function () { t.remove(); }, 2000); }
  function fxNum(cls, val, key, colors) {
    return '<span class="' + cls + '" data-fx data-fx-key="' + esc(key) + '" data-fx-step="2" data-fx-duration="2000"' + (colors ? ' data-fx-colors="' + colors + '"' : '') + '><span class="fx-line">' + val + '</span></span>';
  }
  var FX_SEC = { donation: '#ea5520,#ea5520,#141414', synergy: '#8fc31f,#c8f04a,#141414', community: '#1597a6,#1597a6,#141414' };
  function menuItems() { var sup = LSL.isSuper(); return MENU.filter(function (x) { return x.key && (!x.superOnly || sup); }); }
  function head(title, right) {
    var items = menuItems(), i = items.findIndex(function (x) { return x.key === cur; });
    return '<div class="sec-head rv"><span class="mono"><b>' + pad(i + 1) + ' / ' + pad(items.length) + '</b> · ' + esc(items[i].en) + '</span><span class="mono">' + (right || '') + '</span></div>' +
      '<h1 class="a-title" data-fx data-fx-key="title-' + cur + '"><span class="fx-line"><span class="marker">' + esc(title || items[i].name) + '</span></span></h1>';
  }
  function tabBar(group, list) { return '<div class="a-tabs">' + list.map(function (t) { return '<button data-tab="' + group + ':' + t[0] + '" class="' + (tabs[group] === t[0] ? 'on' : '') + '">' + t[1] + '</button>'; }).join('') + '</div>'; }

  function modal(title, body, onSave, saveText) {
    var m = document.createElement('div');
    m.className = 'a-modal';
    m.innerHTML = '<form class="card"><h3>' + esc(title) + '</h3>' + body + '<div class="acts">' + (onSave ? '<button type="button" class="btn ghost" data-close>取消</button><button class="btn" type="submit">' + (saveText || '保存') + '</button>' : '<button type="button" class="btn" data-close>知道了</button>') + '</div></form>';
    m.addEventListener('click', function (e) { if (e.target === m || e.target.hasAttribute('data-close')) m.remove(); });
    var form = m.querySelector('form');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!onSave) return m.remove();
      var res = onSave(new FormData(form), form), btn = form.querySelector('[type=submit]');
      if (res && typeof res.then === 'function') {
        btn.disabled = true;
        res.then(function (v) { btn.disabled = false; if (v !== false) { m.remove(); render(); } });
      } else if (res !== false) { m.remove(); render(); }
    });
    document.body.appendChild(m);
    bindUploads(form);
    return m;
  }
  function field(label, name, val, type, extra) { return '<label class="field"><span>' + label + '</span><input name="' + name + '" type="' + (type || 'text') + '" value="' + esc(val == null ? '' : val) + '" ' + (extra || '') + ' /></label>'; }
  function area(label, name, val) { return '<label class="field"><span>' + label + '</span><textarea name="' + name + '">' + esc(val || '') + '</textarea></label>'; }
  function select(label, name, opts, val) {
    return '<label class="field"><span>' + label + '</span><select name="' + name + '">' + opts.map(function (o) {
      var v = typeof o === 'string' ? o : o.v, t = typeof o === 'string' ? o : o.t;
      return '<option value="' + esc(v) + '"' + (String(v) === String(val) ? ' selected' : '') + '>' + esc(t) + '</option>';
    }).join('') + '</select></label>';
  }
  // 多选（FormData.getAll 读取）
  function checks(label, name, opts, vals, hint) {
    vals = vals || [];
    return '<div class="field"><span>' + label + '</span><div class="checks">' + opts.map(function (o) {
      return '<label><input type="checkbox" name="' + name + '" value="' + esc(o.v) + '"' + (vals.indexOf(o.v) >= 0 ? ' checked' : '') + ' /> ' + esc(o.t) + '</label>';
    }).join('') + '</div>' + (hint ? '<div class="hint">' + hint + '</div>' : '') + '</div>';
  }
  function audOpts() { return Object.keys(LSL.AUDIENCES).map(function (k) { return { v: k, t: LSL.AUDIENCES[k] }; }); }
  function distOpts() { return LSL.db().districts.map(function (d) { return { v: d.id, t: d.name + (d.active ? '' : '（停用）') }; }); }
  function upload(label, name, val, wide) {
    return '<label class="field"><span>' + label + '</span><label class="upload" data-upload="' + name + '" data-wide="' + (wide === 'long' ? 'long' : wide ? 1 : 0) + '"><input type="file" accept="image/*" hidden /><input type="hidden" name="' + name + '" value="' + esc(val || '') + '" /><span>' + (val ? '<img src="' + val + '" alt="" />点击更换' : '＋ 点击上传图片') + '</span></label></label>';
  }
  function bindUploads(root) {
    root.querySelectorAll('[data-upload]').forEach(function (box) {
      var f = box.querySelector('input[type=file]');
      f.addEventListener('change', function () {
        var file = f.files[0]; if (!file) return;
        // 长图只限制宽度（900px），保证放大查看时文字清晰；其余按长边压缩
        compress(file, box.dataset.wide === 'long' ? 900 : box.dataset.wide === '1' ? 960 : 480, function (d) { box.querySelector('input[type=hidden]').value = d; box.querySelector('span').innerHTML = '<img src="' + d + '" alt="" />点击更换'; }, box.dataset.wide === 'long');
      });
    });
  }
  function compress(file, max, cb, byWidth) {
    var rd = new FileReader();
    rd.onload = function () {
      var im = new Image();
      im.onload = function () {
        var k = Math.min(1, max / (byWidth ? im.width : Math.max(im.width, im.height))), cv = document.createElement('canvas');
        cv.width = im.width * k; cv.height = im.height * k; cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        cb(cv.toDataURL('image/jpeg', 0.72));
      };
      im.src = rd.result;
    };
    rd.readAsDataURL(file);
  }
  var secOpts = LSL.SECTIONS.map(function (s) { return { v: s.key, t: s.name }; });
  var linkOpts = Object.keys(LSL.LINKS).map(function (k) { return { v: k, t: LSL.LINKS[k] }; });
  function showPassword(title, user, pw) {
    modal(title, '<p style="font-size:13px">请把以下初始密码发给 <b>' + esc(user) + '</b>，对方首次登录后需修改密码。密码只显示这一次。</p><div class="pw-show">' + esc(pw) + '</div>', null);
  }

  /* ---------- 登录 ---------- */
  function viewLogin(msg) {
    $root.innerHTML = '<div class="a-login"><form id="loginForm"><div class="mono">LSL ADMIN · 运营后台</div><h1><span class="marker">麓商联</span><br>运营后台登录</h1>' +
      field('账号', 'username', '', 'text', 'required autocomplete="username"') + field('密码', 'password', '', 'password', 'required autocomplete="current-password"') +
      '<div class="err">' + esc(msg || '') + '</div><button class="btn block" type="submit">登录</button>' +
      (API ? '' : '<div class="demo">演示账号：超级管理员 <code>admin</code> / <code>admin123</code>；运营人员 <code>yunying</code> / <code>lsl2026</code>。<br>运营人员看不到「用户管理」。</div>') + '</form></div>';
    document.getElementById('loginForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var fd = new FormData(e.target);
      when(LSL.adminLogin(fd.get('username'), fd.get('password')), function (r) {
        if (!r.ok) return viewLogin(r.msg);
        boot();
        if (r.admin.mustChange && !API) forceChangePw(); // 接口模式由 boot() 弹出（刷新页面后也要先改密）
      }, e.target.querySelector('[type=submit]'));
    });
  }
  function forceChangePw(manual) {
    modal(manual ? '修改密码' : '请先修改初始密码', (manual ? '' : '<p style="font-size:13px;margin-bottom:14px">你的密码由超级管理员设置或重置，为保证安全请修改。</p>') + field('当前密码', 'old', '', 'password', 'required') + field(API ? '新密码（8-64 位，含字母和数字）' : '新密码（至少 6 位）', 'pw', '', 'password', 'required minlength="' + (API ? 8 : 6) + '"') + field('确认新密码', 'pw2', '', 'password', 'required'), function (fd) {
      if (fd.get('pw') !== fd.get('pw2')) { toast('两次输入的新密码不一致'); return false; }
      var done = function (r) { if (!r.ok) { toast(r.msg); return false; } toast('密码已修改'); };
      var r = LSL.changeOwnPassword(fd.get('old'), fd.get('pw'));
      return r && r.then ? r.then(done) : done(r);
    }, '修改密码');
  }

  /* ---------- 框架 ---------- */
  function boot() {
    var a = LSL.admin();
    if (!a) return viewLogin();
    $root.innerHTML = '<header class="a-top"><span class="logo">麓商联</span><span class="mono">LSL ADMIN · 运营后台</span><span class="grow"></span>' +
      '<span class="who">' + esc(a.name) + ' <span class="chip ' + (a.role === 'super' ? 'donation' : 'plain') + '">' + LSL.ADMIN_ROLES[a.role] + '</span></span>' +
      '<a class="btn sm green" href="index.html" target="_blank">打开商户端</a><button class="btn sm ghost" id="pwBtn">修改密码</button><button class="btn sm ghost" id="outBtn">退出</button>' +
      (a.role === 'super' && !API ? '<button class="btn sm ghost" id="resetBtn">恢复演示数据</button>' : '') + '</header>' +
      '<div class="a-wrap"><nav class="a-side" id="side"></nav><main class="a-main" id="main"></main></div>';
    $side = document.getElementById('side'); $main = document.getElementById('main');
    document.getElementById('pwBtn').onclick = function () { forceChangePw(true); };
    document.getElementById('outBtn').onclick = function () { LSL.adminLogout(); viewLogin('已退出登录'); };
    var rb = document.getElementById('resetBtn');
    if (rb) rb.onclick = function () { if (confirm('恢复初始演示数据？所有改动将清空，并需要重新登录。')) { LSL.reset(); viewLogin('演示数据已恢复，请重新登录'); } };
    $side.addEventListener('click', function (e) { var b = e.target.closest('[data-nav]'); if (!b) return; cur = b.getAttribute('data-nav'); location.hash = cur; render(); window.scrollTo(0, 0); });
    $main.addEventListener('click', onClick);
    $main.addEventListener('submit', onSubmit);
    $main.addEventListener('change', onChange);
    bindUploads($main);
    render();
    if (API && a.mustChange) forceChangePw();
  }

  function renderSide() {
    var db = LSL.db(), sup = LSL.isSuper();
    var badge = {
      review: db.claims.filter(function (c) { return c.status === 'pending'; }).length + db.applications.filter(function (a) { return a.status === 'pending'; }).length + db.members.filter(function (m) { return m.status === 'pending'; }).length,
      orders: db.orders.filter(function (o) { return o.status === '待处理'; }).length,
      leads: db.leads.filter(function (l) { return l.status === 'new'; }).length,
      charity: 0
    };
    var n = 0;
    $side.innerHTML = MENU.filter(function (x) { return !x.superOnly || sup; }).map(function (x) {
      if (x.grp) return '<div class="grp">' + x.grp + '</div>';
      n++;
      return '<button data-nav="' + x.key + '" class="' + (cur === x.key ? 'on' : '') + '"><span class="mono">' + pad(n) + '</span><span class="t">' + x.name + '</span>' + (badge[x.key] ? '<span class="badge">' + badge[x.key] + '</span>' : '') + '</button>';
    }).join('');
  }

  function render(opts) {
    opts = opts || {};
    if (!LSL.admin()) return viewLogin('登录已过期，请重新登录');
    if (!VIEWS[cur]) cur = 'review';
    renderSide();
    var item = MENU.filter(function (x) { return x.key === cur; })[0];
    $main.innerHTML = item.superOnly && !LSL.isSuper() ? '<div class="denied"><div class="num">403</div><h2>无权限</h2><p class="muted">「用户管理」仅超级管理员可用。</p></div>' :
      (API && LOCAL_ONLY[cur] ? '<div class="card api-note">' + (cur === 'stats' ? '数据统计接口尚未接入：以下数字只统计了后台已加载的数据，仅供参考。' : '该栏目正式版尚未接入，以下为演示数据，修改不会保存，刷新页面即恢复。') + '</div>' : '') + VIEWS[cur]();
    bindUploads($main);
    LSLFX.run($main, { instant: !!opts.quiet });
  }

  /* ---------- 审核中心 ---------- */
  function vReview() {
    var db = LSL.db();
    var apps = db.applications.filter(function (a) { return a.status === 'pending'; });
    var mbs = db.members.filter(function (m) { return m.status === 'pending'; });
    var claims = db.claims.filter(function (c) { return c.status === 'pending'; }).sort(function (a, b) { return b.createdAt - a.createdAt; });
    var done = db.claims.filter(function (c) { return c.status !== 'pending' && c.status !== 'withdrawn'; }).sort(function (a, b) { return (b.reviewedAt || b.createdAt) - (a.reviewedAt || a.createdAt); }).slice(0, 10);
    var h = head('审核中心', apps.length + mbs.length + claims.length + ' 项待处理');

    h += '<div class="a-sub">新店入驻申请 <span class="mono">' + apps.length + ' PENDING</span></div>';
    h += apps.length ? '<table class="tbl rv"><tr><th>门店</th><th>业态 / 铺位</th><th>所属商圈</th><th>联系人</th><th>提交时间</th><th>操作</th></tr>' + apps.map(function (a) {
      return '<tr><td><b>' + esc(a.name) + '</b></td><td>' + esc(a.category) + '<br><small>' + esc(a.unit || '—') + '</small></td><td>' + esc(dNames(a.districts) || '—') + '</td><td>' + esc(a.contact) + ' <small>' + esc(a.phone) + '</small></td><td><small>' + fmtDate(a.createdAt) + '</small></td>' +
        '<td><div class="ops"><button class="btn sm" data-app-pass="' + a.id + '">通过</button><button class="btn sm ghost" data-app-reject="' + a.id + '">拒绝</button></div></td></tr>';
    }).join('') + '</table>' : '<div class="card empty rv">暂无待审核入驻申请</div>';

    h += '<div class="a-sub">门店绑定审核 <span class="mono">' + mbs.length + ' PENDING</span></div>';
    h += mbs.length ? '<table class="tbl rv"><tr><th>手机号</th><th>申请绑定门店</th><th>说明</th><th>照片</th><th>提交时间</th><th>操作</th></tr>' + mbs.map(function (m) {
      var u = LSL.find('users', m.userId) || {};
      return '<tr><td><b>' + esc(u.phone) + '</b><br><small>' + esc(u.name || '') + '</small></td><td>' + esc(mName(m.merchantId)) + '</td><td><small>' + esc(m.note || '—') + '</small></td><td>' + (m.photo ? '<img class="thumb" src="' + m.photo + '" data-view alt="" />' : '—') + '</td><td><small>' + fmtDate(m.createdAt) + '</small></td>' +
        '<td><div class="ops"><button class="btn sm" data-mb-pass="' + m.id + '">通过</button><button class="btn sm ghost" data-mb-reject="' + m.id + '">拒绝</button></div></td></tr>';
    }).join('') + '</table>' : '<div class="card empty rv">暂无待审核绑定</div>';

    h += '<div class="a-sub">积分申报审核 <span class="mono">' + claims.length + ' PENDING</span></div>';
    h += claims.length ? '<table class="tbl rv"><tr><th>商户</th><th>所属板块</th><th>参与内容</th><th>材料</th><th>发放分值</th><th>操作</th></tr>' + claims.map(function (c) {
      var hint = c.section === 'donation' && c.amount ? '<br><small>捐赠 ' + c.amount + ' 元，分值不改则按年度累计余额自动折算' + (c.projectId ? '；通过后计入项目已筹金额' : '') + '</small>' : '';
      return '<tr><td><b>' + esc(mName(c.merchantId)) + '</b><br><small>' + fmtDate(c.createdAt) + (c.userId ? ' · ' + esc(uPhone(c.userId)) : '') + '</small></td><td>' + chip(c.section) + '</td><td>' + esc(c.title) + hint + '</td>' +
        '<td>' + (c.image ? '<img class="thumb" src="' + c.image + '" data-view alt="" />' : '') + '<small>' + esc(c.note || '—') + '</small></td>' +
        '<td><input class="inline" type="number" min="0" value="' + c.points + '" id="pts_' + c.id + '" /></td>' +
        '<td><div class="ops"><button class="btn sm" data-pass="' + c.id + '">通过发放</button><button class="btn sm ghost" data-reject="' + c.id + '">退回</button></div></td></tr>';
    }).join('') + '</table>' : '<div class="card empty rv">暂无待审核申报</div>';

    h += '<div class="a-sub">最近处理 <span class="mono">退款 / 误发可撤回</span></div>';
    h += done.length ? '<table class="tbl rv"><tr><th>商户</th><th>板块</th><th>内容</th><th>分值</th><th>状态</th><th>操作</th></tr>' + done.map(function (c) {
      var st = { approved: '已发放', rejected: '已退回', revoked: '已撤回' }[c.status];
      return '<tr><td>' + esc(mName(c.merchantId)) + '</td><td>' + chip(c.section) + '</td><td>' + esc(c.title) + (c.reason ? '<br><small>' + esc(c.reason) + '</small>' : '') + '</td><td class="num">' + c.points + '</td>' +
        '<td><span class="status ' + c.status + '">' + st + '</span></td><td>' + (c.status === 'approved' ? '<button class="btn sm ghost" data-revoke="' + c.id + '">撤回积分</button>' : '') + '</td></tr>';
    }).join('') + '</table>' : '<div class="card empty rv">暂无记录</div>';
    return h;
  }

  /* ---------- 商户管理 ---------- */
  function vMerchants() {
    var db = LSL.db(), list = LSL.stores().sort(function (a, b) { return LSL.annual(b) - LSL.annual(a); }), persons = LSL.persons();
    var h = head('商户管理', list.length + ' 家商户 · ' + persons.length + ' 位个人用户') + tabBar('merchants', [['store', '门店 ' + list.length], ['person', '非商户个人用户 ' + persons.length]]);
    if (tabs.merchants === 'person') return h + vPersons(persons);
    h += '<div class="a-sub">全部商户档案 <button class="btn sm" data-add-merchant>＋ 新增商户</button></div>';
    h += '<table class="tbl rv"><tr><th>编号</th><th>门店</th><th>所属商圈</th><th>会员</th><th>成员</th><th>绑定码</th><th>可用积分</th>' + LSL.SECTIONS.map(function (s) { return '<th>' + s.name + '</th>'; }).join('') + '<th>年度贡献</th><th>等级</th><th>操作</th></tr>' + list.map(function (m) {
      var a = LSL.annual(m), lv = LSL.level(a), cnt = API ? m.memberCount : db.members.filter(function (x) { return x.merchantId === m.id && x.status === 'active'; }).length;
      return '<tr><td class="mono">' + esc(m.code) + '</td><td><b>' + esc(m.name) + '</b><br><small>' + esc(m.category) + ' · ' + esc(m.unit || '—') + '</small></td><td>' + esc(dNames(m.districts) || '—') + '</td><td>' + (m.memberType ? '<span class="chip synergy">' + esc(m.memberType) + '</span>' : '<small>—</small>') + '</td><td>' + cnt + ' 人</td><td class="mono" style="font-size:13px;color:var(--ink)">' + esc(m.bindCode) + '</td>' +
        '<td class="num">' + fmtNum(m.points) + '</td>' + LSL.SECTIONS.map(function (s) { return '<td class="num" style="color:' + s.color + '">' + (m.sections[s.key] || 0) + '</td>'; }).join('') +
        '<td class="num">' + fmtNum(a) + '</td><td><span class="chip plain">Lv.' + (lv.idx + 1) + ' ' + lv.cur.name + '</span></td><td><div class="ops"><button class="btn sm" data-merchant-edit="' + m.id + '">编辑</button><button class="btn sm green" data-members="' + m.id + '">成员</button><button class="btn sm ghost" data-rebind="' + m.id + '">重置绑定码</button></div></td></tr>';
    }).join('') + '</table>';
    h += '<p class="mono" style="margin-top:12px;letter-spacing:.08em">年度贡献值 = 三大板块分项之和 · 等级按 200 / 500 / 1000 / 2000 分档 · 店员输入绑定码即可绑定门店</p>';
    return h;
  }
  // 非麓之山湖商户的个人账号：积分记在个人名下
  function vPersons(list) {
    var db = LSL.db();
    list = list.slice().sort(function (a, b) { return LSL.annual(b) - LSL.annual(a); });
    var h = '<table class="tbl rv"><tr><th>编号</th><th>姓名</th><th>手机号</th><th>可用积分</th>' + LSL.SECTIONS.map(function (s) { return '<th>' + s.name + '</th>'; }).join('') + '<th>年度贡献</th><th>等级</th><th>开通时间</th></tr>' + list.map(function (m) {
      var mb = db.members.filter(function (x) { return x.merchantId === m.id; })[0], u = mb ? LSL.find('users', mb.userId) || {} : {}, a = LSL.annual(m), lv = LSL.level(a);
      return '<tr><td class="mono">' + esc(m.code) + '</td><td><b>' + esc(m.name) + '</b></td><td>' + esc(u.phone || m.phone || '—') + '</td><td class="num">' + fmtNum(m.points) + '</td>' +
        LSL.SECTIONS.map(function (s) { return '<td class="num" style="color:' + s.color + '">' + (m.sections[s.key] || 0) + '</td>'; }).join('') +
        '<td class="num">' + fmtNum(a) + '</td><td><span class="chip plain">Lv.' + (lv.idx + 1) + ' ' + lv.cur.name + '</span></td><td><small>' + fmtDate(m.createdAt) + '</small></td></tr>';
    }).join('') + '</table>' + (list.length ? '' : '<div class="empty">暂无个人用户</div>');
    return h + '<p class="mono" style="margin-top:12px;letter-spacing:.08em">用户注册时选择「非麓之山湖商户」即开通个人账号 · 只能参加面向非商户或两类均可的活动、兑换对应权益</p>';
  }
  function openMembers(mid, list) {
    var db = LSL.db(), m = LSL.find('merchants', mid);
    if (API && !list) return LSL.storeMembers(mid).then(function (l) { openMembers(mid, l); });
    list = list || db.members.filter(function (x) { return x.merchantId === mid && x.status !== 'rejected'; }).map(function (x) {
      var u = LSL.find('users', x.userId) || {};
      return { id: x.id, userId: x.userId, phone: u.phone, name: u.name, lastLoginAt: u.lastLoginAt, role: x.role, status: x.status };
    });
    var body = '<p class="muted" style="font-size:12px;margin-bottom:12px">绑定码：<b class="mono" style="color:var(--ink);font-size:14px">' + esc(m.bindCode) + '</b> · 移除成员后，对方立即无法查看本店积分；强制下线会让其所有设备重新登录。</p>' +
      (list.length ? '<table class="tbl"><tr><th>手机号</th><th>角色</th><th>状态</th><th>最近登录</th><th>操作</th></tr>' + list.map(function (x) {
        return '<tr><td><b>' + esc(x.phone) + '</b><br><small>' + esc(x.name || '') + '</small></td><td>' + (x.role === 'owner' ? '店长' : '店员') + '</td><td><span class="status ' + x.status + '">' + (x.status === 'active' ? '正常' : '待审核') + '</span></td><td><small>' + fmtDate(x.lastLoginAt) + '</small></td>' +
          '<td><div class="ops"><button type="button" class="btn sm ghost" data-role="' + x.id + ':' + (x.role === 'owner' ? 'staff' : 'owner') + '">设为' + (x.role === 'owner' ? '店员' : '店长') + '</button><button type="button" class="btn sm ghost" data-kick="' + x.userId + '">强制下线</button><button type="button" class="btn sm ghost" data-unbind="' + x.id + '">移除</button></div></td></tr>';
      }).join('') + '</table>' : '<div class="empty">暂无成员</div>');
    var md = modal(m.name + ' · 门店成员', body, null);
    md.querySelector('.card').style.width = '760px';
    md.addEventListener('click', function (e) {
      var b = e.target.closest('[data-role],[data-kick],[data-unbind]'); if (!b) return;
      var r, msg;
      if (b.dataset.role) { var p = b.dataset.role.split(':'); r = LSL.setMemberRole(p[0], p[1]); msg = '已更新角色'; }
      else if (b.dataset.kick) { r = LSL.forceLogout(b.dataset.kick); msg = '已强制下线'; }
      else if (b.dataset.unbind) { if (!confirm('确认移除该成员？')) return; r = LSL.removeMember(b.dataset.unbind); msg = '已移除'; }
      when(r, function (x) {
        if (x.ok === false) return toast(x.msg);
        toast(msg); md.remove(); render(); openMembers(mid);
      }, b);
    });
  }

  /* ---------- 积分任务 / 权益 / 订单 ---------- */
  function vTasks() {
    var db = LSL.db();
    var h = head('本月活动', db.tasks.filter(function (t) { return t.active; }).length + ' 项开放中');
    h += '<div class="a-sub">活动按商圈建立 <button class="btn sm" data-task-edit="">＋ 新建活动</button></div>';
    h += '<table class="tbl rv"><tr><th>活动</th><th>分类 / 参与对象</th><th>所属商圈</th><th>所属板块</th><th>报名 / 参与 / 完成</th><th>积分值</th><th>核验方式</th><th>状态</th><th>操作</th></tr>' + db.tasks.map(function (t) {
      return '<tr><td><b>' + esc(t.title) + '</b><br><small>' + esc(t.desc) + '</small></td><td>' + esc(t.cat || '—') + '<br><small>' + esc(LSL.AUDIENCES[t.audience || 'all']) + '</small></td><td>' + dCell(t.districts) + '</td><td>' + chip(t.section) + '<br><small>' + esc(t.form) + '</small></td><td><small>报名：' + esc(t.signup || '—') + '<br>参与：' + esc(t.join || '—') + '<br>完成：' + esc(t.finish || '—') + '</small></td><td><span class="num">' + t.points + '</span><br><small>' + esc(t.pointsText) + '</small></td><td><small>' + esc(t.verify) + '</small></td>' +
        '<td><span class="status ' + (t.active ? 'active' : 'off') + '">' + (t.active ? '开放' : '停用') + '</span></td>' +
        '<td><div class="ops"><button class="btn sm green" data-task-edit="' + t.id + '">编辑</button><button class="btn sm ghost" data-toggle="tasks:' + t.id + '">' + (t.active ? '停用' : '开放') + '</button>' + (API ? '' : '<button class="btn sm ghost" data-del="tasks:' + t.id + '">删除</button>') + '</div></td></tr>';
    }).join('') + '</table><p class="mono" style="margin-top:12px;letter-spacing:.06em">不选商圈 = 全域活动 · 商户端优先显示用户所在商圈的活动 · 报名不计分，完成并核验后发放</p>';
    return h;
  }
  function vRewards() {
    var db = LSL.db();
    var h = head('权益兑换', db.rewards.filter(function (r) { return r.active; }).length + ' 项上架中');
    h += '<div class="a-sub">权益列表 <button class="btn sm" data-reward-edit="">＋ 新增权益</button></div>';
    h += '<table class="tbl rv"><tr><th>权益</th><th>分类 / 参与对象</th><th>兑换条件 / 有效期</th><th>所需积分</th><th>库存</th><th>状态</th><th>操作</th></tr>' + db.rewards.map(function (r) {
      return '<tr><td><b>' + esc(r.name) + '</b><br><small>' + esc(r.desc) + '</small></td><td>' + esc(r.category) + '<br><small>' + esc(LSL.AUDIENCES[r.audience || 'all']) + '</small></td><td><small>' + esc(r.cond || '—') + '<br>' + esc(r.valid || '—') + '</small></td><td class="num">' + r.cost + '</td><td class="num">' + r.stock + '</td>' +
        '<td><span class="status ' + (r.active ? 'active' : 'off') + '">' + (r.active ? '上架' : '下架') + '</span></td>' +
        '<td><div class="ops"><button class="btn sm green" data-reward-edit="' + r.id + '">编辑</button><button class="btn sm ghost" data-toggle="rewards:' + r.id + '">' + (r.active ? '下架' : '上架') + '</button>' + (API ? '' : '<button class="btn sm ghost" data-del="rewards:' + r.id + '">删除</button>') + '</div></td></tr>';
    }).join('') + '</table><p class="mono" style="margin-top:12px;letter-spacing:.06em">只上架能实际交付的权益，并写清库存、兑换条件和有效期</p>';
    return h;
  }
  function vOrders() {
    var list = LSL.db().orders.slice().sort(function (a, b) { return b.createdAt - a.createdAt; });
    var h = head('兑换订单', '待处理 → 处理中 → 已完成 · 未完成可取消');
    h += '<div class="a-grid c4 tilt" style="margin-bottom:10px">' + ORDER_FLOW.concat(['已取消']).map(function (s, k) {
      var n = list.filter(function (o) { return o.status === s; }).length;
      return '<div class="card kpi rv"><span class="idx">' + pad(k + 1) + '</span><div>' + fxNum('num', n, 'ord-' + s + '-' + n) + '</div><div class="lbl">' + s + '</div></div>';
    }).join('') + '</div><div class="a-sub">订单列表</div>';
    h += list.length ? '<table class="tbl rv"><tr><th>单号</th><th>商户</th><th>权益</th><th>积分</th><th>时间</th><th>状态</th><th>操作</th></tr>' + list.map(function (o) {
      var next = ORDER_FLOW[ORDER_FLOW.indexOf(o.status) + 1];
      return '<tr><td class="mono">' + esc(o.no) + '</td><td>' + esc(mName(o.merchantId)) + '</td><td>' + esc(o.name) + '</td><td class="num">' + o.cost + '</td><td><small>' + fmtDate(o.createdAt) + '</small></td>' +
        '<td><span class="status s-' + o.status + '">' + o.status + '</span>' + (o.status === '已取消' ? '<br><small>已退回积分' + (o.reason ? ' · ' + esc(o.reason) : '') + '</small>' : '') + '</td>' +
        '<td>' + (next && o.status !== '已取消' ? '<div class="ops"><button class="btn sm" data-order="' + o.id + ':' + next + '">标记' + next + '</button><button class="btn sm ghost" data-order-cancel="' + o.id + '">取消</button></div>' : '<small>—</small>') + '</td></tr>';
    }).join('') + '</table>' : '<div class="card empty rv">暂无订单</div>';
    return h;
  }

  /* ---------- 商学院：报名在麓客+小程序，后台按到场名单发分 ---------- */
  function vAcademy() {
    var ac = LSL.db().academy, h = head('商学院', '报名在麓客+小程序');
    h += '<div class="a-sub">报名入口</div><form id="academyForm" class="card rv">' + upload('商学院海报（商户端点击「商学院」直接弹出，按宽度压缩保留长图；海报上的小程序码微信内可长按识别）', 'poster', ac.poster, 'long') + upload('麓客+小程序码（未上传海报时，商学院弹窗展示此码）', 'qr', ac.qr) +
      field('麓客+小程序链接（备用）', 'link', ac.link, 'text') +
      '<p class="muted" style="font-size:12px;margin:-6px 0 12px">小程序短链（如 #小程序://麓客+/xxxx）商户端只能复制；填 URL Scheme / https 链接时商户端显示“打开”按钮。</p><button class="btn" type="submit">保存</button></form>';
    h += '<div class="a-sub">课程与到场发分 <button class="btn sm" data-course-edit="">＋ 新增课程</button></div>';
    h += '<table class="tbl rv"><tr><th>课程</th><th>讲师</th><th>时间 / 地点</th><th>到场分值</th><th>已发分门店</th><th>操作</th></tr>' + ac.courses.slice().sort(function (a, b) { return b.start - a.start; }).map(function (c) {
      var aw = c.awarded || [];
      return '<tr><td><b>' + esc(c.title) + '</b><br><small>' + esc(c.desc) + '</small></td><td>' + esc(c.teacher || '—') + '</td><td><small>' + fmtDate(c.start) + '<br>' + esc(c.place) + '</small></td><td class="num">+' + c.points + '</td>' +
        '<td>' + (aw.length ? '<small>' + aw.map(function (id) { return esc(mName(id)); }).join('、') + '</small>' : '<small>—</small>') + '</td>' +
        '<td><div class="ops"><button class="btn sm" data-award="' + c.id + '">按名单发分</button><button class="btn sm green" data-course-edit="' + c.id + '">编辑</button><button class="btn sm ghost" data-del="academy.courses:' + c.id + '">删除</button></div></td></tr>';
    }).join('') + '</table><p class="mono" style="margin-top:12px;letter-spacing:.08em">课后拿到麓客+小程序的到场名单，在「按名单发分」中勾选门店，按课程分值发放商圈共生值 · 同一门店同一课程只发一次</p>';
    return h;
  }
  function openAward(cid) {
    var c = LSL.db().academy.courses.filter(function (x) { return x.id === cid; })[0], aw = c.awarded || [];
    var list = LSL.stores().filter(function (m) { return m.status === 'active'; });
    modal(c.title + ' · 按到场名单发分', '<p class="muted" style="font-size:12px;margin-bottom:12px">' + fmtDate(c.start) + ' · ' + esc(c.place) + ' · 每家门店 +' + c.points + ' 商圈共生值。已发过的门店不能重复勾选。</p>' +
      '<div class="checks col">' + list.map(function (m) {
        var done = aw.indexOf(m.id) >= 0;
        return '<label' + (done ? ' class="done"' : '') + '><input type="checkbox" name="mids" value="' + m.id + '"' + (done ? ' checked disabled' : '') + ' /> ' + esc(m.name) + ' <small>' + esc(dNames(m.districts)) + (done ? ' · 已发放' : '') + '</small></label>';
      }).join('') + '</div>',
      function (fd) {
        var mids = fd.getAll('mids');
        if (!mids.length) { toast('请勾选到场门店'); return false; }
        return when(LSL.awardCourse(cid, mids), function (r) {
          toast(r.ok ? '已向 ' + r.count + ' 家门店各发放 ' + r.points + ' 分' : r.msg);
          return r.ok ? undefined : false;
        });
      }, '确认发分');
  }

  /* ---------- 内容管理 ---------- */
  function vContent() {
    var db = LSL.db(), ct = db.content;
    var h = head('内容管理', '商户端首页与各页面内容') + tabBar('content', [['stats', '首页统计数据'], ['rules', '积分规则'], ['join', '入会介绍'], ['friends', '我的商友'], ['rotation', '轮值商户'], ['follow', '关注二维码'], ['about', '关于商联']]);
    if (tabs.content === 'stats') {
      h += '<div class="a-sub">首页三项统计数据</div><form id="statsForm" class="card rv">';
      h += '<table class="tbl" style="border:0"><tr><th>名称</th><th>数据来源</th><th>自动统计项</th><th>手动数值</th><th>单位</th><th>统计口径（商户端显示）</th><th>点击跳转</th><th>当前显示</th></tr>' + ct.stats.map(function (s, i) {
        return '<tr><td><input class="inline" style="width:100px" name="label' + i + '" value="' + esc(s.label) + '" /></td>' +
          '<td><select name="mode' + i + '"><option value="auto"' + (s.mode === 'auto' ? ' selected' : '') + '>系统自动统计</option><option value="manual"' + (s.mode === 'manual' ? ' selected' : '') + '>手动填写</option></select></td>' +
          '<td><select name="metric' + i + '">' + Object.keys(LSL.STAT_METRICS).map(function (k) { return '<option value="' + k + '"' + (s.metric === k ? ' selected' : '') + '>' + LSL.STAT_METRICS[k].name + '</option>'; }).join('') + '</select></td>' +
          '<td><input class="inline" style="width:80px" name="value' + i + '" value="' + esc(s.value) + '" /></td><td><input class="inline" style="width:44px" name="unit' + i + '" value="' + esc(s.unit) + '" /></td>' +
          '<td><input class="inline" style="width:190px" name="note' + i + '" value="' + esc(s.note || '') + '" placeholder="' + esc(LSL.statNote({ mode: s.mode, metric: s.metric })) + '" /></td>' +
          '<td><select name="link' + i + '">' + linkOpts.map(function (o) { return '<option value="' + o.v + '"' + (s.link === o.v ? ' selected' : '') + '>' + o.t + '</option>'; }).join('') + '</select></td>' +
          '<td class="num">' + esc(LSL.statValue(s)) + '<small> ' + esc(s.unit) + '</small></td></tr>';
      }).join('') + '</table><button class="btn" type="submit" style="margin-top:14px">保存统计数据</button></form>';
      h += '<p class="mono" style="margin-top:12px;letter-spacing:.08em">请使用真实数据：优先「系统自动统计」；手动填写时务必写清统计口径（如“截至 11 月 30 日，基金会到账口径”）。口径留空则显示默认口径。</p>';
    } else if (tabs.content === 'rules') {
      var R = ct.rules;
      h += '<form id="rulesForm" class="rv"><label class="check" style="font-size:14px"><input type="checkbox" name="confirmed"' + (R.confirmed ? ' checked' : '') + ' /> 规则已最终确认（不勾选时，商户端提示「试行分值，以最终确认规则为准」）</label><div class="a-grid c3">' + LSL.SECTIONS.map(function (s) {
        var r = R[s.key];
        return '<div class="card">' + '<h3 style="margin-bottom:12px">' + chip(s.key) + '</h3>' + field('首页一句话', s.key + '_brief', r.brief) + area('适用范围', s.key + '_what', r.what) + area('详细规则（每行一条）', s.key + '_rules', r.rules.join('\n')) + field('上限', s.key + '_cap', r.cap) + field('核验方式', s.key + '_verify', r.verify) + '</div>';
      }).join('') + '</div><button class="btn" type="submit" style="margin-top:14px">保存积分规则</button></form>';
    } else if (tabs.content === 'join') {
      var j = ct.join;
      h += '<form id="joinForm" class="card rv" style="max-width:760px">' + field('标题', 'title', j.title) + area('会员简介（首页圆圈入口进入后显示）', 'intro', j.intro) +
        '<div class="row">' + area('非会员（每行一条）', 'nonMember', j.nonMember.join('\n')) + area('会员 · 麓商友 / 麓商同行（每行一条）', 'member', j.member.join('\n')) + '</div>' +
        upload('会员详细（会员权益长图，点「会员详细 →」查看）', 'detailImage', j.detailImage, 'long') +
        '<p class="muted" style="font-size:12px;margin:-6px 0 12px">会员与非会员的区别显示在入会页面（首页 Banner 进入），会员一栏最下方是「会员详细 →」。</p><button class="btn" type="submit">保存</button></form>';
    } else if (tabs.content === 'rotation') {
      var rot = ct.rotation || [];
      h += '<div class="a-sub">关于商联 · 轮值商户 <button class="btn sm" data-rotation-edit="">＋ 新增轮值</button></div>';
      h += '<table class="tbl rv"><tr><th>#</th><th>轮值商户</th><th>轮值期</th><th>介绍</th><th>状态</th><th>排序</th><th>操作</th></tr>' + rot.map(function (r, i) {
        var m = r.merchantId ? LSL.find('merchants', r.merchantId) : null;
        return '<tr><td class="mono">' + pad(i + 1) + '</td><td><b>' + esc(r.name || (m ? m.name : '—')) + '</b>' + (m ? '<br><small>' + esc(m.code) + '</small>' : '') + '</td><td>' + esc(r.period) + '</td><td><small>' + esc(r.intro) + '</small></td>' +
          '<td><span class="status ' + (r.active ? 'active' : 'off') + '">' + (r.active ? '展示中' : '已隐藏') + '</span></td>' +
          '<td><div class="ops"><button class="btn sm ghost" data-move="content.rotation:' + r.id + ':-1"' + (i ? '' : ' disabled') + '>↑</button><button class="btn sm ghost" data-move="content.rotation:' + r.id + ':1"' + (i < rot.length - 1 ? '' : ' disabled') + '>↓</button></div></td>' +
          '<td><div class="ops"><button class="btn sm green" data-rotation-edit="' + r.id + '">编辑</button><button class="btn sm ghost" data-toggle="content.rotation:' + r.id + '">' + (r.active ? '隐藏' : '展示') + '</button><button class="btn sm ghost" data-del="content.rotation:' + r.id + '">删除</button></div></td></tr>';
      }).join('') + '</table><p class="mono" style="margin-top:12px;letter-spacing:.06em">商户端「关于商联」显示展示中的轮值商户，排第一的标为「本期轮值」，其后为「下期」</p>';
    } else if (tabs.content === 'friends') {
      h += '<div class="a-sub">我的商友 · 所有商户看到的都一样 <button class="btn sm" data-friend-edit="">＋ 新增商友</button></div>';
      h += '<table class="tbl rv"><tr><th>#</th><th>品牌</th><th>标签</th><th>排序</th><th>操作</th></tr>' + ct.friends.map(function (f, i) {
        return '<tr><td class="mono">' + pad(i + 1) + '</td><td><b>' + esc(f.name) + '</b></td><td class="mono">' + esc(f.tag) + '</td>' +
          '<td><div class="ops"><button class="btn sm ghost" data-move="content.friends:' + f.id + ':-1"' + (i ? '' : ' disabled') + '>↑</button><button class="btn sm ghost" data-move="content.friends:' + f.id + ':1"' + (i < ct.friends.length - 1 ? '' : ' disabled') + '>↓</button></div></td>' +
          '<td><div class="ops"><button class="btn sm green" data-friend-edit="' + f.id + '">编辑</button><button class="btn sm ghost" data-del="content.friends:' + f.id + '">删除</button></div></td></tr>';
      }).join('') + '</table>';
    } else if (tabs.content === 'follow') {
      var fo = ct.follow;
      h += '<form id="followForm" class="card rv" style="max-width:900px">' + field('标题', 'title', fo.title) + '<div class="a-grid c3">' + fo.items.map(function (q, i) {
        return '<div>' + field('名称', 'name' + i, q.name) + field('账号 / 说明', 'handle' + i, q.handle, 'text', 'placeholder="如 @麓商联"') + upload('二维码图片', 'image' + i, q.image) + '</div>';
      }).join('') + '</div><button class="btn" type="submit">保存</button></form><p class="mono" style="margin-top:12px;letter-spacing:.06em">显示在商户端首页最后「期待你的加入」</p>';
    } else {
      h += '<div class="a-grid c2"><form id="aboutForm" class="card rv">' + area('麓商联介绍', 'intro', ct.about.intro) + area('一句话使命', 'mission', ct.about.mission) + '<button class="btn" type="submit">保存</button></form><div>';
      h += '<div class="a-sub" style="margin-top:0">遇到问题找谁 <button class="btn sm" data-topic-edit="">＋ 新增事项</button></div>';
      h += '<table class="tbl rv"><tr><th>事项</th><th>对接人</th><th>操作</th></tr>' + ct.topics.map(function (t) {
        var s = LSL.find('staff', t.staffId);
        return '<tr><td><b>' + esc(t.name) + '</b></td><td>' + (s ? esc(s.name) + ' <small>' + esc(s.title) + '</small>' : '<small>未设置</small>') + '</td><td><div class="ops"><button class="btn sm green" data-topic-edit="' + t.id + '">编辑</button><button class="btn sm ghost" data-del="content.topics:' + t.id + '">删除</button></div></td></tr>';
      }).join('') + '</table><p class="mono" style="margin-top:12px;letter-spacing:.06em">商户端「关于商联」最上方：选择事项后显示对应工作人员和联系方式</p></div></div>';
    }
    return h;
  }

  /* ---------- 商圈管理 ---------- */
  function vDistricts() {
    var db = LSL.db(), list = db.districts.slice().sort(function (a, b) { return a.order - b.order; });
    var h = head('商圈管理', list.filter(function (d) { return d.active; }).length + ' 个启用中');
    h += '<div class="a-sub">商圈 <button class="btn sm" data-district-edit="">＋ 新增商圈</button></div>';
    h += '<table class="tbl rv"><tr><th>商圈</th><th>说明</th><th>门店数</th><th>本商圈活动</th><th>排序</th><th>状态</th><th>操作</th></tr>' + list.map(function (d, i) {
      var mc = db.merchants.filter(function (m) { return (m.districts || []).indexOf(d.id) >= 0; }).length;
      var tc = db.tasks.filter(function (t) { return (t.districts || []).indexOf(d.id) >= 0; }).length;
      return '<tr><td><b>' + esc(d.name) + '</b></td><td><small>' + esc(d.desc || '—') + '</small></td><td class="num">' + mc + '</td><td class="num">' + tc + '</td>' +
        '<td><div class="ops"><button class="btn sm ghost" data-dmove="' + d.id + ':-1"' + (i ? '' : ' disabled') + '>↑</button><button class="btn sm ghost" data-dmove="' + d.id + ':1"' + (i < list.length - 1 ? '' : ' disabled') + '>↓</button></div></td>' +
        '<td><span class="status ' + (d.active ? 'active' : 'off') + '">' + (d.active ? '启用' : '停用') + '</span></td>' +
        '<td><div class="ops"><button class="btn sm green" data-district-edit="' + d.id + '">编辑</button><button class="btn sm ghost" data-toggle="districts:' + d.id + '">' + (d.active ? '停用' : '启用') + '</button>' + (mc || tc || API ? '' : '<button class="btn sm ghost" data-del="districts:' + d.id + '">删除</button>') + '</div></td></tr>';
    }).join('') + '</table><p class="mono" style="margin-top:12px;letter-spacing:.06em">商家注册（申请入驻）时选择所属商圈（单选），后台可在商户管理中修改 · 已有门店或活动的商圈只能停用，不能删除</p>';
    return h;
  }

  /* ---------- 公益项目 ---------- */
  function vCharity() {
    var db = LSL.db(), list = db.charity.slice().sort(function (a, b) { return a.order - b.order; });
    var h = head('公益项目', list.filter(function (p) { return p.active; }).length + ' 个上线中');
    h += '<div class="a-sub">商户端「公益参与」 <button class="btn sm" data-charity-edit="">＋ 新增项目</button></div>';
    h += '<table class="tbl rv"><tr><th>配图</th><th>项目</th><th>已筹 / 目标</th><th>参与门店</th><th>待审核申报</th><th>排序</th><th>状态</th><th>操作</th></tr>' + list.map(function (p, i) {
      var pend = p.pending != null ? p.pending : db.claims.filter(function (c) { return c.projectId === p.id && c.status === 'pending'; }).length;
      return '<tr><td>' + (p.image ? '<img class="thumb wide" src="' + p.image + '" data-view alt="" />' : '—') + '</td><td><b>' + esc(p.title) + '</b><br><small>' + esc(p.org) + ' · ' + esc(p.summary) + '</small></td>' +
        '<td class="num">' + fmtNum(p.raised) + '<small> / ' + fmtNum(p.target) + ' 元</small></td><td class="num">' + (p.donors || 0) + '</td><td>' + (pend ? '<span class="status pending">' + pend + ' 条</span>' : '<small>—</small>') + '</td>' +
        '<td><div class="ops"><button class="btn sm ghost" data-cmove="' + p.id + ':-1"' + (i ? '' : ' disabled') + '>↑</button><button class="btn sm ghost" data-cmove="' + p.id + ':1"' + (i < list.length - 1 ? '' : ' disabled') + '>↓</button></div></td>' +
        '<td><span class="status ' + (p.active ? 'active' : 'off') + '">' + (p.active ? '上线' : '下线') + '</span></td>' +
        '<td><div class="ops"><button class="btn sm green" data-charity-edit="' + p.id + '">编辑</button><button class="btn sm ghost" data-toggle="charity:' + p.id + '">' + (p.active ? '下线' : '上线') + '</button>' + (API ? '' : '<button class="btn sm ghost" data-del="charity:' + p.id + '">删除</button>') + '</div></td></tr>';
    }).join('') + '</table><p class="mono" style="margin-top:12px;letter-spacing:.06em">商户选择项目 → 按指引捐赠 → 上传凭证申报 → 「审核中心」通过后发放公益捐赠值，并自动计入项目已筹金额</p>';
    return h;
  }

  /* ---------- 工作人员 ---------- */
  function vStaff() {
    var list = LSL.db().staff.slice().sort(function (a, b) { return a.order - b.order; });
    var h = head('工作人员', list.filter(function (s) { return s.visible; }).length + ' 位展示中');
    h += '<div class="a-sub">工作人员展示 <button class="btn sm" data-staff-edit="">＋ 新增工作人员</button></div>';
    h += '<table class="tbl rv"><tr><th>头像</th><th>姓名 / 职务</th><th>负责事项</th><th>联系方式</th><th>排序</th><th>状态</th><th>操作</th></tr>' + list.map(function (s, i) {
      return '<tr><td><span class="ava" style="--c:' + esc(s.color) + ';width:40px;height:40px;font-size:14px">' + (s.photo ? '<img src="' + s.photo + '" alt="" />' : esc(s.name.slice(-1))) + '</span></td><td><b>' + esc(s.name) + '</b><br><small>' + esc(s.title) + '</small></td><td><small>' + esc(s.duties) + '</small></td>' +
        '<td><small>电话 ' + esc(s.phone) + '<br>微信 ' + esc(s.wechat) + '</small></td>' +
        '<td><div class="ops"><button class="btn sm ghost" data-smove="' + s.id + ':-1"' + (i ? '' : ' disabled') + '>↑</button><button class="btn sm ghost" data-smove="' + s.id + ':1"' + (i < list.length - 1 ? '' : ' disabled') + '>↓</button></div></td>' +
        '<td><span class="status ' + (s.visible ? 'active' : 'off') + '">' + (s.visible ? '展示' : '隐藏') + '</span></td>' +
        '<td><div class="ops"><button class="btn sm green" data-staff-edit="' + s.id + '">编辑</button><button class="btn sm ghost" data-svis="' + s.id + '">' + (s.visible ? '隐藏' : '展示') + '</button><button class="btn sm ghost" data-del="staff:' + s.id + '">删除</button></div></td></tr>';
    }).join('') + '</table><p class="mono" style="margin-top:12px;letter-spacing:.06em">联系方式建议使用工作电话或企业微信，不公开个人手机号</p>';
    return h;
  }

  /* ---------- 入会申请（麓商友 / 麓商同行） ---------- */
  function vLeads() {
    var all = LSL.db().leads, f = tabs.leads;
    var list = all.filter(function (l) { return f === 'all' || l.status === f; });
    var h = head('入会申请', all.filter(function (l) { return l.status === 'new'; }).length + ' 条待审核');
    h += tabBar('leads', [['all', '全部 ' + all.length]].concat(Object.keys(LSL.LEAD_STATUS).map(function (k) { return [k, LSL.LEAD_STATUS[k] + ' ' + all.filter(function (l) { return l.status === k; }).length]; })));
    h += '<div class="a-sub">申请列表 <button class="btn sm green" data-export>导出 Excel（CSV）</button></div>';
    h += list.length ? '<table class="tbl rv"><tr><th>提交时间</th><th>姓名 / 手机号</th><th>公司 & 品牌</th><th>类型</th><th>已绑定门店</th><th>审核状态</th><th>备注</th></tr>' + list.map(function (l) {
      var ms = LSL.merchantsOfPhone(l.phone);
      return '<tr><td><small>' + fmtDate(l.createdAt) + '</small></td><td><b>' + esc(l.name) + '</b><br><small>' + esc(l.phone) + '</small></td><td>' + esc(l.company || '—') + '</td><td><span class="chip synergy">' + esc(l.type) + '</span></td>' +
        '<td><small>' + (ms.length ? ms.map(function (m) { return esc(m.name) + (m.memberType ? '（' + esc(m.memberType) + '）' : ''); }).join('<br>') : '未注册 / 未绑店') + '</small></td>' +
        '<td><select data-lead-status="' + l.id + '">' + Object.keys(LSL.LEAD_STATUS).map(function (k) { return '<option value="' + k + '"' + (l.status === k ? ' selected' : '') + '>' + LSL.LEAD_STATUS[k] + '</option>'; }).join('') + '</select></td>' +
        '<td><small>' + esc(l.note || '—') + '</small><br><button class="btn sm ghost" data-lead-note="' + l.id + '">写备注</button></td></tr>';
    }).join('') + '</table>' : '<div class="card empty rv">暂无申请</div>';
    h += '<p class="mono" style="margin-top:12px;letter-spacing:.06em">设为「已通过」后，该手机号已绑定的门店自动标记为对应会员；未绑店的，可在「商户管理 → 编辑」中手动设置</p>';
    return h;
  }
  function exportLeads() {
    if (API) return when(LSL.exportCsv('leads'), function (r) { if (!r.ok) toast(r.msg); });
    var rows = [['提交时间', '姓名', '手机号', '公司&品牌', '类型', '审核状态', '备注']].concat(LSL.db().leads.map(function (l) {
      return [fmtDate(l.createdAt), l.name, l.phone, l.company, l.type, LSL.LEAD_STATUS[l.status], l.note];
    }));
    var csv = '﻿' + rows.map(function (r) { return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'lsl-join-' + fmtDate(Date.now()).slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    LSL.log('导出入会申请');
  }

  /* ---------- 数据统计 ---------- */
  function vStats() {
    if (API && LSL.overview()) return vStatsApi(LSL.overview());
    var db = LSL.db();
    var issued = db.ledger.filter(function (l) { return l.type === 'earn'; }).reduce(function (s, l) { return s + l.points; }, 0);
    var spent = db.ledger.filter(function (l) { return l.type === 'spend'; }).reduce(function (s, l) { return s - l.points; }, 0);
    var reviewed = db.claims.filter(function (c) { return c.status !== 'pending' && c.status !== 'withdrawn'; });
    var rate = reviewed.length ? Math.round(reviewed.filter(function (c) { return c.status === 'approved' || c.status === 'revoked'; }).length / reviewed.length * 100) : 0;
    var bySec = {}; LSL.SECTIONS.forEach(function (s) { bySec[s.key] = db.merchants.reduce(function (t, m) { return t + (m.sections[s.key] || 0); }, 0); });
    var total = LSL.SECTIONS.reduce(function (t, s) { return t + bySec[s.key]; }, 0) || 1;
    var h = head('数据统计', '截至 ' + fmtDate(Date.now()));
    h += '<div class="a-grid c4 tilt">' + kpi('累计发放', fmtNum(issued), '+', 'POINTS ISSUED') + kpi('累计消耗', fmtNum(spent), '-', 'POINTS SPENT') + kpi('申报通过率', rate, '%', 'APPROVAL RATE') + kpi('入驻商户', db.merchants.length, '家', 'MERCHANTS') + '</div>';
    h += '<div class="a-grid c4 tilt" style="margin-top:20px">' + kpi('注册用户', db.users.length, '人', 'USERS') + kpi('联合会会员', db.merchants.filter(function (m) { return m.memberType; }).length, '家', 'MEMBERS') + kpi('公益已筹', fmtNum(LSL.statValue({ mode: 'auto', metric: 'donation' })), '元', 'GIVING') + kpi('非商户个人用户', LSL.persons().length, '人', 'PERSONS') + '</div>';
    h += '<div class="a-sub">三大板块贡献分布</div><div class="card dist rv">' + LSL.SECTIONS.map(function (s) {
      return '<div class="dist-row"><b>' + s.name + '</b><div class="bar rv"><i class="' + s.key + '" style="--w:' + (bySec[s.key] / total * 100) + '%"></i></div><span>' + fxNum('num', bySec[s.key], 'dist-' + s.key + '-' + bySec[s.key], FX_SEC[s.key]) + '</span></div>';
    }).join('') + '</div>';
    var rank = LSL.stores().sort(function (a, b) { return LSL.annual(b) - LSL.annual(a); });
    h += '<div class="a-sub">商户贡献排行</div><table class="tbl rv"><tr><th>#</th><th>门店</th>' + LSL.SECTIONS.map(function (s) { return '<th>' + s.name + '</th>'; }).join('') + '<th>年度贡献</th><th>等级</th></tr>' + rank.map(function (m, k) {
      var a = LSL.annual(m);
      return '<tr><td class="num' + (k < 3 ? ' orange' : '') + '">' + pad(k + 1) + '</td><td><b>' + esc(m.name) + '</b></td>' + LSL.SECTIONS.map(function (s) { return '<td class="num">' + (m.sections[s.key] || 0) + '</td>'; }).join('') + '<td class="num">' + a + '</td><td>' + LSL.level(a).cur.name + '</td></tr>';
    }).join('') + '</table>';
    return h;
  }
  // 接口模式：全部数字来自服务端统计；可导出 CSV
  function vStatsApi(o) {
    var h = head('数据统计', '截至 ' + fmtDate(Date.now()) + ' · ' + o.year + ' 年度');
    h += '<div class="a-grid c4 tilt">' + kpi('累计发放', fmtNum(o.issued), '+', 'POINTS ISSUED') + kpi('累计消耗', fmtNum(o.spent), '-', 'POINTS SPENT') + kpi('申报通过率', o.approvalRate, '%', 'APPROVAL RATE') + kpi('入驻商户', o.merchants, '家', 'MERCHANTS') + '</div>';
    h += '<div class="a-grid c4 tilt" style="margin-top:20px">' + kpi('注册用户', o.users, '人', 'USERS') + kpi('联合会会员', o.members, '家', 'MEMBERS') + kpi('公益已筹', fmtNum(o.donation), '元', 'GIVING') + kpi('非商户个人用户', o.persons, '人', 'PERSONS') + '</div>';
    var total = LSL.SECTIONS.reduce(function (t, s) { return t + (o.sections[s.key] || 0); }, 0) || 1;
    h += '<div class="a-sub">三大板块贡献分布 <span class="mono">' + o.year + ' 年度</span></div><div class="card dist rv">' + LSL.SECTIONS.map(function (s) {
      var v = o.sections[s.key] || 0;
      return '<div class="dist-row"><b>' + s.name + '</b><div class="bar rv"><i class="' + s.key + '" style="--w:' + (v / total * 100) + '%"></i></div><span>' + fxNum('num', v, 'dist-' + s.key + '-' + v) + '</span></div>';
    }).join('') + '</div>';
    h += '<div class="a-sub">导出数据 <span class="mono">CSV，Excel 可直接打开</span></div><form class="card export-bar rv" id="exportForm">' +
      '<label>开始日期 <input type="date" name="from" /></label><label>结束日期 <input type="date" name="to" /></label>' +
      '<span class="ops"><button class="btn sm" data-export-type="accounts" type="button">账号与积分</button><button class="btn sm" data-export-type="ledger" type="button">积分流水</button>' +
      '<button class="btn sm" data-export-type="claims" type="button">申报记录</button><button class="btn sm" data-export-type="orders" type="button">兑换订单</button><button class="btn sm" data-export-type="leads" type="button">入会申请</button></span>' +
      '<small class="muted">日期只对流水、申报、订单、入会申请生效；留空导出全部。导出会记入操作日志。</small></form>';
    h += '<div class="a-sub">商户贡献排行 <span class="mono">前 100 名</span></div><table class="tbl rv"><tr><th>#</th><th>门店</th>' + LSL.SECTIONS.map(function (s) { return '<th>' + s.name + '</th>'; }).join('') + '<th>年度贡献</th><th>可用积分</th><th>等级</th></tr>' + o.ranking.map(function (m, k) {
      return '<tr><td class="num' + (k < 3 ? ' orange' : '') + '">' + pad(k + 1) + '</td><td><b>' + esc(m.name) + '</b></td>' + LSL.SECTIONS.map(function (s) { return '<td class="num">' + (m.sections[s.key] || 0) + '</td>'; }).join('') + '<td class="num">' + m.annual + '</td><td class="num">' + m.points + '</td><td>' + esc(m.level) + '</td></tr>';
    }).join('') + '</table>';
    return h;
  }
  function kpi(lbl, v, unit, en) { return '<div class="card kpi rv"><div class="num">' + fxNum('fxw', v, 'kpi-' + lbl + '-' + v) + '<em>' + unit + '</em></div><div class="lbl">' + lbl + '</div><div class="mono">' + en + '</div></div>'; }

  /* ---------- 用户管理（仅超级管理员） ---------- */
  function vUsers() {
    var db = LSL.db(), me = LSL.admin();
    var h = head('用户管理', '仅超级管理员可见');
    h += '<div class="a-sub">后台用户 · 麓湖运营人员 <button class="btn sm" data-admin-add>＋ 新增用户</button></div>';
    h += '<table class="tbl rv"><tr><th>账号</th><th>姓名</th><th>手机号</th><th>角色</th><th>状态</th><th>最近登录</th><th>创建时间</th><th>操作</th></tr>' + db.admins.map(function (a) {
      var self = a.id === me.id;
      return '<tr class="' + (self ? 'me' : '') + '"><td class="mono" style="font-size:13px;color:var(--ink)">' + esc(a.username) + (self ? ' <small>（我）</small>' : '') + '</td><td><b>' + esc(a.name) + '</b></td><td>' + esc(a.phone || '—') + '</td>' +
        '<td><span class="chip ' + (a.role === 'super' ? 'donation' : 'plain') + '">' + LSL.ADMIN_ROLES[a.role] + '</span></td><td><span class="status ' + a.status + '">' + (a.status === 'active' ? '正常' : '已停用') + '</span>' + (a.mustChange ? '<br><small>待改初始密码</small>' : '') + '</td>' +
        '<td><small>' + fmtDate(a.lastLoginAt) + '</small></td><td><small>' + fmtDate(a.createdAt) + '</small></td>' +
        '<td><div class="ops"><button class="btn sm green" data-admin-edit="' + a.id + '">编辑</button><button class="btn sm" data-admin-reset="' + a.id + '">重置密码</button>' +
        (self ? '' : '<button class="btn sm ghost" data-admin-status="' + a.id + '">' + (a.status === 'active' ? '停用' : '启用') + '</button>' + (API ? '' : '<button class="btn sm ghost" data-admin-del="' + a.id + '">删除</button>')) + '</div></td></tr>';
    }).join('') + '</table>';
    h += '<p class="mono" style="margin-top:12px;letter-spacing:.06em">超级管理员：全部功能 + 用户管理 · 运营人员：除用户管理外的全部功能 · 至少保留一名超级管理员</p>';
    h += '<div class="a-sub">操作日志 <span class="mono">最近 50 条</span></div>';
    h += db.adminLogs.length ? '<table class="tbl rv"><tr><th>时间</th><th>操作人</th><th>操作</th></tr>' + db.adminLogs.slice(0, 50).map(function (l) {
      return '<tr><td><small>' + fmtDate(l.createdAt) + '</small></td><td>' + esc(l.adminName) + '</td><td>' + esc(l.action) + '</td></tr>';
    }).join('') + '</table>' : '<div class="card empty rv">暂无日志</div>';
    return h;
  }
  function editAdmin(id) {
    var a = id ? LSL.find('admins', id) : { username: '', name: '', phone: '', role: 'ops' };
    modal(id ? '编辑用户 · ' + a.username : '新增后台用户',
      (id ? '' : field('登录账号（字母 / 数字 / 下划线）', 'username', '', 'text', 'required pattern="[A-Za-z0-9_]{3,20}"')) +
      '<div class="row">' + field('姓名', 'name', a.name, 'text', 'required') + field('手机号', 'phone', a.phone) + '</div>' +
      select('角色', 'role', [{ v: 'ops', t: '运营人员（不能管理用户）' }, { v: 'super', t: '超级管理员（全部权限）' }], a.role) +
      (id ? '' : field(API ? '初始密码（留空自动生成；8 位以上，含字母和数字）' : '初始密码（留空自动生成）', 'password', '', 'text', 'minlength="' + (API ? 8 : 6) + '"') + '<p class="muted" style="font-size:12px;margin:-6px 0 12px">新用户首次登录后需修改密码。</p>'),
      function (fd) {
        var r;
        if (id) r = LSL.updateAdmin(id, { name: fd.get('name'), phone: fd.get('phone'), role: fd.get('role') });
        else r = LSL.addAdmin({ username: fd.get('username'), name: fd.get('name'), phone: fd.get('phone'), role: fd.get('role'), password: fd.get('password') });
        var done = function (r) {
          if (!r.ok) { toast(r.msg); return false; }
          toast('已保存');
          if (!id) setTimeout(function () { showPassword('用户已创建', r.admin.username, r.password); }, 50);
        };
        return r && r.then ? r.then(done) : done(r);
      });
  }

  var VIEWS = { banners: vBanners, review: vReview, merchants: vMerchants, districts: vDistricts, tasks: vTasks, charity: vCharity, rewards: vRewards, orders: vOrders, academy: vAcademy, content: vContent, staff: vStaff, leads: vLeads, stats: vStats, users: vUsers };

  /* ---------- 编辑弹窗 ---------- */
  // 保存结果：失败时提示并保持弹窗（返回 false），兼容同步 / Promise
  function saved(r, ok) {
    var done = function (x) { x = x || { ok: true }; if (x.ok === false) { toast(x.msg); return false; } ok(x); };
    return r && typeof r.then === 'function' ? r.then(done) : done(r);
  }
  function editTask(id) {
    var t = id ? LSL.find('tasks', id) : { cat: LSL.TASK_CATS[0], audience: 'all', section: 'synergy', form: '线上参与', districts: [], points: 20, pointsText: '', verify: '', desc: '', title: '', signup: '', join: '', finish: '', active: true };
    modal(id ? '编辑活动' : '新建活动',
      field('标题', 'title', t.title, 'text', 'required') +
      '<div class="row">' + select('活动分类', 'cat', LSL.TASK_CATS, t.cat || LSL.TASK_CATS[0]) + select('参与对象', 'audience', audOpts(), t.audience || 'all') + '</div>' +
      checks('所属商圈（不选 = 全域活动）', 'districts', distOpts(), t.districts) +
      select('参与形式', 'form', LSL.FORMS, t.form) +
      '<p class="muted" style="font-size:12px;margin:-6px 0 12px">积分板块按分类自动对应：公益活动 → 公益捐赠值，商圈共创 → 商圈共生值，点评 / 体验任务 → 社区参与值</p>' +
      field('报名要求', 'signup', t.signup, 'text', 'placeholder="如：联系活动运营报名 / 无需报名"') + field('参与要求', 'join', t.join, 'text', 'placeholder="时间、地点、要做什么"') + field('完成要求（计分条件）', 'finish', t.finish, 'text', 'placeholder="如：完成整场并签到后计分"') +
      '<div class="row">' + field('积分值（审核默认发放）', 'points', t.points, 'number', 'min="0" required') + field('积分说明（展示）', 'pointsText', t.pointsText, 'text', 'placeholder="如 20 分 / 份"') + '</div>' +
      field('核验方式', 'verify', t.verify) + area('说明', 'desc', t.desc) + select('状态', 'active', [{ v: '1', t: '开放' }, { v: '0', t: '停用' }], t.active ? '1' : '0'),
      function (fd) {
        var pts = Number(fd.get('points')) || 0;
        return saved(LSL.upsert('tasks', { id: id || undefined, title: fd.get('title'), cat: fd.get('cat'), audience: fd.get('audience'), districts: fd.getAll('districts'), section: LSL.CAT_SECTION[fd.get('cat')], form: fd.get('form'), signup: fd.get('signup'), join: fd.get('join'), finish: fd.get('finish'), points: pts, pointsText: fd.get('pointsText') || pts + ' 分', verify: fd.get('verify'), desc: fd.get('desc'), active: fd.get('active') === '1' }), function () { LSL.log((id ? '编辑' : '新建') + '活动：' + fd.get('title')); toast('已保存'); });
      });
  }
  function editReward(id) {
    var r = id ? LSL.find('rewards', id) : { name: '', desc: '', cost: 100, stock: 5, category: LSL.REWARD_CATS[0], audience: 'all', cond: '', valid: '', active: true };
    modal(id ? '编辑权益' : '新增权益', field('名称', 'name', r.name, 'text', 'required') + field('说明', 'desc', r.desc) +
      '<div class="row">' + field('所需积分', 'cost', r.cost, 'number', 'min="1" required') + field('库存', 'stock', r.stock, 'number', 'min="0" required') + '</div>' +
      '<div class="row">' + field('兑换条件', 'cond', r.cond, 'text', 'placeholder="如：每店每季度限兑 2 次"') + field('有效期', 'valid', r.valid, 'text', 'placeholder="如：兑换后 60 天内使用"') + '</div>' +
      '<div class="row">' + select('分类', 'category', LSL.REWARD_CATS, r.category) + select('参与对象', 'audience', audOpts(), r.audience || 'all') + '</div>' +
      '<div class="row">' + select('状态', 'active', [{ v: '1', t: '上架' }, { v: '0', t: '下架' }], r.active ? '1' : '0') + '</div>',
      function (fd) {
        LSL.upsert('rewards', { id: id || undefined, name: fd.get('name'), desc: fd.get('desc'), cost: Number(fd.get('cost')), stock: Number(fd.get('stock')), cond: fd.get('cond'), valid: fd.get('valid'), category: fd.get('category'), audience: fd.get('audience'), active: fd.get('active') === '1' });
        LSL.log((id ? '编辑' : '新增') + '权益：' + fd.get('name')); toast('已保存');
      });
  }
  function toLocalInput(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function editCourse(id) {
    var ac = LSL.db().academy;
    var c = id ? ac.courses.filter(function (x) { return x.id === id; })[0] : { title: '', teacher: '', start: Date.now() + 7 * 86400000, place: '', points: 30, desc: '', active: true, awarded: [] };
    modal(id ? '编辑课程' : '新增课程', field('课程名称', 'title', c.title, 'text', 'required') + '<div class="row">' + field('讲师', 'teacher', c.teacher) + field('到场发分', 'points', c.points, 'number', 'min="0"') + '</div>' +
      '<div class="row">' + field('上课时间', 'start', toLocalInput(c.start), 'datetime-local', 'required') + field('地点', 'place', c.place) + '</div>' + area('课程简介', 'desc', c.desc),
      function (fd) {
        LSL.upsert('academy.courses', { id: id || undefined, title: fd.get('title'), teacher: fd.get('teacher'), start: new Date(fd.get('start')).getTime(), place: fd.get('place'), points: Number(fd.get('points')) || 0, desc: fd.get('desc'), active: true, awarded: c.awarded || [] });
        LSL.log((id ? '编辑' : '新增') + '课程：' + fd.get('title')); toast('已保存');
      });
  }
  function editMerchant(id) {
    var m = id ? LSL.find('merchants', id) : { name: '', category: '', unit: '', contact: '', districts: [], memberType: '' };
    modal(id ? '编辑商户 · ' + m.name : '新增商户', field('门店名称', 'name', m.name, 'text', 'required') + '<div class="row">' + field('业态', 'category', m.category) + field('铺位号', 'unit', m.unit) + '</div>' + field('联系人', 'contact', m.contact) +
      select('所属商圈', 'district', [{ v: '', t: '请选择' }].concat(distOpts()), (m.districts || [])[0] || '') +
      select('联合会会员', 'memberType', [{ v: '', t: '非会员' }].concat(LSL.MEMBER_TYPES.map(function (t) { return { v: t, t: t }; })), m.memberType),
      function (fd) {
        var d = { name: fd.get('name'), category: fd.get('category'), unit: fd.get('unit'), contact: fd.get('contact'), districts: fd.get('district') ? [fd.get('district')] : [], memberType: fd.get('memberType') };
        if (!d.districts.length) { toast('请选择所属商圈'); return false; }
        if (id) { d.id = id; return saved(LSL.upsert('merchants', d), function () { LSL.log('编辑商户：' + d.name); toast('已保存'); }); }
        return saved(LSL.addMerchant(d), function (nm) { toast('已新增，绑定码 ' + nm.bindCode); });
      });
  }
  function editDistrict(id) {
    var list = LSL.db().districts, d = id ? LSL.find('districts', id) : { name: '', desc: '', active: true };
    modal(id ? '编辑商圈' : '新增商圈', field('商圈名称', 'name', d.name, 'text', 'required placeholder="如 CPI、麓坊中心"') + field('说明（选填）', 'desc', d.desc),
      function (fd) {
        var maxOrder = list.reduce(function (m, x) { return Math.max(m, x.order || 0); }, 0);
        return saved(LSL.upsert('districts', { id: id || undefined, name: String(fd.get('name')).trim(), desc: fd.get('desc'), active: id ? d.active : true, order: id ? d.order : maxOrder + 1 }), function () {
          LSL.log((id ? '编辑' : '新增') + '商圈：' + fd.get('name')); toast('已保存');
        });
      });
  }
  function editCharity(id) {
    var list = LSL.db().charity, p = id ? LSL.find('charity', id) : { title: '', org: '麓湖社区发展基金会', summary: '', desc: '', guide: '', target: 10000, raised: 0, donors: 0, image: '', active: true };
    modal(id ? '编辑公益项目' : '新增公益项目', upload('项目配图（16:9）', 'image', p.image, true) + '<div class="row">' + field('项目名称', 'title', p.title, 'text', 'required') + field('发起机构', 'org', p.org) + '</div>' +
      field('一句话简介', 'summary', p.summary) + area('项目介绍', 'desc', p.desc) + area('参与指引（如何捐赠、如何申报）', 'guide', p.guide) +
      '<div class="row">' + field('目标金额（元）', 'target', p.target, 'number', 'min="0"') + field('已筹金额（元）', 'raised', p.raised, 'number', 'min="0"') + field('参与门店数', 'donors', p.donors, 'number', 'min="0"') + '</div>' +
      '<p class="muted" style="font-size:12px;margin:-6px 0 12px">申报审核通过后，已筹金额和参与门店数会自动累加；线下到账的可在这里手动校正。</p>',
      function (fd) {
        var maxOrder = list.reduce(function (m, x) { return Math.max(m, x.order || 0); }, 0);
        LSL.upsert('charity', { id: id || undefined, image: fd.get('image'), title: fd.get('title'), org: fd.get('org'), summary: fd.get('summary'), desc: fd.get('desc'), guide: fd.get('guide'), target: Number(fd.get('target')) || 0, raised: Number(fd.get('raised')) || 0, donors: Number(fd.get('donors')) || 0, active: id ? p.active : true, order: id ? p.order : maxOrder + 1 });
        LSL.log((id ? '编辑' : '新增') + '公益项目：' + fd.get('title')); toast('已保存');
      });
  }
  function editFriend(id) {
    var f = id ? LSL.db().content.friends.filter(function (x) { return x.id === id; })[0] : { name: '', tag: 'PARTNER' };
    modal(id ? '编辑商友' : '新增商友', field('品牌名称', 'name', f.name, 'text', 'required') + field('英文标签', 'tag', f.tag, 'text', 'placeholder="如 SPONSOR / PARTNER / VENUE"'),
      function (fd) { LSL.upsert('content.friends', { id: id || undefined, name: fd.get('name'), tag: String(fd.get('tag') || '').toUpperCase() }); LSL.log((id ? '编辑' : '新增') + '商友：' + fd.get('name')); toast('已保存'); });
  }
  function editRotation(id) {
    if (!LSL.db().content.rotation) LSL.db().content.rotation = [];
    var r = id ? LSL.db().content.rotation.filter(function (x) { return x.id === id; })[0] : { merchantId: '', name: '', period: '', intro: '', active: true };
    var mopts = [{ v: '', t: '不关联（手动填写名称）' }].concat(LSL.stores().map(function (m) { return { v: m.id, t: m.name + ' · ' + m.code }; }));
    modal(id ? '编辑轮值商户' : '新增轮值商户', select('轮值商户', 'merchantId', mopts, r.merchantId) + field('显示名称（不填则用商户名称）', 'name', r.name) +
      field('轮值期', 'period', r.period, 'text', 'required placeholder="如 2026 年 12 月"') + area('介绍', 'intro', r.intro),
      function (fd) {
        if (!fd.get('merchantId') && !String(fd.get('name') || '').trim()) { toast('请选择商户或填写名称'); return false; }
        LSL.upsert('content.rotation', { id: id || undefined, merchantId: fd.get('merchantId'), name: String(fd.get('name') || '').trim(), period: fd.get('period'), intro: fd.get('intro'), active: id ? r.active : true });
        LSL.log((id ? '编辑' : '新增') + '轮值商户'); toast('已保存');
      });
  }
  function editBanner(id) {
    var list = LSL.db().content.banners;
    var b = id ? list.filter(function (x) { return x.id === id; })[0] : { title: '', image: '', action: 'link', longImage: '', link: 'tasks', active: true };
    var isUrl = /^(https?:|weixin:)/.test(b.link || '');
    var pages = linkOpts.filter(function (o) { return o.v; }).concat([{ v: 'url', t: '外部链接（填写下方地址）' }]);
    var actOpts = Object.keys(LSL.BANNER_ACTIONS).map(function (k) { return { v: k, t: LSL.BANNER_ACTIONS[k] }; });
    modal(id ? '编辑 Banner' : '新增 Banner',
      upload('Banner 图片（建议 1:1，如 1200×1200；首页高度随屏幕在 16:7 ~ 1:1 之间自适应，左右完整显示、上下裁切，文字放在中间横条）', 'image', b.image, true) + field('名称（后台识别 / 无障碍描述）', 'title', b.title, 'text', 'required') +
      select('点击后的动作', 'action', actOpts, b.action) +
      '<div class="bn-opt" data-for="image">' + upload('长图（放大查看，可上传竖版长图）', 'longImage', b.longImage, 'long') + '</div>' +
      '<div class="bn-opt" data-for="link"><div class="row">' + select('跳转到', 'page', pages, isUrl ? 'url' : (b.link || 'tasks')) + field('外部链接地址', 'url', isUrl ? b.link : '', 'text', 'placeholder="https://..."') + '</div></div>',
      function (fd) {
        var act = fd.get('action'), page = fd.get('page'), url = String(fd.get('url') || '').trim();
        if (!fd.get('image')) { toast('请上传 Banner 图片'); return false; }
        if (act === 'image' && !fd.get('longImage')) { toast('请上传长图'); return false; }
        if (act === 'link' && page === 'url' && !/^(https?:|weixin:)/.test(url)) { toast('请填写 https:// 开头的链接'); return false; }
        LSL.upsert('content.banners', { id: id || undefined, title: fd.get('title'), image: fd.get('image'), action: act, longImage: fd.get('longImage') || '', link: act === 'link' ? (page === 'url' ? url : page) : '', active: id ? b.active : true });
        LSL.log((id ? '编辑' : '新增') + ' Banner：' + fd.get('title')); toast('已保存');
      });
    bannerOpts();
  }
  // 按「点击后的动作」显示对应的设置项
  function bannerOpts() {
    var f = document.querySelector('.a-modal form'); if (!f || !f.querySelector('.bn-opt')) return;
    var sel = f.querySelector('select[name=action]');
    function sync() { f.querySelectorAll('.bn-opt').forEach(function (el) { el.style.display = el.getAttribute('data-for') === sel.value ? '' : 'none'; }); }
    sel.addEventListener('change', sync); sync();
  }
  function bannerDesc(b) {
    if (b.action === 'image') return '放大长图';
    if (b.action === 'link') return '跳转：' + (/^(https?:|weixin:)/.test(b.link) ? b.link : (LSL.LINKS[b.link] || b.link || '—'));
    return '无';
  }
  function vBanners() {
    var list = LSL.db().content.banners;
    var h = head('Banner 管理', '商户端首页最上方轮播的第 2 页起') + '<p style="margin:0 0 12px;font-size:13px;color:var(--muted)">第 1 页固定为「动态首屏」（流动三角网 + 粒子汇聚标题「麓商联 / 积分圈」+ 去参与按钮），写在代码里，不在此处管理；下方 Banner 依次排在第 2 页之后。</p>' + '<div class="a-sub">首页 Banner <button class="btn sm" data-banner-edit="">＋ 新增 Banner</button></div>';
    h += '<table class="tbl rv"><tr><th>图片</th><th>名称</th><th>点击后的动作</th><th>状态</th><th>排序</th><th>操作</th></tr>' + list.map(function (b, i) {
      return '<tr><td><img class="thumb wide" src="' + b.image + '" data-view alt="" /></td><td><b>' + esc(b.title) + '</b></td><td><small>' + esc(bannerDesc(b)) + '</small>' + (b.action === 'image' && b.longImage ? '<br><img class="thumb" src="' + b.longImage + '" data-view alt="" />' : '') + '</td>' +
        '<td><span class="status ' + (b.active ? 'active' : 'off') + '">' + (b.active ? '展示中' : '已下线') + '</span></td>' +
        '<td><div class="ops"><button class="btn sm ghost" data-move="content.banners:' + b.id + ':-1"' + (i ? '' : ' disabled') + '>↑</button><button class="btn sm ghost" data-move="content.banners:' + b.id + ':1"' + (i < list.length - 1 ? '' : ' disabled') + '>↓</button></div></td>' +
        '<td><div class="ops"><button class="btn sm green" data-banner-edit="' + b.id + '">编辑</button><button class="btn sm ghost" data-toggle="content.banners:' + b.id + '">' + (b.active ? '下线' : '上线') + '</button><button class="btn sm ghost" data-del="content.banners:' + b.id + '">删除</button></div></td></tr>';
    }).join('') + '</table><p class="mono" style="margin-top:12px;letter-spacing:.08em">第 1 页动态首屏之后，按排序从左到右轮播 · 点击动作：无 / 放大长图 / 链接跳转（站内页面或外部链接）· 上传后自动压缩</p>';
    return h;
  }
  function editStaff(id) {
    var list = LSL.db().staff;
    var s = id ? LSL.find('staff', id) : { name: '', title: '', duties: '', phone: '', wechat: '', color: '#1597a6', photo: '', visible: true };
    modal(id ? '编辑工作人员' : '新增工作人员', '<div class="row">' + field('姓名', 'name', s.name, 'text', 'required') + field('职务', 'title', s.title) + '</div>' + field('负责事项', 'duties', s.duties) +
      '<div class="row">' + field('工作电话', 'phone', s.phone) + field('企业微信 / 微信号', 'wechat', s.wechat) + '</div><div class="row">' + field('头像底色', 'color', s.color, 'color') + upload('照片（选填）', 'photo', s.photo) + '</div>',
      function (fd) {
        var maxOrder = list.reduce(function (m, x) { return Math.max(m, x.order || 0); }, 0);
        LSL.upsert('staff', { id: id || undefined, name: fd.get('name'), title: fd.get('title'), duties: fd.get('duties'), phone: fd.get('phone'), wechat: fd.get('wechat'), color: fd.get('color'), photo: fd.get('photo'), visible: id ? s.visible : true, order: id ? s.order : maxOrder + 1 });
        LSL.log((id ? '编辑' : '新增') + '工作人员：' + fd.get('name')); toast('已保存');
      });
  }
  function editTopic(id) {
    var ct = LSL.db().content, t = id ? ct.topics.filter(function (x) { return x.id === id; })[0] : { name: '', staffId: (LSL.db().staff[0] || {}).id };
    modal(id ? '编辑事项' : '新增事项', field('事项名称', 'name', t.name, 'text', 'required') + select('对接工作人员', 'staffId', LSL.db().staff.map(function (s) { return { v: s.id, t: s.name + ' · ' + s.title }; }), t.staffId),
      function (fd) { LSL.upsert('content.topics', { id: id || undefined, name: fd.get('name'), staffId: fd.get('staffId') }); toast('已保存'); });
  }
  function move(listPath, id, dir) {
    var db = LSL.db(), arr = listPath.split('.').reduce(function (o, k) { return o[k]; }, db);
    var i = arr.findIndex(function (x) { return x.id === id; }), j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return;
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t; LSL.save();
  }

  /* ---------- 事件 ---------- */
  function onClick(e) {
    var t = e.target.closest('button, img[data-view]'); if (!t) return;
    var d = t.dataset, r, p;
    if (d.tab) { p = d.tab.split(':'); tabs[p[0]] = p[1]; return render({ quiet: true }); }
    if (d.view !== undefined && t.tagName === 'IMG') return modal('查看图片', '<img src="' + t.src + '" style="width:100%" alt="" />', null);
    // 结果提示：失败显示服务端原因，成功显示 msg（可为函数）
    function act(res, msg) { when(res, function (x) { toast(x.ok === false ? x.msg : typeof msg === 'function' ? msg(x) : msg); render({ quiet: true }); }, t); }
    if (d.appPass) return act(LSL.reviewApplication(d.appPass, true), function (x) { return '已通过，新增商户 ' + (x && x.name); });
    else if (d.appReject) return act(LSL.reviewApplication(d.appReject, false), '已拒绝');
    else if (d.mbPass) return act(LSL.reviewMember(d.mbPass, true), '已通过绑定');
    else if (d.mbReject) return act(LSL.reviewMember(d.mbReject, false), '已拒绝');
    else if (d.pass) return act(LSL.approveClaim(d.pass, document.getElementById('pts_' + d.pass).value), function (x) { return '已发放 ' + x.points + ' 分'; });
    else if (d.reject) { var why = prompt('退回原因（商户可见）', '材料不完整，请补充凭证'); if (why === null) return; return act(LSL.rejectClaim(d.reject, why), '已退回'); }
    else if (d.revoke) { if (!confirm('确认撤回该笔积分？（如捐赠退款）')) return; return act(LSL.revokeClaim(d.revoke), '已撤回'); }
    else if (d.addMerchant !== undefined) return editMerchant('');
    else if (d.merchantEdit) return editMerchant(d.merchantEdit);
    else if (d.districtEdit !== undefined) return editDistrict(d.districtEdit);
    else if (d.charityEdit !== undefined) return editCharity(d.charityEdit);
    else if (d.friendEdit !== undefined) return editFriend(d.friendEdit);
    else if (d.rotationEdit !== undefined) return editRotation(d.rotationEdit);
    else if (d.award) return openAward(d.award);
    else if (d.members) return openMembers(d.members);
    else if (d.rebind) { if (!confirm('重置后旧绑定码失效，已绑定的成员不受影响。继续？')) return; return act(LSL.resetBindCode(d.rebind), function (x) { return '新绑定码：' + (typeof x === 'string' ? x : x.bindCode); }); }
    else if (d.taskEdit !== undefined) return editTask(d.taskEdit);
    else if (d.rewardEdit !== undefined) return editReward(d.rewardEdit);
    else if (d.courseEdit !== undefined) return editCourse(d.courseEdit);
    else if (d.bannerEdit !== undefined) return editBanner(d.bannerEdit);
    else if (d.staffEdit !== undefined) return editStaff(d.staffEdit);
    else if (d.topicEdit !== undefined) return editTopic(d.topicEdit);
    else if (d.toggle) { p = d.toggle.split(':'); var arr = p[0].split('.').reduce(function (o, k) { return o[k]; }, LSL.db()); var it = arr.filter(function (x) { return x.id === p[1]; })[0]; var was = it.active; return act(LSL.upsert(p[0], { id: it.id, active: !was }), '已' + t.textContent.trim()); }
    else if (d.del) { if (!confirm('确认删除？')) return; p = d.del.split(':'); return act(LSL.remove(p[0], p[1]), function () { LSL.log('删除 ' + p[0]); return '已删除'; }); }
    else if (d.move) { p = d.move.split(':'); move(p[0], p[1], Number(p[2])); }
    else if (d.smove) {
      p = d.smove.split(':'); var list = LSL.db().staff.slice().sort(function (a, b) { return a.order - b.order; });
      var i = list.findIndex(function (x) { return x.id === p[0]; }), j = i + Number(p[1]);
      if (list[j]) { var o = list[i].order; list[i].order = list[j].order; list[j].order = o; LSL.save(); }
    }
    else if (d.dmove || d.cmove) {
      p = (d.dmove || d.cmove).split(':'); var olist = LSL.db()[d.dmove ? 'districts' : 'charity'].slice().sort(function (a, b) { return a.order - b.order; });
      var oi = olist.findIndex(function (x) { return x.id === p[0]; }), oj = oi + Number(p[1]);
      if (olist[oj]) {
        var oo = olist[oi].order, oa = olist[oi], ob = olist[oj];
        if (API) { // 商圈 / 公益排序存在服务端：两条都写新序号（序号相同时按位置重新编号）
          var na = oo === ob.order ? oj + 1 : ob.order, nb = oo === ob.order ? oi + 1 : oo, ol = d.dmove ? 'districts' : 'charity';
          return when(Promise.all([LSL.upsert(ol, { id: oa.id, order: na }), LSL.upsert(ol, { id: ob.id, order: nb })]), function (xs) { var bad = xs.filter(function (x) { return !x.ok; })[0]; if (bad) toast(bad.msg); }, t);
        }
        olist[oi].order = olist[oj].order; olist[oj].order = oo; LSL.save();
      }
    }
    else if (d.svis) { var s = LSL.find('staff', d.svis); LSL.upsert('staff', { id: s.id, visible: !s.visible }); }
    else if (d.order) { p = d.order.split(':'); return act(LSL.setOrderStatus(p[0], p[1]), '已更新为' + p[1]); }
    else if (d.orderCancel) { var cr = prompt('取消原因（商户可见），取消后退回积分与库存', ''); if (cr === null) return; return act(LSL.cancelOrder(d.orderCancel, cr), '已取消，积分已退回'); }
    else if (d.export !== undefined) return exportLeads();
    else if (d.exportType) {
      var ef = document.getElementById('exportForm'), efd = new FormData(ef);
      return when(LSL.exportCsv(d.exportType, efd.get('from'), efd.get('to')), function (r) { toast(r.ok ? '已导出' : r.msg); }, t);
    }
    else if (d.leadNote) {
      var ld = LSL.find('leads', d.leadNote); var note = prompt('跟进备注', ld.note || ''); if (note === null) return;
      if (API) return act(LSL.setLeadNote(ld.id, note), '备注已保存');
      ld.note = note; LSL.save();
    }
    else if (d.adminAdd !== undefined) return editAdmin('');
    else if (d.adminEdit) return editAdmin(d.adminEdit);
    else if (d.adminReset) { var ad = LSL.find('admins', d.adminReset); if (!confirm('重置 ' + ad.username + ' 的密码？旧密码将立即失效。')) return; return when(LSL.resetAdminPassword(d.adminReset), function (r) { if (!r.ok) return toast(r.msg); render(); showPassword('密码已重置', ad.username, r.password); }, t); }
    else if (d.adminStatus) { var as = LSL.find('admins', d.adminStatus); return act(LSL.setAdminStatus(as.id, as.status === 'active' ? 'disabled' : 'active'), '已' + (as.status === 'active' ? '停用' : '启用')); }
    else if (d.adminDel) { var dl = LSL.find('admins', d.adminDel); if (!confirm('确认删除后台用户 ' + dl.username + '？删除后无法恢复。')) return; return act(LSL.deleteAdmin(dl.id), '已删除'); }
    else return;
    render({ quiet: true });
  }
  function onSubmit(e) {
    var f = e.target, fd = new FormData(f);
    e.preventDefault();
    var ct = LSL.db().content;
    var lines = function (k) { return String(fd.get(k) || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean); };
    if (f.id === 'statsForm') {
      ct.stats.forEach(function (s, i) { s.label = fd.get('label' + i); s.mode = fd.get('mode' + i); s.metric = fd.get('metric' + i); s.value = fd.get('value' + i); s.unit = fd.get('unit' + i); s.note = String(fd.get('note' + i) || '').trim(); s.link = fd.get('link' + i); });
      LSL.save(); LSL.log('更新首页统计数据'); toast('统计数据已保存，商户端实时更新');
    } else if (f.id === 'rulesForm') {
      ct.rules.confirmed = !!fd.get('confirmed');
      LSL.SECTIONS.forEach(function (s) { var r = ct.rules[s.key]; r.brief = fd.get(s.key + '_brief'); r.what = fd.get(s.key + '_what'); r.rules = lines(s.key + '_rules'); r.cap = fd.get(s.key + '_cap'); r.verify = fd.get(s.key + '_verify'); });
      LSL.save(); LSL.log('更新积分规则'); toast('积分规则已保存');
    } else if (f.id === 'joinForm') {
      var j = ct.join; j.title = fd.get('title'); j.intro = fd.get('intro'); j.nonMember = lines('nonMember'); j.member = lines('member'); j.detailImage = fd.get('detailImage') || '';
      LSL.save(); LSL.log('更新入会介绍'); toast('已保存');
    } else if (f.id === 'followForm') {
      var fo = ct.follow; fo.title = fd.get('title');
      fo.items.forEach(function (q, i) { q.name = fd.get('name' + i); q.handle = fd.get('handle' + i); q.image = fd.get('image' + i); });
      LSL.save(); LSL.log('更新关注二维码'); toast('已保存');
    } else if (f.id === 'academyForm') {
      var ac = LSL.db().academy; ac.link = String(fd.get('link') || '').trim(); ac.qr = fd.get('qr') || ''; ac.poster = fd.get('poster') || ''; LSL.save(); LSL.log('更新商学院报名入口'); toast('已保存');
    } else if (f.id === 'aboutForm') {
      var ab = ct.about; ab.intro = fd.get('intro'); ab.mission = fd.get('mission'); LSL.save(); LSL.log('更新关于商联'); toast('已保存');
    } else return;
    render({ quiet: true });
  }
  function onChange(e) {
    var s = e.target;
    if (s.dataset && s.dataset.leadStatus) {
      when(LSL.setLeadStatus(s.dataset.leadStatus, s.value), function (r) {
        toast(r.ok === false ? r.msg : r.marked && r.marked.length ? '已通过，已标记会员门店：' + r.marked.join('、') : '已更新为' + LSL.LEAD_STATUS[s.value]);
        render({ quiet: true });
      });
    }
  }

  window.addEventListener('lsl-error', function (e) { toast(e.detail); });
  LSL.onChange(function (src) { if (src === 'remote' && $main && !document.querySelector('.a-modal') && LSL.admin()) render({ quiet: true }); });
  window.addEventListener('hashchange', function () { cur = location.hash.slice(1); if ($main) render(); });

  if (LSL.ready) LSL.ready.then(boot); else boot();
})();
