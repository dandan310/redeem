/* 麓商联 · 商户端（手机端 H5，后期接入麓湖+ 小程序） */
(function () {
  'use strict';

  var $page = document.getElementById('page');
  var $screen = document.getElementById('screen');
  var $title = document.getElementById('navTitle');
  var $back = document.getElementById('navBack');
  var $tabbar = document.getElementById('tabbar');

  /* ---------- 视觉：只保留「晶格」一套（参照 delaunay.jp） ---------- */
  var theme = 'delaunay';
  var TH = {
    fx: '#7b4bc4,#d1499b,#3fb39a,#c7b23a,#111111', fxCard: '#7b4bc4,#d1499b,#3fb39a,#c7b23a',
    fxSec: { donation: '#d1499b,#c2417f,#111111', synergy: '#7b4bc4,#9b5de5,#111111', community: '#3fb39a,#2f9e8a,#111111' }, burst: ['#7b4bc4', '#d1499b', '#3fb39a', '#c7b23a', '#33352f']
  };

  var state = { tab: 'home', stack: [], ys: [], from: null, scope: 'local', topic: '', bindPick: '', bindMode: 'code', leadDone: false, charityId: '', contribSec: '', tcat: '' };
  var lastSeen = { id: '', points: 0 };
  var carouselTimer = null;

  /* ---------- 工具 ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtDate(ts) { var d = new Date(ts); return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fmtNum(n) { return Number(n || 0).toLocaleString('en-US'); }
  function maskPhone(p) { return String(p || '').replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2'); }
  function no(i) { return pad(i + 1); }
  var WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  // 业务方法在演示版同步返回 { ok, msg }，正式版（api.js）返回 Promise；统一用 when 处理，提交期间按钮置灰防重复
  function when(r, fn, btn) {
    if (!r || typeof r.then !== 'function') return fn(r || { ok: true });
    if (btn) btn.disabled = true;
    r.then(function (x) { if (btn) btn.disabled = false; fn(x || { ok: true }); });
  }
  function toast(msg) { var t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; $screen.appendChild(t); setTimeout(function () { t.remove(); }, 1900); }
  // 身份：个人账号（非麓之山湖商户）；按身份过滤活动 / 权益（游客全部可见）
  function isP(c) { return !!(c && c.merchant && LSL.isPerson(c.merchant)); }
  function canSee(item, c) { return LSL.audienceOk(item, c && c.merchant); }
  function audChip(item) { var a = item.audience || 'all'; return a === 'all' ? '' : '<span class="chip aud ' + a + '">' + esc(LSL.AUDIENCES[a]) + '</span>'; }
  function chip(sec) { var s = LSL.section(sec); return s ? '<span class="chip ' + s.key + '">' + esc(s.name) + '</span>' : ''; }
  function secHead(n, total, label, right) {
    return '<div class="sec-head rv"><span class="mono"><b><i class="sn">' + pad(n) + '</i><i class="st"> / ' + pad(total) + '</i></b> · ' + esc(label) + '</span>' + (right ? '<span class="mono more">' + right + '</span>' : '') + '</div>';
  }
  function T() { return TH; }
  function fxa(key, kind) {
    var c = kind === 'card' ? T().fxCard : (kind && T().fxSec[kind]) || T().fx;
    return ' data-fx data-fx-key="' + esc(theme + ':' + key) + '" data-fx-step="2" data-fx-duration="2000" data-fx-colors="' + c + '"';
  }
  function fxNum(cls, val, key, kind) { return '<span class="' + cls + '"' + fxa(key, kind) + '><span class="fx-line">' + val + '</span></span>'; }
  function ava(name, color, photo) {
    return '<span class="ava" style="--c:' + esc(color || 'var(--accent)') + '">' + (photo ? '<img src="' + photo + '" alt="" />' : esc(String(name || '麓').slice(-1))) + '</span>';
  }
  function shortfall(m, r) {
    if (!r.active) return '<span class="muted">已下架</span>';
    if (r.stock <= 0) return '<span class="muted">已兑完</span>';
    if (!m) return '<span class="muted">登录后查看是否可兑换</span>';
    if (!LSL.audienceOk(r, m)) return '<span class="muted">' + esc(LSL.AUDIENCES[r.audience]) + '兑换</span>';
    return m.points >= r.cost ? '<span class="ok-text">积分足够，可立即兑换</span>' : '<span class="lack-text">还差 ' + (r.cost - m.points) + ' 分</span>';
  }
  function staffOf(id) { return LSL.find('staff', id); }
  function memberBadge(m) { return m && m.memberType ? '<span class="chip member">' + esc(m.memberType) + '</span>' : ''; }
  // 商圈切换按钮：可切换时显示 ⇄
  function districtChip() {
    var d = LSL.currentDistrict(); if (!d) return '';
    var many = LSL.myDistricts().length > 1;
    return '<button class="chip district" data-district' + (many ? '' : ' disabled') + '>' + esc(d.name) + (many ? ' ⇄' : '') + '</button>';
  }

  /* ---------- 路由 ---------- */
  var TITLES = { home: '麓商联积分', tasks: '本月可参与', mall: '积分兑换', me: '我的',
    about: '关于商联', data: '我的数据', ledger: '积分明细', claims: '我的申报', orders: '我的兑换',
    members: '门店成员', bind: '绑定门店', contrib: '年度贡献值', memberDetail: '会员权益', join: '加入联合会', charity: '公益参与', charityItem: '公益项目', rules: '积分规则', friends: '我的商友' };
  function view() { return state.stack.length ? state.stack[state.stack.length - 1] : state.tab; }
  // 导航：state.ys 记录二级页面栈下面每一层的滚动位置；state.from 记录从页面内跳到另一个 tab 前的位置，用于返回
  function go(tab) { state.tab = tab; state.stack = []; state.ys = []; state.from = null; render(); $page.scrollTop = 0; }
  function goFrom(tab) {
    if (tab === state.tab && !state.stack.length) return;
    var from = { tab: state.tab, stack: state.stack.slice(), ys: state.ys.slice(), y: $page.scrollTop };
    state.tab = tab; state.stack = []; state.ys = []; state.from = from; render(); $page.scrollTop = 0;
  }
  function push(v) { state.ys.push($page.scrollTop); state.stack.push(v); render(); $page.scrollTop = 0; }
  function back() {
    var y = 0;
    if (state.stack.length) { state.stack.pop(); y = state.ys.pop() || 0; }
    else if (state.from) { var f = state.from; state.from = null; state.tab = f.tab; state.stack = f.stack; state.ys = f.ys; y = f.y; }
    render({ quiet: true });
    $page.scrollTop = y;
  }

  function render(opts) {
    opts = opts || {};
    var c = LSL.current();
    var v = view();
    $title.textContent = TITLES[v] || '麓商联积分';
    var sub = state.stack.length > 0;
    $tabbar.style.display = sub ? 'none' : '';
    $back.style.display = sub || state.from ? 'block' : 'none';
    Array.prototype.forEach.call($tabbar.children, function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === state.tab); });
    if (carouselTimer) { clearTimeout(carouselTimer); carouselTimer = null; }
    $page.innerHTML = VIEWS[v](c);
    LSLFX.run($page, { instant: !!opts.quiet });
    setupCarousel();
    if (v === 'home') fitBanner();
    setupMesh();
    if (c && c.merchant && v === 'home') lastSeen = { id: c.merchant.id, points: c.merchant.points };
  }

  // 需要登录 / 绑定门店的操作
  function need(fn) {
    var c = LSL.current();
    if (!c) return openLogin(function () { need(fn); });
    if (!c.merchant) { toast('请先绑定门店，或开通个人账号'); return push('bind'); }
    fn(c);
  }

  /* ---------- Hero（每种风格一个版本） ---------- */
  function titleFx(l1, l2, extra) {
    return '<h1 class="hero-title"' + fxa('hero-title') + '><span class="fx-line">' + esc(l1) + '</span><span class="fx-line">' + esc(l2) + (extra || '') + '</span></h1>';
  }
  // 首屏：Banner 轮播（后台「Banner 管理」维护）+ 积分卡
  function hero(c) {
    var h = '<section class="hero hero-banner">';
    h += bannerCarousel();
    h += c && c.merchant ? pointsCard(c) : guestCard(c);
    return h + '</section>';
  }
  // 第一页固定为动态首屏（流动三角网 + 粒子汇聚标题 + 旋转环形按钮），写死在代码里；后台 Banner 从第二页起
  function heroSlide() {
    var h = '<div class="slide hero-slide" tabindex="-1">';
    h += '<div class="dl-art"><canvas class="mesh"></canvas><i class="halftone"></i></div>';
    h += titleFx('麓商联', '积分圈');
    h += '<p class="dl-en">GROW WITH CONNECT</p>';
    h += '<p class="dl-copy">像德劳内三角网一样，每多一个点的连接，就多生出一个新的面。商户、社区与公益，在这里彼此连接。</p>';
    h += '<button class="dl-ring" data-go="tasks" aria-label="去参与"><svg viewBox="0 0 100 100"><defs><path id="ringPath" d="M50 50m-41 0a41 41 0 1 1 82 0a41 41 0 1 1-82 0"/></defs><text><textPath href="#ringPath">Let\'s connect and grow together · 一起连接 · 一起生长 · </textPath></text></svg><span>去参与 ↗</span></button>';
    return h + '</div>';
  }
  function bannerCarousel() {
    var bs = LSL.db().content.banners.filter(function (b) { return b.active && b.image; });
    return '<div class="carousel banner" id="carousel"><div class="slides">' + heroSlide() + bs.map(function (b) {
      return '<button class="slide" data-banner="' + b.id + '"' + (b.action === 'none' ? ' tabindex="-1"' : '') + '><img src="' + b.image + '" alt="' + esc(b.title || '') + '" /></button>';
    }).join('') + '</div>' + (bs.length ? '<div class="cdots"><i class="on"></i>' + bs.map(function () { return '<i></i>'; }).join('') + '</div>' : '') + '</div>';
  }
  // Banner 点击：无 / 放大长图 / 链接跳转（站内页面或外部链接）
  function openBanner(id) {
    var b = LSL.db().content.banners.filter(function (x) { return x.id === id; })[0];
    if (!b || b.action === 'none') return;
    if (b.action === 'image') return b.longImage ? openLong(b.longImage, b.title) : null;
    if (/^(https?:|weixin:)/.test(b.link || '')) { window.location.href = b.link; return; }
    link(b.link);
  }
  // 海报浮层：图片浮在页面上方，背后页面模糊但可见；点空白处或 × 关闭（img 直出，微信内可长按识别）
  function openPoster(src, title) {
    var mask = document.createElement('div');
    mask.className = 'mask poster-mask';
    mask.innerHTML = '<div class="poster-view"><img src="' + esc(src) + '" alt="' + esc(title || '') + '" /><button class="poster-x" data-close aria-label="关闭">×</button></div>';
    mask.addEventListener('click', function (e) { if (e.target === mask || e.target.classList.contains('poster-view') || e.target.hasAttribute('data-close')) mask.remove(); });
    $screen.appendChild(mask);
  }
  // 全屏查看长图（img 直出，微信内可长按识别 / 保存）
  function openLong(src, title) {
    var mask = document.createElement('div');
    mask.className = 'mask long-mask';
    mask.innerHTML = '<div class="long-view"><div class="long-head"><b>' + esc(title || '') + '</b><button class="x" data-close aria-label="关闭">×</button></div><div class="long-body"><img src="' + esc(src) + '" alt="' + esc(title || '') + '" /></div></div>';
    mask.addEventListener('click', function (e) { if (e.target === mask || e.target.hasAttribute('data-close')) mask.remove(); });
    $screen.appendChild(mask);
  }

  // 首屏：会员与非会员的区别 + 入会入口
  function memberCompare(c) {
    var j = LSL.db().content.join, m = c && c.merchant;
    var h = '<div class="member-cmp rv"><div class="col"><div class="mono">非会员</div><ul>' + j.nonMember.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>';
    h += '<div class="col on"><div class="mono">联合会会员 · 麓商友 / 麓商同行</div><ul>' + j.member.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul><button class="member-more" data-push="memberDetail">会员详细 →</button></div></div>';
    h += m && m.memberType ? '<p class="member-note rv">本店已是 ' + memberBadge(m) + '</p>' : '<button class="btn block rv member-go" data-push="join">成为联合会成员</button>';
    return h;
  }

  function pointsCard(c) {
    var m = c.merchant, annual = LSL.annual(m), lv = LSL.level(annual), month = LSL.monthEarned(m.id);
    var pct = lv.next ? Math.round((annual - lv.cur.min) / (lv.next.min - lv.cur.min) * 100) : 100;
    var delta = lastSeen.id === m.id ? m.points - lastSeen.points : 0;
    var h = '<div class="store-line"><div><div class="name">' + esc(m.name) + ' ' + (isP(c) ? '<span class="chip aud person">个人</span>' : memberBadge(m)) + '</div><div class="meta">' + esc(m.category) + ' · ' + esc(m.code) + (isP(c) ? ' · 积分记在个人账号' : c.member.role === 'owner' ? ' · 店长' : ' · 店员') + '</div></div><span class="lv-chips">' + districtChip() + '<span class="chip plain">Lv.' + (lv.idx + 1) + ' ' + esc(lv.cur.name) + '</span></span></div>';
    h += '<div class="points-card rv">';
    if (delta) h += '<span class="fly ' + (delta > 0 ? 'up' : 'down') + '">' + (delta > 0 ? '+' : '') + delta + '</span>';
    h += '<div class="mono">AVAILABLE POINTS · 可用积分</div>';
    h += '<div class="big num">' + fxNum('fxw', fmtNum(m.points), 'pts-' + m.id + '-' + m.points, 'card') + '<small>分</small></div>';
    h += '<div class="stats"><div><div class="num">' + fxNum('fxw', fmtNum(month), 'month-' + m.id + '-' + month, 'card') + '<em>+</em></div><div class="lbl">本月累计获得</div><div class="mono">THIS MONTH</div></div>';
    h += '<div><div class="lv-name">' + esc(lv.cur.name) + '</div><div class="lbl">当前年度等级</div><div class="mono">' + esc(lv.cur.en) + '</div></div></div>';
    h += '<div class="lvbar"><div class="bar rv"><i class="lv" style="--w:' + pct + '%"></i></div><div class="mono"><button class="contrib-go" data-link="contrib">年度贡献值 <b>' + annual + '</b> 分 · 查看明细 ›</button><span>' + (lv.next ? '距「' + lv.next.name + '」' + (lv.next.min - annual) + ' 分' : '已达最高等级') + '</span></div></div>';
    return h + '</div>';
  }
  function guestCard(c) {
    if (c && !c.merchant) {
      var pend = LSL.membershipsOf(c.user.id).filter(function (x) { return x.status === 'pending'; })[0];
      return '<div class="guest-card rv"><div class="mono">WELCOME · ' + esc(maskPhone(c.user.phone)) + '</div><h3>' + (pend ? '门店绑定审核中' : '还差一步：选择你的身份') + '</h3><p>' +
        (pend ? '运营人员确认后即可查看积分。也可以向店长要绑定码，立即绑定。' : '麓之山湖商户绑定门店，积分记在门店名下；不是商户也可以开通个人账号，参加面向个人的活动。') + '</p><button class="btn block" data-push="bind">' + (pend ? '用绑定码立即绑定' : '我是麓之山湖商户 · 绑定门店') + '</button>' +
        (pend ? '' : '<button class="btn ghost block" style="margin-top:10px" data-personal>非麓之山湖商户 · 开通个人账号</button>') + '</div>';
    }
    return '<div class="guest-card rv"><div class="mono">GUEST · 游客模式</div><h3>登录后查看你的积分</h3><p>商户和个人用户都可以登录查看积分。手机号验证码登录，30 天内免登录。</p><button class="btn block" data-login>手机号登录 / 注册</button></div>';
  }

  /* ---------- 首页 ---------- */
  var ICONS = {
    about: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
    academy: '<svg viewBox="0 0 24 24"><path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 3 9 3 12 0v-5"/></svg>',
    data: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    tasks: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4M16 3v4M4 10h16M9 15l2 2 4-4"/></svg>',
    charity: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>'
  };
  // 当前商圈的活动在前，全域活动在后
  function districtTasks(cat) {
    var c = LSL.current(), d = LSL.currentDistrict(), all = LSL.db().tasks.filter(function (t) { return t.active && canSee(t, c) && (!cat || t.cat === cat); });
    var local = d ? all.filter(function (t) { return (t.districts || []).indexOf(d.id) >= 0; }) : [];
    var glob = all.filter(function (t) { return LSL.isGlobalTask(t); });
    return { d: d, local: local, glob: glob };
  }
  function viewHome(c) {
    var db = LSL.db(), m = c && c.merchant;
    var rewards = db.rewards.filter(function (r) { return r.active && canSee(r, c); }).sort(function (a, b) { return a.cost - b.cost; });
    var dt = districtTasks(), list = dt.local;
    var N = rewards.length ? 3 : 2, n = 0;
    var h = hero(c);

    // 快捷入口（提前）
    h += '<div class="entries">' + [['charity', '公益参与'], ['academy', '商学院'], ['data', '我的数据'], ['tasks', '本月活动'], ['about', '关于商联']].map(function (e) {
      return '<button class="entry rv" data-link="' + e[0] + '"><span class="ic">' + ICONS[e[0]] + '</span>' + e[1] + '</button>';
    }).join('') + '</div>';

    // 首页只展示当前商圈的活动，全域活动只提示数量
    h += '<section class="block">' + secHead(++n, N, '本月可参与', '<a data-go="tasks" data-scope="local">本商圈 ' + list.length + ' 项 →</a>');
    h += '<div class="scope-line rv">当前商圈 ' + districtChip() + (dt.glob.length ? '<a class="glob-more" data-go="tasks" data-scope="global">另有全域活动 ' + dt.glob.length + ' 项 →</a>' : '') + '</div>';
    h += list.length ? '<div class="task-list tilt">' + list.slice(0, 3).map(function (t, i) { return taskCard(t, i, c); }).join('') + '</div>' : '<div class="empty">本商圈本月暂无活动' + (dt.glob.length ? '，看看全域活动' : '') + '</div>';
    h += '</section>';

    if (rewards.length) {
      h += '<section class="block">' + secHead(++n, N, '本月兑换权益', '<a data-go="mall">积分商城 →</a>');
      h += '<div class="reward-list">' + rewards.slice(0, 4).map(function (r, i) {
        return '<div class="card rv reward ' + (i % 2 ? 't2' : 't1') + '" data-redeem="' + r.id + '"><div class="body"><h4>' + esc(r.name) + '</h4><div class="sub">剩余 ' + r.stock + ' 份 · ' + esc(r.valid || r.category) + '</div><div class="state">' + shortfall(m, r) + '</div></div>' +
          '<div class="cost"><div class="num">' + r.cost + '</div><div class="mono">POINTS</div></div></div>';
      }).join('') + '</div></section>';
    }

    // 统计数据（后移）
    h += '<section class="block">' + secHead(++n, N, '数据一览', 'DATA');
    h += '<div class="stats3">' + db.content.stats.map(function (st) {
      var v = LSL.statValue(st);
      return '<button class="stat rv" data-link="' + esc(st.link) + '">' + fxNum('num', esc(v), 'stat-' + st.id + '-' + v) + '<span class="unit">' + esc(st.unit) + '</span><span class="lbl">' + esc(st.label) + (st.link ? '<i>›</i>' : '') + '</span><span class="src">' + esc(LSL.statNote(st)) + '</span></button>';
    }).join('') + '</div><p class="mono stat-asof">数据截至 ' + esc(fmtDate(Date.now())) + '</p></section>';

    h += followBlock();
    h += footer();
    return h;
  }

  function band() {
    var items = ['公益捐赠', '商圈共生', '社区参与', '商学院', '湖畔市集', '志愿服务', '社区议事', '调研共创'];
    var one = items.map(function (x) { return '<span>' + x + '</span><i>✳</i>'; }).join('');
    return '<div class="band"><div class="band-track">' + one + one + '</div></div>';
  }
  // 首页最后：期待你的加入 + 小红书 / 公众号 / 小助理二维码（后台上传）
  function followBlock() {
    var f = LSL.db().content.follow;
    return '<section class="follow rv"><h3 class="follow-title"' + fxa('follow') + '><span class="fx-line">' + esc(f.title) + '</span></h3><div class="qr-row">' + f.items.map(function (q) {
      return '<div class="qr"><div class="qr-img">' + (q.image ? '<img src="' + q.image + '" alt="' + esc(q.name) + '二维码" />' : '<span>二维码<br>待上传</span>') + '</div><b>' + esc(q.name) + '</b>' + (q.handle ? '<small>' + esc(q.handle) + '</small>' : '') + '</div>';
    }).join('') + '</div><p class="follow-tip">长按识别二维码</p></section>';
  }
  function footer() {
    return '<div class="footer-note"><span class="mono">麓商联 · 麓湖商户积分系统</span><span class="mono">© ' + new Date().getFullYear() + ' LUSHANG · 手机端 H5 演示版</span></div>';
  }
  function visibleStaff() { return LSL.db().staff.filter(function (s) { return s.visible; }).sort(function (a, b) { return a.order - b.order; }); }

  function taskCard(t, i, c) {
    var pend = c && c.merchant ? LSL.db().claims.filter(function (x) { return x.taskId === t.id && x.merchantId === c.merchant.id && x.status === 'pending'; }).length : 0;
    var where = LSL.isGlobalTask(t) ? '<span class="chip plain">全域</span>' : t.districts.map(function (id) { return '<span class="chip plain">' + esc(LSL.districtName(id)) + '</span>'; }).join('');
    var steps = [['报名', t.signup], ['参与', t.join], ['完成', t.finish]].filter(function (x) { return x[1]; });
    return '<div class="card task rv"><span class="idx">' + no(i) + '</span><div class="top">' + (t.cat ? '<span class="chip cat">' + esc(t.cat) + '</span>' : '') + audChip(t) + chip(t.section) + where + '</div>' +
      '<h4>' + esc(t.title) + '</h4><p class="desc">' + esc(t.desc) + '</p>' +
      (steps.length ? '<dl class="steps3">' + steps.map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + esc(x[1]) + '</dd>'; }).join('') + '</dl>' : '') +
      '<div class="foot"><div class="pts"><div class="num">' + esc(t.pointsText || (t.points + ' 分')) + '</div><div class="verify">完成并核验后发放 · ' + esc(t.verify) + '</div></div>' +
      '<button class="btn sm' + (pend ? ' ghost' : '') + '" data-claim="' + t.id + '">' + (pend ? '审核中 · 再报' : '完成后申报') + '</button></div></div>';
  }

  /* ---------- 加入联合会（首页圆圈入口） ---------- */
  function viewJoin(c) {
    var j = LSL.db().content.join, m = c && c.merchant;
    var h = '<div class="mono" style="margin-bottom:6px">JOIN US · 联合会</div><h2 class="sec-title"><span class="marker">' + esc(j.title) + '</span></h2>';
    h += '<div class="card rv join-intro"><p>' + esc(j.intro).replace(/\n/g, '<br>') + '</p></div>';
    h += memberCompare(c).replace(/<button class="btn block rv member-go"[^>]*>[^<]*<\/button>/, '');
    h += '<section class="block">' + secHead(1, 1, '申请加入', 'CONTACT') + leadBox(c) + '</section>';
    return h + footer();
  }
  // 会员详细：会员权益长图（img 直出，可长按保存）
  function viewMemberDetail() {
    var j = LSL.db().content.join;
    var h = j.detailImage ? '<div class="member-detail rv"><img src="' + esc(j.detailImage) + '" alt="麓商联会员权益" /></div>' : '<div class="empty">会员权益详情待发布</div>';
    return h + '<button class="btn block" style="margin-top:14px" data-push="join">申请加入联合会</button>';
  }
  function leadBox(c) {
    if (state.leadDone) return '<div class="lead-box rv"><div class="lead-done"><div class="num">THANKS!</div><h3>申请已提交</h3><p class="mono" style="margin-top:8px">工作人员审核后会联系你</p><button class="btn" style="margin-top:16px" data-lead-again>再提交一条</button></div></div>';
    var u = c && c.user, m = c && c.merchant;
    return '<div class="lead-box rv"><div class="mono">JOIN · 入会申请</div><h3>成为麓客商业与<br>机构联合会成员</h3><p>提交后由运营人员人工审核。</p>' +
      '<form id="leadForm"><div class="row"><label class="field"><span>姓名 *</span><input name="name" required maxlength="20" value="' + esc(u && u.name || '') + '" /></label><label class="field"><span>手机号 *</span><input name="phone" required inputmode="tel" maxlength="11" value="' + esc(u && u.phone || '') + '" /></label></div>' +
      '<label class="field"><span>公司 & 品牌名 *</span><input name="company" required maxlength="40" value="' + esc(m && m.name || '') + '" /></label>' +
      '<div class="field"><span>类型 *</span><div class="radio-row">' + LSL.MEMBER_TYPES.map(function (t, i) { return '<label><input type="radio" name="type" value="' + t + '"' + (i ? '' : ' checked') + ' /> ' + t + '</label>'; }).join('') + '</div></div>' +
      '<label class="check"><input type="checkbox" name="agree" required /> 同意麓商联使用以上信息联系我，信息仅用于入会审核</label>' +
      '<button class="btn block" type="submit">提交入会申请</button></form></div>';
  }

  /* ---------- 参与：按商圈 ---------- */
  function viewTasks(c) {
    var dt = districtTasks(state.tcat), d = dt.d;
    var list = state.scope === 'global' ? dt.glob : dt.local;
    var h = '<div class="mono" style="margin-bottom:6px">PARTICIPATE · ' + esc(LSL.monthLabel(Date.now())) + '</div><h2 class="sec-title"><span class="marker">本月可参与</span></h2>';
    h += '<div class="seg"><button data-scope="local" class="' + (state.scope !== 'global' ? 'on' : '') + '">当前商圈' + (d ? ' · ' + esc(d.name) : '') + '</button><button data-scope="global" class="' + (state.scope === 'global' ? 'on' : '') + '">全域活动</button></div>';
    if (state.scope !== 'global') h += '<div class="scope-line rv">当前商圈 ' + districtChip() + '<span class="muted">' + (LSL.myDistricts().length > 1 ? '点击切换商圈' : '') + '</span></div>';
    h += '<div class="topics cat-filter">' + [''].concat(LSL.TASK_CATS).map(function (k) { return '<button data-tcat="' + esc(k) + '" class="' + (state.tcat === k ? 'on' : '') + '">' + esc(k || '全部') + '</button>'; }).join('') + '</div>';
    if (c && c.merchant) h += '<p class="mono aud-tip">' + (isP(c) ? '个人账号：显示面向非商户与两类均可参加的活动' : '商户：显示面向商户与两类均可参加的活动') + '</p>';
    h += list.length ? '<div class="task-list tilt">' + list.map(function (t, i) { return taskCard(t, i, c); }).join('') + '</div>' : '<div class="empty">' + (state.scope === 'global' ? '本月暂无全域活动' : '本商圈本月暂无活动，看看全域活动') + '</div>';
    h += '<p class="mono" style="letter-spacing:.08em;margin-top:18px;text-align:center">报名不计分 · 完成并核验后发放积分（以确认规则为准）</p>';
    return h;
  }

  /* ---------- 公益参与（参考腾讯公益） ---------- */
  function charityCard(p, full) {
    var pct = p.target ? Math.min(100, Math.round(p.raised / p.target * 100)) : 0;
    return '<div class="card charity rv"' + (full ? '' : ' data-charity="' + p.id + '"') + '>' + (p.image ? '<img src="' + p.image + '" alt="" />' : '') + '<div class="in"><div class="mono">' + esc(p.org) + '</div><h4>' + esc(p.title) + '</h4><p>' + esc(p.summary) + '</p>' +
      '<div class="bar"><i class="lv" style="--w:' + pct + '%"></i></div><div class="cmeta"><span>已筹 <b>' + fmtNum(p.raised) + '</b> 元</span><span>' + pct + '%</span></div>' +
      '<div class="cmeta muted"><span>目标 ' + fmtNum(p.target) + ' 元</span><span>' + (p.donors || 0) + ' 家门店参与</span></div>' + (full ? '' : '<button class="btn sm block" style="margin-top:12px">我要参与</button>') + '</div></div>';
  }
  function viewCharity() {
    var list = LSL.db().charity.filter(function (p) { return p.active; }).sort(function (a, b) { return a.order - b.order; });
    var h = '<div class="mono" style="margin-bottom:6px">GIVING · 公益参与</div><h2 class="sec-title"><span class="marker">选择你想参与的公益</span></h2>';
    h += '<p class="muted" style="font-size:12px;margin:-6px 0 16px">捐赠后上传到账截图或证书申报，审核通过发放公益捐赠值（' + esc(LSL.rules().donation.brief) + '）。</p>';
    h += list.length ? '<div class="task-list">' + list.map(function (p) { return charityCard(p); }).join('') + '</div>' : '<div class="empty">暂无公益项目</div>';
    return h;
  }
  function viewCharityItem(c) {
    var p = LSL.find('charity', state.charityId);
    if (!p) return '<div class="empty">项目不存在</div>';
    var mine = c && c.merchant ? LSL.db().claims.filter(function (x) { return x.projectId === p.id && x.merchantId === c.merchant.id; }) : [];
    var h = charityCard(p, true);
    h += '<section class="block">' + secHead(1, 2, '项目介绍', 'ABOUT') + '<div class="card rv"><p style="font-size:13px;line-height:1.8">' + esc(p.desc) + '</p></div></section>';
    h += '<section class="block">' + secHead(2, 2, '怎么参与', 'HOW') + '<div class="card rv"><p style="font-size:13px;line-height:1.8">' + esc(p.guide) + '</p><p class="muted" style="font-size:12px;margin-top:8px">计分：' + esc(LSL.rules().donation.brief) + ' · 核验：' + esc(LSL.rules().donation.verify) + '</p></div></section>';
    if (mine.length) h += '<p class="mono" style="margin-top:14px;letter-spacing:.06em">本店已申报 ' + mine.length + ' 次，可在「我的 → 我的申报」查看进度</p>';
    h += '<button class="btn block rv" style="margin-top:18px" data-donate="' + p.id + '">我已捐赠 · 上传凭证</button>';
    return h;
  }

  /* ---------- 积分规则（详细） ---------- */
  function viewRules() {
    var R = LSL.rules();
    var h = '<div class="mono" style="margin-bottom:6px">HOW TO EARN · 三大板块</div><h2 class="sec-title"><span class="marker">积分规则</span></h2>';
    if (!R.confirmed) h += '<div class="card rv rule-warn">当前为试行分值，三类积分的规则、上限和核验方式确认后以最终公布为准。</div>';
    h += '<div class="rule-cards">' + LSL.SECTIONS.map(function (s, i) {
      var r = R[s.key];
      return '<div class="card rule-card rv"><span class="idx">' + no(i) + '</span><div class="en">X / ' + no(i) + ' · ' + s.en + '</div>' +
        '<h3><i class="dot ' + s.key + '"></i>' + s.name + '</h3><p class="what">' + esc(r.what) + '</p>' +
        '<ul>' + r.rules.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul><p class="verify">上限：' + esc(r.cap || '—') + '<br>核验依据：' + esc(r.verify) + '</p></div>';
    }).join('') + '</div>';
    return h;
  }

  /* ---------- 我的商友 ---------- */
  function viewFriends() {
    var list = LSL.db().content.friends;
    var h = '<div class="friends-head rv"><h2><span class="hl">我的商友</span></h2><span class="en">MY BUSINESS FRIENDS</span><p>连接值得信赖的品牌与伙伴，共同成长、互利共赢。</p></div>';
    h += list.length ? '<div class="friends-grid">' + list.map(function (f, i) { return '<div class="friend rv" style="--c:' + ['#9b5de5', '#4a7fd1', '#3fb39a', '#d1499b', '#7ec8e3'][i % 5] + '"><b>' + esc(f.name) + '</b><small>' + esc(f.tag) + '</small></div>'; }).join('') + '</div>' : '<div class="empty">暂无商友</div>';
    return h;
  }

  /* ---------- 兑换 ---------- */
  function viewMall(c) {
    var db = LSL.db(), m = c && c.merchant;
    var list = db.rewards.filter(function (r) { return r.active && canSee(r, c); });
    var h = '<div class="mono" style="margin-bottom:6px">REDEEM · 积分商城</div><h2 class="sec-title"><span class="marker">用积分换权益</span></h2>';
    h += m ? '<div class="card t1 rv" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:22px"><div><div class="mono">AVAILABLE</div><div class="heavy">可用积分</div></div><div class="num" style="font-size:calc(44px * var(--ns))">' + fmtNum(m.points) + '</div></div>'
      : '<div class="card t1 rv" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:22px"><div class="heavy">登录后查看可用积分</div><button class="btn sm" data-login>登录</button></div>';
    if (m) h += '<p class="mono aud-tip">' + (isP(c) ? '个人账号：显示面向非商户与两类均可兑换的权益' : '商户：显示面向商户与两类均可兑换的权益') + '</p>';
    if (!list.length) h += '<div class="empty">暂无可兑换的权益</div>';
    h += '<div class="mall-grid tilt">' + list.map(function (r, i) {
      var can = m && r.stock > 0 && m.points >= r.cost;
      return '<div class="card mall-card rv"><div class="cover"><span class="mono">' + esc(r.category) + '</span>' + audChip(r) + '<span class="num">' + no(i) + '</span></div><h4>' + esc(r.name) + '</h4><p class="sub">' + esc(r.desc) + '</p>' +
        (r.cond || r.valid ? '<p class="terms">' + (r.cond ? '条件：' + esc(r.cond) : '') + (r.cond && r.valid ? '<br>' : '') + (r.valid ? '有效期：' + esc(r.valid) : '') + '</p>' : '') +
        '<div class="cost"><span class="num">' + r.cost + '<small class="mono"> PTS</small></span><span class="mono">余 ' + r.stock + '</span></div><div style="font-size:11px;font-weight:800;margin-bottom:8px">' + shortfall(m, r) + '</div>' +
        '<button class="btn sm block' + (can ? '' : ' ghost') + '" data-redeem="' + r.id + '"' + (r.stock <= 0 ? ' disabled' : '') + '>' + (r.stock <= 0 ? '已兑完' : '立即兑换') + '</button></div>';
    }).join('') + '</div>';
    return h;
  }

  /* ---------- 我的 ---------- */
  function viewMe(c) {
    var h = '';
    if (!c) {
      h += '<div class="guest-card rv" style="margin-top:0"><div class="mono">GUEST · 游客模式</div><h3>登录麓商联</h3><p>手机号 + 验证码即可登录，首次登录后绑定你的门店。</p><button class="btn block" data-login>手机号登录 / 注册</button></div>';
      h += '<div class="menu rv" style="margin-top:22px"><button class="menu-item" data-push="friends">我的商友</button><button class="menu-item" data-push="join">加入联合会</button><button class="menu-item" data-push="about">关于商联 · 联系工作人员</button></div>';
      return h + footer();
    }
    var u = c.user, m = c.merchant;
    h += '<div class="me-head rv">' + ava(u.name || u.phone, 'var(--accent)') + '<div><b>' + esc(u.name || '未填称呼') + ' ' + memberBadge(m) + '</b><small>' + esc(maskPhone(u.phone)) + (m ? ' · ' + (isP(c) ? '个人账号 · ' + esc(m.code) : esc(m.name) + ' · ' + (c.member.role === 'owner' ? '店长' : '店员')) : ' · 未选择身份') + '</small></div></div>';
    if (m && !isP(c)) h += '<div class="me-district rv"><span class="mono">所属商圈</span><span class="list">' + (esc(LSL.districtName((m.districts || [])[0])) || '未设置') + '</span></div>';
    if (m) {
      var annual = LSL.annual(m), lv = LSL.level(annual);
      h += '<div class="metrics rv" style="margin:0 0 20px"><div><span class="num">' + fmtNum(m.points) + '</span><div class="lbl">可用积分</div></div><div><span class="num">' + fmtNum(annual) + '</span><div class="lbl">年度贡献</div></div><div><span class="num">' + esc(lv.cur.name) + '</span><div class="lbl">年度等级</div></div></div>';
    } else {
      h += guestCard(c).replace('guest-card rv', 'guest-card rv" style="margin:0 0 20px');
    }
    var mine = LSL.membershipsOf(u.id).filter(function (x) { return x.status === 'active'; });
    h += '<div class="menu rv">';
    if (m) h += '<button class="menu-item" data-push="data">我的数据</button><button class="menu-item" data-push="ledger">积分明细</button><button class="menu-item" data-push="claims">我的申报</button><button class="menu-item" data-push="orders">我的兑换</button>' + (isP(c) ? '' : '<button class="menu-item" data-push="members">门店成员' + (c.member.role === 'owner' ? ' <small class="r">店长可查看绑定码</small>' : '') + '</button>');
    h += '<button class="menu-item" data-push="friends">我的商友</button>' + (m && m.memberType || isP(c) ? '' : '<button class="menu-item" data-push="join">加入联合会</button>');
    h += '</div><div class="menu rv" style="margin-top:16px">';
    if (mine.length > 1) h += '<button class="menu-item" data-switch>切换账号 <small class="r">门店 / 个人共 ' + mine.length + ' 个</small></button>';
    h += '<button class="menu-item" data-push="bind">绑定' + (m && !isP(c) ? '其他' : '') + '门店</button><button class="menu-item" data-rename>修改称呼</button><button class="menu-item" data-push="about">关于商联 · 联系工作人员</button></div>';
    h += '<button class="btn ghost block rv" style="margin-top:20px" data-logout>退出登录</button>';
    h += '<p class="mono" style="text-align:center;margin-top:12px;letter-spacing:.06em">登录状态 30 天有效，每次打开自动续期</p>';
    return h + footer();
  }

  function viewData(c) {
    if (!c || !c.merchant) return needStoreHTML();
    var m = c.merchant, db = LSL.db(), annual = LSL.annual(m), lv = LSL.level(annual);
    var rank = db.merchants.filter(function (x) { return LSL.isPerson(x) === LSL.isPerson(m); }).sort(function (a, b) { return LSL.annual(b) - LSL.annual(a); }).map(function (x) { return x.id; }).indexOf(m.id) + 1;
    var claims = db.claims.filter(function (x) { return x.merchantId === m.id && x.status === 'approved'; }).length;
    var signs = db.ledger.filter(function (x) { return x.merchantId === m.id && x.type === 'earn' && /^商学院到场/.test(x.title); }).length;
    var orders = db.orders.filter(function (x) { return x.merchantId === m.id; }).length;
    var pct = lv.next ? Math.round((annual - lv.cur.min) / (lv.next.min - lv.cur.min) * 100) : 100;
    var h = '<div class="mono" style="margin-bottom:6px">MY DATA · ' + esc(m.name) + '</div><h2 class="sec-title"><span class="marker">我的数据</span></h2>';
    h += '<div class="stats3" style="margin-top:0">' + [['年度贡献', annual, '分'], ['商圈排名', rank, '名'], ['本月获得', LSL.monthEarned(m.id), '分'], ['参与活动', claims, '次'], ['商学院到场', signs, '次'], ['兑换权益', orders, '次']].map(function (x, i) {
      return '<div class="stat rv">' + fxNum('num', x[1], 'd-' + i + '-' + m.id + '-' + x[1]) + '<span class="unit">' + x[2] + '</span><span class="lbl">' + x[0] + '</span></div>';
    }).join('') + '</div>';
    h += '<section class="block">' + secHead(1, 2, '积分构成', 'COMPOSITION');
    h += '<div class="bar rv" style="height:16px">' + LSL.SECTIONS.map(function (s) { return annual ? '<i class="' + s.key + '" style="--w:' + (m.sections[s.key] / annual * 100) + '%"></i>' : ''; }).join('') + '</div>';
    h += '<div class="contrib-rows">' + LSL.SECTIONS.map(function (s) {
      var v = m.sections[s.key] || 0;
      return '<div class="contrib-row rv"><i class="dot ' + s.key + '"></i><span class="nm">' + s.name + '</span><span class="mono">' + (annual ? Math.round(v / annual * 100) : 0) + '%</span>' + fxNum('num', v, 'dsec-' + m.id + '-' + s.key + '-' + v, s.key) + '</div>';
    }).join('') + '</div></section>';
    h += '<section class="block">' + secHead(2, 2, '等级进度', 'LEVEL');
    h += '<div class="card rv"><div style="display:flex;justify-content:space-between;align-items:baseline"><b class="heavy" style="font-size:22px">Lv.' + (lv.idx + 1) + ' ' + esc(lv.cur.name) + '</b><span class="mono">' + (lv.next ? '下一级 ' + esc(lv.next.name) + ' · ' + lv.next.min : 'MAX') + '</span></div>' +
      '<div class="bar rv" style="margin-top:12px;height:14px"><i class="lv" style="--w:' + pct + '%"></i></div><p class="muted" style="font-size:12px;margin-top:8px">等级按年度贡献值 200 / 500 / 1000 / 2000 分档</p></div></section>';
    return h;
  }

  function listPage(title, rows, empty) { return '<h2 class="sec-title"><span class="marker">' + title + '</span></h2>' + (rows.length ? '<ul class="ledger">' + rows.join('') + '</ul>' : '<div class="empty">' + empty + '</div>'); }
  // 年度贡献值：三大板块构成 + 本年度获得明细（可按板块筛选）
  function viewContrib(c) {
    if (!c || !c.merchant) return needStoreHTML();
    var m = c.merchant, annual = LSL.annual(m), lv = LSL.level(annual), sec = state.contribSec;
    var y0 = new Date(new Date().getFullYear(), 0, 1).getTime();
    var rows = LSL.ledgerOf(m.id).filter(function (r) { return r.type === 'earn' && r.section && r.createdAt >= y0 && (!sec || r.section === sec); });
    var h = '<div class="mono" style="margin-bottom:6px">ANNUAL · ' + esc(m.name) + '</div><h2 class="sec-title"><span class="marker">年度贡献值</span></h2>';
    h += '<div class="contrib-total rv">' + fxNum('num', fmtNum(annual), 'annual-' + m.id + '-' + annual) + '<span class="heavy">分</span><span class="mono">= 三大板块之和 · ' + esc(lv.cur.name) + '</span></div>';
    h += '<div class="bar rv" style="height:16px">' + LSL.SECTIONS.map(function (s) { return annual ? '<i class="' + s.key + '" style="--w:' + (m.sections[s.key] / annual * 100) + '%"></i>' : ''; }).join('') + '</div>';
    h += '<div class="contrib-rows">' + LSL.SECTIONS.map(function (s) {
      var v = m.sections[s.key] || 0;
      return '<button class="contrib-row rv' + (sec === s.key ? ' on' : '') + '" data-csec="' + (sec === s.key ? '' : s.key) + '"><i class="dot ' + s.key + '"></i><span class="nm">' + s.name + ' <span class="en">' + s.en + '</span></span>' + fxNum('num', v, 'sec-' + m.id + '-' + s.key + '-' + v, s.key) + '</button>';
    }).join('') + '</div><p class="mono" style="margin-top:10px;letter-spacing:.08em">兑换只扣可用积分，年度贡献值不扣减 · ' + (lv.next ? '距「' + esc(lv.next.name) + '」还差 ' + (lv.next.min - annual) + ' 分' : '已达最高等级') + '</p>';
    h += '<section class="block">' + secHead(1, 1, (sec ? LSL.SECTIONS.filter(function (s) { return s.key === sec; })[0].name : '全部') + '明细', sec ? '<a data-csec="">看全部 →</a>' : rows.length + ' 条');
    h += rows.length ? '<ul class="ledger">' + rows.map(ledgerRow).join('') + '</ul>' : '<div class="empty">本年度暂无记录</div>';
    return h + '<button class="btn ghost block" style="margin-top:14px" data-push="rules">三大板块怎么积分 →</button></section>';
  }
  function viewLedger(c) {
    if (!c || !c.merchant) return needStoreHTML();
    return listPage('积分明细', LSL.ledgerOf(c.merchant.id).map(ledgerRow), '暂无积分记录');
  }
  function ledgerRow(r) {
    var tag = r.section ? chip(r.section) : '<span class="chip plain">' + ({ spend: '兑换', refund: '退回' }[r.type] || '其他') + '</span>';
    return '<li class="rv"><div class="t"><b>' + esc(r.title) + '</b><small>' + tag + fmtDate(r.createdAt) + '</small></div><div class="v ' + (r.points > 0 ? 'plus' : 'minus') + '">' + (r.points > 0 ? '+' : '') + r.points + '</div></li>';
  }
  function viewClaims(c) {
    if (!c || !c.merchant) return needStoreHTML();
    var list = LSL.db().claims.filter(function (x) { return x.merchantId === c.merchant.id; }).sort(function (a, b) { return b.createdAt - a.createdAt; });
    return listPage('我的申报', list.map(function (x) {
      var st = { pending: '审核中', approved: '已发放', rejected: '已退回', revoked: '积分已撤回', withdrawn: '已撤回' }[x.status];
      return '<li class="rv"><div class="t"><b>' + esc(x.title) + '</b><small>' + chip(x.section) + fmtDate(x.createdAt) + (x.reason ? ' · ' + esc(x.reason) : '') + '</small></div><div style="text-align:right"><div class="v ' + (x.status === 'approved' ? 'plus' : '') + '">' + (x.status === 'approved' ? '+' : '') + x.points + '</div><span class="status ' + x.status + '">' + st + '</span>' +
        (x.status === 'pending' ? '<br><button class="btn sm ghost" style="margin-top:6px" data-withdraw="' + x.id + '">撤回</button>' : '') + '</div></li>';
    }), '还没有申报记录');
  }
  function viewOrders(c) {
    if (!c || !c.merchant) return needStoreHTML();
    var list = LSL.db().orders.filter(function (x) { return x.merchantId === c.merchant.id; }).sort(function (a, b) { return b.createdAt - a.createdAt; });
    return listPage('我的兑换', list.map(function (o) {
      return '<li class="rv"><div class="t"><b>' + esc(o.name) + '</b><small>' + esc(o.no) + ' · ' + fmtDate(o.createdAt) + '</small>' + (o.status === '已取消' ? '<small>积分已退回' + (o.reason ? ' · ' + esc(o.reason) : '') + '</small>' : '') + '</div><div style="text-align:right"><div class="v minus">-' + o.cost + '</div><span class="status s-' + o.status + '">' + o.status + '</span>' +
        (o.status === '待处理' ? '<br><button class="btn sm ghost" style="margin-top:6px" data-cancel-order="' + o.id + '">取消</button>' : '') + '</div></li>';
    }), '还没有兑换记录');
  }
  function viewMembers(c) {
    if (!c || !c.merchant) return needStoreHTML();
    var db = LSL.db(), owner = c.member.role === 'owner';
    var list = db.members.filter(function (x) { return x.merchantId === c.merchant.id && x.status !== 'rejected'; });
    var h = '<h2 class="sec-title"><span class="marker">门店成员</span></h2>';
    if (owner) h += '<div class="card rv" style="margin-bottom:20px"><div class="mono">BIND CODE · 门店绑定码</div><div class="num" style="font-size:calc(48px * var(--ns));margin:6px 0">' + esc(c.merchant.bindCode) + '</div><p class="muted" style="font-size:12px">店员登录后输入此码即可绑定本店。如需更换，请联系运营人员重置。</p></div>';
    h += '<ul class="ledger">' + list.map(function (mb) {
      var u = LSL.find('users', mb.userId) || {};
      var me = mb.userId === c.user.id;
      return '<li class="rv">' + ava(u.name || u.phone, mb.role === 'owner' ? 'var(--accent)' : 'var(--ink-2)') + '<div class="t"><b>' + esc(u.name || '未填称呼') + (me ? '（我）' : '') + '</b><small>' + esc(maskPhone(u.phone)) + ' · ' + (mb.role === 'owner' ? '店长' : '店员') + (mb.status === 'pending' ? ' · 待审核' : '') + '</small></div>' +
        (owner && !me && mb.role !== 'owner' ? '<button class="btn sm ghost" data-unbind="' + mb.id + '">移除</button>' : '') + '</li>';
    }).join('') + '</ul>';
    h += '<p class="mono" style="letter-spacing:.06em;margin-top:14px">移除后该成员立即无法查看本店积分</p>';
    return h;
  }
  function needStoreHTML() { return '<div class="empty">请先登录，并绑定门店或开通个人账号</div>'; }

  /* ---------- 关于商联：联系入口前置 + 工作人员 ---------- */
  function viewAbout() {
    var db = LSL.db(), ab = db.content.about, staff = visibleStaff();
    var topic = db.content.topics.filter(function (t) { return t.id === state.topic; })[0] || db.content.topics[0];
    var h = '<div class="mono" style="margin-bottom:6px">ABOUT · 麓商联</div><h2 class="sec-title"><span class="marker">关于商联</span></h2>';
    h += '<section class="block" style="margin-top:6px">' + secHead(1, 4, '遇到问题找谁', 'HELP');
    h += '<div class="topics rv">' + db.content.topics.map(function (t) { return '<button data-topic="' + t.id + '" class="' + (topic && t.id === topic.id ? 'on' : '') + '">' + esc(t.name) + '</button>'; }).join('') + '</div>';
    var s = topic && staffOf(topic.staffId);
    if (s) h += '<div class="card contact rv"><div class="staff-row">' + ava(s.name, s.color, s.photo) + '<div class="info"><b>' + esc(s.name) + '</b><span class="t">' + esc(s.title) + '</span><p>负责：' + esc(s.duties) + '</p></div></div>' +
      (s.wechat ? '<span class="tel">微信 ' + esc(s.wechat) + '</span>' : '') + '<div class="acts"><button class="btn sm green" data-copy="' + esc(s.wechat) + '">复制微信号</button></div></div>';
    h += '</section>';
    // 轮值商户：后台没有设置时也显示板块（空状态），保持 01–04 编号连续
    var rot = (db.content.rotation || []).filter(function (r) { return r.active; });
    h += '<section class="block">' + secHead(2, 4, '轮值商户', 'ROTATION');
    if (!rot.length) h += '<div class="empty rv">本期轮值商户待公布</div></section>';
    else {
      h += '<div class="task-list">' + rot.map(function (r, i) {
        var m = r.merchantId ? LSL.find('merchants', r.merchantId) : null, name = r.name || (m ? m.name : '');
        return '<div class="card rotation rv' + (i ? '' : ' now') + '"><div class="rt-top"><span class="chip ' + (i ? 'plain' : 'member') + '">' + (i ? '下期' : '本期轮值') + '</span><span class="mono">' + esc(r.period) + '</span></div>' +
          '<div class="staff-row">' + ava(name, ['#c39bd3', '#8fd1c1', '#9fb8e6', '#e8a7c8'][i % 4]) + '<div class="info"><b>' + esc(name) + '</b>' + (m ? '<span class="t">' + esc(m.category) + (m.unit ? ' · ' + esc(m.unit) : '') + '</span>' : '') + '<p>' + esc(r.intro) + '</p></div></div></div>';
      }).join('') + '</div></section>';
    }
    h += '<section class="block">' + secHead(3, 4, '工作人员', staff.length + ' 位');
    h += '<div class="task-list">' + staff.map(function (x) {
      return '<div class="card staff-row rv">' + ava(x.name, x.color, x.photo) + '<div class="info"><b>' + esc(x.name) + '</b><span class="t">' + esc(x.title) + '</span><p>' + esc(x.duties) + '</p></div>' + (x.wechat ? '<div class="acts"><button class="btn sm green" data-copy="' + esc(x.wechat) + '">复制微信</button></div>' : '') + '</div>';
    }).join('') + '</div></section>';
    h += '<section class="block">' + secHead(4, 4, '麓商联', 'ABOUT') + '<div class="card rv"><p style="font-size:14px;line-height:1.75">' + esc(ab.intro) + '</p><p class="heavy" style="margin-top:12px;font-size:16px">' + esc(ab.mission) + '</p></div>';
    h += '<button class="btn block rv" style="margin-top:16px" data-push="join">了解麓客商业与机构联合会会员权益</button></section>';
    return h + footer();
  }

  /* ---------- 绑定门店 ---------- */
  function viewBind(c) {
    if (!c) return '<div class="guest-card"><h3>请先登录</h3><p>登录后选择你的门店。</p><button class="btn block" data-login>手机号登录</button></div>';
    var db = LSL.db(), u = c.user;
    var pend = LSL.membershipsOf(u.id).filter(function (x) { return x.status === 'pending'; });
    var myApps = db.applications.filter(function (a) { return a.userId === u.id && a.status === 'pending'; });
    var step = state.bindMode === 'apply' ? 2 : state.bindPick ? 2 : 1;
    var h = '<div class="steps"><i class="on"></i><i class="' + (step >= 2 ? 'on' : '') + '"></i><i></i></div>';
    h += '<h2 class="sec-title"><span class="marker">绑定你的门店</span></h2><p class="muted" style="font-size:12px;margin:-6px 0 16px">积分记在门店名下；一个手机号可以绑定多家门店。</p>';
    pend.forEach(function (mb) { var m = LSL.find('merchants', mb.merchantId); h += '<div class="card rv" style="margin-bottom:12px"><span class="status pending">审核中</span> <b>' + esc(m && m.name) + '</b><p class="muted" style="font-size:12px;margin-top:4px">运营人员确认后即可使用，也可改用绑定码立即绑定。</p></div>'; });
    myApps.forEach(function (a) { h += '<div class="card rv" style="margin-bottom:12px"><span class="status pending">入驻审核中</span> <b>' + esc(a.name) + '</b></div>'; });

    if (state.bindMode === 'apply') {
      h += '<div class="card rv"><div class="mono">NEW STORE · 新店入驻申请</div><form id="applyForm" style="margin-top:12px">' +
        '<label class="field"><span>门店名称 *</span><input name="name" required /></label>' +
        '<div class="row"><label class="field"><span>业态</span><select name="category"><option>餐饮 · 咖啡</option><option>餐饮 · 正餐</option><option>零售</option><option>运动 · 健身</option><option>文化 · 教育</option><option>生活服务</option></select></label><label class="field"><span>铺位号</span><input name="unit" placeholder="如 A-102" /></label></div>' +
        '<div class="field"><span>所属商圈 *</span><div class="radio-row">' + LSL.districts().map(function (d) { return '<label><input type="radio" name="districts" value="' + d.id + '" /> ' + esc(d.name) + '</label>'; }).join('') + '</div></div>' +
        '<div class="row"><label class="field"><span>联系人 *</span><input name="contact" required value="' + esc(u.name) + '" /></label><label class="field"><span>手机号</span><input value="' + esc(u.phone) + '" disabled /></label></div>' +
        '<button class="btn block" type="submit">提交入驻申请</button></form></div><button class="btn ghost block" style="margin-top:14px" data-bind-mode="code">← 返回选择已有门店</button>';
      return h;
    }
    if (!state.bindPick) {
      // 申请入驻 / 开通个人账号放在最上面，不用划到列表底部
      h += '<div class="bind-top"><button class="btn ghost" data-bind-mode="apply">门店不在列表？申请入驻</button>' + (c.merchant ? '' : '<button class="btn ghost" data-personal>非麓之山湖商户？开通个人账号</button>') + '</div>';
      h += '<label class="field"><input id="bindSearch" placeholder="搜索门店名称 / 铺位号" /></label>';
      h += '<div class="bind-list" id="bindList">' + LSL.stores().filter(function (m) { return m.status === 'active'; }).map(function (m) {
        var bound = LSL.memberOk(u.id, m.id);
        return '<button class="card bind-item" data-pick="' + m.id + '" data-q="' + esc(m.name + ' ' + (m.unit || '') + ' ' + m.category) + '"' + (bound ? ' disabled style="opacity:.5"' : '') + '><span><b>' + esc(m.name) + '</b><small>' + esc(m.category) + ' · ' + esc(m.unit || m.code) + '</small></span><span class="mono">' + (bound ? '已绑定' : '选择 ›') + '</span></button>';
      }).join('') + '</div>';
      return h;
    }
    var pm = LSL.find('merchants', state.bindPick);
    h += '<div class="card bind-item on rv" style="margin-bottom:18px"><span><b>' + esc(pm.name) + '</b><small>' + esc(pm.category) + ' · ' + esc(pm.unit || pm.code) + '</small></span><button class="mono" data-pick="">重选</button></div>';
    h += '<div class="seg"><button data-bind-mode="code" class="' + (state.bindMode === 'code' ? 'on' : '') + '">绑定码 · 立即生效</button><button data-bind-mode="review" class="' + (state.bindMode === 'review' ? 'on' : '') + '">提交审核</button></div>';
    if (state.bindMode === 'code') {
      h += '<form id="codeBind"><label class="field"><span>门店绑定码</span><input name="code"' + (LSL.API ? ' autocapitalize="characters" maxlength="8" placeholder="6 位字母数字"' : ' inputmode="numeric" maxlength="6" placeholder="4 位数字"') + ' required /><div class="hint">向店长索取（我的 → 门店成员），或扫门店专属二维码自动填入。' + (LSL.API ? '' : '演示：' + esc(pm.name) + ' 的绑定码是 ' + esc(pm.bindCode)) + '</div></label><button class="btn block" type="submit">立即绑定</button></form>';
    } else {
      h += '<form id="reviewBind"><label class="field"><span>你的称呼</span><input name="name" value="' + esc(u.name) + '" placeholder="如：小王（店员）" /></label><label class="field"><span>补充说明</span><textarea name="note" placeholder="如：新入职店员，负责周末班"></textarea></label>' +
        '<label class="field"><span>门头照 / 工作照（选填）</span><label class="upload" id="up"><input type="file" accept="image/*" hidden /><span>＋ 点击上传图片</span></label></label><button class="btn block" type="submit">提交审核</button></form>';
    }
    return h;
  }

  var VIEWS = { home: viewHome, tasks: viewTasks, mall: viewMall, me: viewMe, about: viewAbout, data: viewData,
    ledger: viewLedger, claims: viewClaims, orders: viewOrders, members: viewMembers, bind: viewBind,
    join: viewJoin, charity: viewCharity, charityItem: viewCharityItem, rules: viewRules, friends: viewFriends, contrib: viewContrib, memberDetail: viewMemberDetail };

  /* ---------- 轮播 ---------- */
  // 首页首屏：快捷入口贴在首屏底部，剩余高度留给 Banner（介于 16:7 与 1:1 之间）
  function fitBanner() {
    var el = $page.querySelector('.carousel.banner'), en = $page.querySelector('.entries');
    if (!el || !en) return;
    el.style.height = '';
    var w = el.clientWidth, room = $page.clientHeight - (en.offsetTop + en.offsetHeight) - 12;
    el.style.height = Math.round(Math.max(w * 7 / 16, Math.min(w, el.offsetHeight + room))) + 'px';
  }
  window.addEventListener('resize', function () { if (view() === 'home') fitBanner(); });
  // 动态首屏停留更久（粒子汇聚约 2.6 秒），其余 Banner 4 秒；切回第一页时标题重新汇聚，离开时三角网暂停
  function setupCarousel() {
    var el = document.getElementById('carousel'); if (!el) return;
    var slides = el.querySelector('.slides'), dots = el.querySelectorAll('.cdots i'), n = dots.length, i = 0, x0 = null;
    var mesh = el.querySelector('.hero-slide canvas.mesh'), title = el.querySelector('.hero-slide .hero-title');
    function next() { if (carouselTimer) clearTimeout(carouselTimer); carouselTimer = n > 1 ? setTimeout(function () { show(i + 1); }, i === 0 ? 7000 : 4000) : null; }
    function show(k) {
      var prev = i;
      i = (k + n) % n; slides.style.transform = 'translateX(' + (-i * 100) + '%)';
      Array.prototype.forEach.call(dots, function (d, j) { d.classList.toggle('on', j === i); });
      if (mesh) mesh.__hidden = i !== 0;
      if (i === 0 && prev !== 0 && title) LSLFX.replay(title);
      next();
    }
    next();
    el.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
    el.addEventListener('touchend', function (e) { if (x0 === null) return; var dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) show(i + (dx < 0 ? 1 : -1)); x0 = null; });
  }

  /* ---------- 流动的德劳内三角网（首屏） ---------- */
  function setupMesh() { document.querySelectorAll('canvas.mesh').forEach(function (cv) { if (!cv.__run) { cv.__run = true; startMesh(cv); } }); }
  function startMesh(cv) {
    var dpr = Math.min(window.devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    cv.width = w * dpr; cv.height = h * dpr;
    var ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    var C = 5, R = 4, pts = [], still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (var r = 0; r <= R; r++) for (var c = 0; c <= C; c++) {
      var inner = c > 0 && c < C && r > 0 && r < R;
      pts.push({ bx: c / C * w + (inner ? (Math.random() - .5) * w / C * .8 : 0), by: r / R * h + (inner ? (Math.random() - .5) * h / R * .8 : 0), amp: inner ? 10 + Math.random() * 10 : 0, ph: Math.random() * 6.28 });
    }
    // 配色取自参考站：紫 → 品红 → 青绿 → 蓝 → 橄榄黄，按位置与时间在色带上平滑过渡
    var PAL = [[106, 75, 196], [194, 68, 154], [63, 179, 154], [74, 127, 209], [185, 178, 60], [106, 75, 196]];
    function col(x, y, t, shift) {
      var k = ((x / w * .55 + y / h * .35 + Math.sin(t / 3200 + x / w * 2.6) * .12 + shift) % 1 + 1) % 1 * (PAL.length - 1);
      var i = Math.floor(k), f = k - i, A = PAL[i], B = PAL[i + 1];
      return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * f) + ',' + Math.round(A[1] + (B[1] - A[1]) * f) + ',' + Math.round(A[2] + (B[2] - A[2]) * f) + ')';
    }
    function draw(t) {
      if (!cv.isConnected) return;
      if (cv.__hidden) return requestAnimationFrame(draw);
      var P = pts.map(function (q) { return { x: q.bx + Math.sin(t / 1900 + q.ph) * q.amp, y: q.by + Math.cos(t / 2300 + q.ph) * q.amp }; });
      ctx.clearRect(0, 0, w, h);
      for (var r = 0; r < R; r++) for (var c = 0; c < C; c++) {
        var a = P[r * (C + 1) + c], b = P[r * (C + 1) + c + 1], d = P[(r + 1) * (C + 1) + c], e = P[(r + 1) * (C + 1) + c + 1];
        var tris = (r + c) % 2 ? [[a, b, e], [a, e, d]] : [[a, b, d], [b, e, d]];
        tris.forEach(function (tr) {
          var g = ctx.createLinearGradient(tr[0].x, tr[0].y, tr[2].x, tr[2].y);
          g.addColorStop(0, col(tr[0].x, tr[0].y, t, 0));
          g.addColorStop(1, col(tr[2].x, tr[2].y, t, .22));
          ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(tr[0].x, tr[0].y); ctx.lineTo(tr[1].x, tr[1].y); ctx.lineTo(tr[2].x, tr[2].y); ctx.closePath(); ctx.fill();
        });
      }
      if (!still) requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  }

  /* ---------- 弹层 ---------- */
  function sheet(title, body, onMount) {
    var mask = document.createElement('div');
    mask.className = 'mask';
    mask.innerHTML = '<div class="sheet"><div class="sheet-head"><h3>' + esc(title) + '</h3><button class="x" data-close>×</button></div>' + body + '</div>';
    mask.addEventListener('click', function (e) { if (e.target === mask || e.target.hasAttribute('data-close')) mask.remove(); });
    $screen.appendChild(mask);
    if (onMount) onMount(mask.querySelector('.sheet'), function () { mask.remove(); });
  }

  function openLogin(after) {
    var body = (LSL.API ? '' : '<div class="demo-tip">演示环境：验证码统一为 ' + LSL.DEMO_CODE + '。试试 13800000001（湖畔手冲咖啡 · 店长），或任意新号码体验注册。</div>') +
      '<form id="loginForm"><label class="field"><span>手机号</span><input name="phone" inputmode="tel" maxlength="11" placeholder="请输入手机号" required /></label>' +
      '<label class="field"><span>验证码</span><div class="code-row"><input name="code" inputmode="numeric" maxlength="6" placeholder="短信验证码" required /><button class="btn sm green" type="button" id="sendCode">获取验证码</button></div></label>' +
      '<label class="check"><input type="checkbox" name="agree" required /> 我已阅读并同意《用户协议》和《隐私政策》</label>' +
      '<button class="btn block" type="submit">登录 / 注册</button><p class="mono" style="text-align:center;margin-top:12px;letter-spacing:.06em">未注册的手机号验证后自动注册 · 30 天免登录</p></form>';
    sheet('手机号登录', body, function (el, close) {
      var btn = el.querySelector('#sendCode'), timer = null;
      function countdown(s) {
        btn.disabled = true; btn.textContent = s + 's';
        timer = setInterval(function () { s--; if (s <= 0) { clearInterval(timer); btn.disabled = false; btn.textContent = '重新获取'; } else btn.textContent = s + 's'; }, 1000);
      }
      btn.addEventListener('click', function () {
        when(LSL.sendCode(el.querySelector('[name=phone]').value.trim()), function (r) {
          if (!r.ok) { toast(r.msg); if (r.wait) countdown(r.wait); return; }
          var code = el.querySelector('[name=code]');
          if (r.devCode) code.value = r.devCode; // 开发环境：服务端直接返回验证码
          toast(LSL.API ? '验证码已发送' + (r.devCode ? '（开发环境已自动填入）' : '') : '验证码已发送（演示：' + LSL.DEMO_CODE + '）'); countdown(r.wait);
          code.focus();
        }, btn);
      });
      el.querySelector('#loginForm').addEventListener('submit', function (e) {
        e.preventDefault();
        var fd = new FormData(e.target);
        when(LSL.login(String(fd.get('phone')).trim(), String(fd.get('code')).trim()), function (r) {
          if (!r.ok) return toast(r.msg);
          if (timer) clearInterval(timer);
          close();
          var c = LSL.current();
          toast(r.isNew ? '注册成功，欢迎加入麓商联' : '登录成功');
          if (!c.merchant) { state.bindPick = ''; state.bindMode = 'code'; state.stack = ['bind']; state.ys = [0]; state.from = null; render(); $page.scrollTop = 0; return; }
          render();
          if (after) after();
        }, e.target.querySelector('[type=submit]'));
      });
    });
  }

  function openClaim(tid) {
    var t = LSL.find('tasks', tid);
    var body = '<div style="margin-bottom:14px">' + chip(t.section) + ' <span class="chip plain">' + esc(t.form) + '</span></div><h4 class="heavy" style="font-size:17px">' + esc(t.title) + '</h4>' +
      '<p class="muted" style="font-size:12px;margin:6px 0 16px">计分：' + esc(t.pointsText) + ' · 核验：' + esc(t.verify) + '</p><form id="claimForm">' +
      '<label class="field"><span>情况说明</span><textarea name="note" placeholder="参与时间、内容等"></textarea></label>' +
      // 正式版：图片要先直传 OSS，接入前先不显示上传，凭证由工作人员现场核验
      '<label class="field"><span>上传凭证（' + esc(t.verify) + '）</span><label class="upload" id="up"><input type="file" accept="image/*" hidden /><span>＋ 点击上传图片</span></label></label>' +
      '<button class="btn block" type="submit">提交申报</button><p class="mono" style="margin-top:12px;letter-spacing:.06em;text-align:center">提交后由运营审核，通过即发放积分</p></form>';
    sheet('提交积分申报', body, function (el, close) {
      var img = bindUpload(el);
      el.querySelector('#claimForm').addEventListener('submit', function (e) {
        e.preventDefault();
        var fd = new FormData(e.target), c = LSL.current();
        when(LSL.submitClaim({ merchantId: c.merchant.id, userId: c.user.id, taskId: tid, note: fd.get('note'), image: img() }), function (r) {
          if (!r.ok) return toast(r.msg);
          close(); LSLFX.burst($screen, T().burst); toast('已提交，等待审核'); render();
        }, e.target.querySelector('[type=submit]'));
      });
    });
  }

  // 公益项目：捐赠后上传凭证申报
  function openDonate(pid) {
    var p = LSL.find('charity', pid);
    var body = '<h4 class="heavy" style="font-size:17px">' + esc(p.title) + '</h4><p class="muted" style="font-size:12px;margin:6px 0 16px">' + esc(p.org) + ' · ' + esc(LSL.rules().donation.brief) + '</p><form id="donateForm">' +
      '<label class="field"><span>捐赠金额 / 物资确认价值（元）</span><input name="amount" type="number" min="1" required placeholder="例如 500" /><div class="hint" id="amtHint">每 100 元计 10 分，不足 100 元部分年度内累计</div></label>' +
      '<label class="field"><span>情况说明</span><textarea name="note" placeholder="捐赠渠道、时间等"></textarea></label>' +
      '<label class="field"><span>上传凭证 *（' + esc(LSL.rules().donation.verify) + '）</span><label class="upload" id="up"><input type="file" accept="image/*" hidden /><span>＋ 点击上传图片</span></label></label>' +
      '<button class="btn block" type="submit">提交申报</button><p class="mono" style="margin-top:12px;letter-spacing:.06em;text-align:center">基金会核验到账后发放公益捐赠值</p></form>';
    sheet('公益捐赠申报', body, function (el, close) {
      var img = bindUpload(el), amt = el.querySelector('input[name=amount]');
      amt.addEventListener('input', function () {
        var v = Math.floor(Number(amt.value) || 0);
        el.querySelector('#amtHint').textContent = v ? '预计 ' + Math.floor(v / 100) * 10 + ' 分（不足 100 元部分 ' + (v % 100) + ' 元计入年度累计）' : '每 100 元计 10 分，不足 100 元部分年度内累计';
      });
      el.querySelector('#donateForm').addEventListener('submit', function (e) {
        e.preventDefault();
        var fd = new FormData(e.target), c = LSL.current();
        when(LSL.submitCharity({ merchantId: c.merchant.id, userId: c.user.id, projectId: pid, amount: fd.get('amount'), note: fd.get('note'), image: img() }), function (r) {
          if (!r.ok) return toast(r.msg);
          close(); LSLFX.burst($screen, T().burst); toast('已提交，等待审核'); render();
        }, e.target.querySelector('[type=submit]'));
      });
    });
  }

  // 商学院：后台上传了海报就直接弹出海报（img 直出，微信内可长按识别海报上的小程序码）；否则显示报名说明 + 小程序码
  function openAcademy() {
    var ac = LSL.db().academy, link = ac.link || '', qr = ac.qr || '';
    if (ac.poster) return openPoster(ac.poster, '麓商联商学院');
    var isUrl = /^(https?:|weixin:)/.test(link);
    // 小程序码必须用 <img> 直接展示，微信内才能长按识别
    sheet('商学院报名', '<p style="font-size:13px;line-height:1.8">商学院课程统一在<b>麓客+</b>小程序报名，最新课程以小程序为准。上完课后，运营人员按到场名单在后台发放商圈共生值。</p>' +
      (qr ? '<div class="ac-qr"><img src="' + esc(qr) + '" alt="麓客+小程序码" /><b>长按识别小程序码</b><small>在微信中长按上图，进入麓客+报名</small></div>' : '') +
      (isUrl ? '<a class="btn block" href="' + esc(link) + '">打开麓客+小程序</a>' : '') +
      (link ? '<button class="btn ' + (isUrl || qr ? 'ghost ' : '') + 'block" style="margin-top:10px" data-copy-link>复制小程序链接</button>' : ''), function (el) {
      var b = el.querySelector('[data-copy-link]');
      if (b) b.addEventListener('click', function () { copyText(link, '链接已复制，粘贴到微信聊天中点击打开'); });
    });
  }

  function openDistrict() {
    var list = LSL.myDistricts(), cur = LSL.currentDistrict();
    if (list.length < 2) return;
    sheet('切换商圈', '<div class="bind-list">' + list.map(function (d) { return '<button class="card bind-item' + (cur && d.id === cur.id ? ' on' : '') + '" data-dsw="' + d.id + '"><span><b>' + esc(d.name) + '</b><small>' + LSL.db().tasks.filter(function (t) { return t.active && (t.districts || []).indexOf(d.id) >= 0; }).length + ' 项本商圈活动</small></span><span class="mono">' + (cur && d.id === cur.id ? '当前' : '切换 ›') + '</span></button>'; }).join('') + '</div>', function (el, close) {
      el.addEventListener('click', function (e) { var b = e.target.closest('[data-dsw]'); if (!b) return; LSL.setDistrict(b.dataset.dsw); close(); toast('已切换到 ' + LSL.districtName(b.dataset.dsw)); render({ quiet: true }); });
    });
  }

  function openRedeem(rid) {
    var c = LSL.current(), m = c.merchant, r = LSL.find('rewards', rid);
    if (!r || !r.active) return toast('该权益已下架');
    var enough = m.points >= r.cost && r.stock > 0;
    var body = '<div class="card t1" style="margin-bottom:18px"><div class="mono">' + esc(r.category) + '</div><h4 class="heavy" style="font-size:18px;margin:4px 0">' + esc(r.name) + '</h4><p class="muted" style="font-size:12px">' + esc(r.desc) + '</p>' +
      (r.cond || r.valid ? '<p class="terms">' + (r.cond ? '条件：' + esc(r.cond) : '') + (r.cond && r.valid ? '<br>' : '') + (r.valid ? '有效期：' + esc(r.valid) : '') + '</p>' : '') + '</div>' +
      '<div class="metrics" style="margin-bottom:18px"><div><span class="num">' + r.cost + '</span><div class="lbl">所需积分</div></div><div><span class="num">' + fmtNum(m.points) + '</span><div class="lbl">当前可用</div></div><div><span class="num">' + r.stock + '</span><div class="lbl">剩余份数</div></div></div>' +
      '<p style="font-size:13px;font-weight:800;margin-bottom:16px">' + shortfall(m, r) + '</p><button class="btn block" id="doRedeem"' + (enough ? '' : ' disabled') + '>确认兑换（扣 ' + r.cost + ' 分）</button>' +
      '<p class="mono" style="margin-top:12px;letter-spacing:.06em;text-align:center">只扣可用积分，年度贡献值不变</p>';
    sheet('兑换权益', body, function (el, close) {
      el.querySelector('#doRedeem').addEventListener('click', function (e) {
        when(LSL.redeem(m.id, rid, c.user.id), function (res) {
          if (!res.ok) return toast(res.msg);
          close(); LSLFX.burst($screen, T().burst); toast('兑换成功，运营将尽快联系你'); render();
        }, e.currentTarget);
      });
    });
  }

  function bindUpload(el) {
    var data = '', file = el.querySelector('input[type=file]');
    if (file) file.addEventListener('change', function () {
      var f = file.files[0]; if (!f) return;
      compress(f, function (d) { data = d; el.querySelector('#up span').innerHTML = '<img src="' + d + '" alt="" />点击更换'; });
    });
    return function () { return data; };
  }
  function compress(file, cb) {
    var rd = new FileReader();
    rd.onload = function () {
      var im = new Image();
      im.onload = function () {
        var max = 720, k = Math.min(1, max / Math.max(im.width, im.height));
        var cv = document.createElement('canvas'); cv.width = im.width * k; cv.height = im.height * k;
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        cb(cv.toDataURL('image/jpeg', 0.7));
      };
      im.src = rd.result;
    };
    rd.readAsDataURL(file);
  }

  /* ---------- 事件 ---------- */
  function link(to) {
    if (!to) return;
    if (to === 'data') return need(function () { push('data'); });
    if (to === 'contrib') { state.contribSec = ''; return need(function () { push('contrib'); }); }
    if (to === 'academy') return openAcademy();
    if (VIEWS[to] && ['home', 'tasks', 'mall', 'me'].indexOf(to) < 0) return push(to);
    goFrom(to);
  }
  $tabbar.addEventListener('click', function (e) { var b = e.target.closest('[data-tab]'); if (b) go(b.getAttribute('data-tab')); });
  $back.addEventListener('click', back);
  $page.addEventListener('click', function (e) {
    var t = e.target.closest('[data-banner],[data-csec],[data-tcat],[data-personal],[data-go],[data-push],[data-link],[data-scope],[data-district],[data-charity],[data-donate],[data-claim],[data-redeem],[data-login],[data-logout],[data-pick],[data-bind-mode],[data-topic],[data-copy],[data-switch],[data-rename],[data-unbind],[data-withdraw],[data-cancel-order],[data-lead-again]');
    if (!t || !$page.contains(t)) return;
    var d = t.dataset;
    if (d.banner) return openBanner(d.banner);
    if (d.tcat !== undefined) { state.tcat = d.tcat; var ty = $page.scrollTop; render({ quiet: true }); $page.scrollTop = ty; return; }
    if (d.personal !== undefined) return openPersonal();
    if (d.csec !== undefined) { state.contribSec = d.csec; var y = $page.scrollTop; render({ quiet: true }); $page.scrollTop = y; return; }
    if (d.go) { if (d.scope) state.scope = d.scope; return goFrom(d.go); }
    if (d.push) { if (d.push === 'join') state.leadDone = false; return d.push === 'bind' ? (state.bindPick = '', state.bindMode = 'code', need0(function () { push('bind'); })) : push(d.push); }
    if (d.link !== undefined) return link(d.link);
    if (d.scope) { state.scope = d.scope; return render(); }
    if (d.district !== undefined) return openDistrict();
    if (d.charity) { state.charityId = d.charity; return push('charityItem'); }
    if (d.donate) return need(function () { openDonate(d.donate); });
    if (d.claim) return need(function () { openClaim(d.claim); });
    if (d.redeem) return need(function () { openRedeem(d.redeem); });
    if (d.login !== undefined) return openLogin();
    if (d.logout !== undefined) { if (confirmSafe('确认退出登录？')) { LSL.logout(); state.stack = []; state.ys = []; state.from = null; state.tab = 'home'; toast('已退出'); render(); } return; }
    if (d.pick !== undefined) { state.bindPick = d.pick; state.bindMode = 'code'; render(); $page.scrollTop = 0; return; }
    if (d.bindMode) { state.bindMode = d.bindMode; if (d.bindMode === 'apply') state.bindPick = ''; render(); return; }
    if (d.topic) { state.topic = d.topic; return render(); }
    if (d.copy) { copyText(d.copy); return; }
    if (d.switch !== undefined) return openSwitch();
    if (d.rename !== undefined) { var c = LSL.current(); var nm = window.prompt ? prompt('你的称呼', c.user.name || '') : null; if (nm != null && nm.trim()) when(LSL.setUserName(c.user.id, nm.trim().slice(0, 20)), function (r) { if (r.ok === false) return toast(r.msg); render(); }); return; }
    if (d.unbind) { if (confirmSafe('确认移除该成员？')) when(LSL.removeMember(d.unbind), function (r) { if (r.ok === false) return toast(r.msg); toast('已移除'); render(); }); return; }
    if (d.withdraw) { if (confirmSafe('确认撤回这条申报？撤回后可重新提交。')) need(function (c) { when(LSL.withdrawClaim(c.merchant.id, d.withdraw), function (r) { if (r.ok === false) return toast(r.msg); toast('已撤回'); render(); }, t); }); return; }
    if (d.cancelOrder) { if (confirmSafe('确认取消这笔兑换？积分会退回到可用积分。')) need(function (c) { when(LSL.cancelMyOrder(c.merchant.id, d.cancelOrder), function (r) { if (r.ok === false) return toast(r.msg); toast('已取消，积分已退回'); render(); }, t); }); return; }
    if (d.leadAgain !== undefined) { state.leadDone = false; render(); }
  });
  function need0(fn) { if (!LSL.current()) return openLogin(fn); fn(); }
  function confirmSafe(msg) { try { return window.confirm(msg); } catch (e) { return true; } }
  function copyText(s, okMsg) {
    var ok = function () { toast(okMsg || '已复制：' + s); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(s).then(ok, function () { toast(s); });
    else toast(s);
  }
  // 选择「非麓之山湖商户」：开通个人账号
  function openPersonal() {
    var c = LSL.current(); if (!c) return openLogin(openPersonal);
    sheet('开通个人账号', '<p style="font-size:13px;line-height:1.8">适用于<b>不是麓之山湖商户</b>的个人用户（居民、访客等）。</p><ul class="terms" style="margin:10px 0 16px;padding-left:18px;line-height:1.9">' +
      '<li>积分记在你的个人账号下，与门店积分分开</li><li>可参加面向非商户、以及两类均可参加的活动</li><li>积分暂不能兑换权益，会一直保留在账号中（兑换后续开放）</li><li>之后成为商户，仍可再绑定门店，两个账号可切换</li></ul>' +
      '<button class="btn block" data-ok>确认开通</button>', function (el, close) {
      el.querySelector('[data-ok]').addEventListener('click', function () {
        when(LSL.createPersonal(), function (r) {
          close();
          if (!r.ok) return toast(r.msg);
          toast(r.existed ? '已切换到个人账号' : '个人账号已开通'); go('home');
        }, el.querySelector('[data-ok]'));
      });
    });
  }
  function openSwitch() {
    var c = LSL.current();
    var list = LSL.membershipsOf(c.user.id).filter(function (x) { return x.status === 'active'; });
    sheet('切换账号', '<div class="bind-list">' + list.map(function (mb) { var m = LSL.find('merchants', mb.merchantId); return '<button class="card bind-item' + (c.merchant && m.id === c.merchant.id ? ' on' : '') + '" data-sw="' + m.id + '"><span><b>' + esc(m.name) + '</b><small>' + (LSL.isPerson(m) ? '个人账号' : mb.role === 'owner' ? '店长' : '店员') + '</small></span><span class="num">' + fmtNum(m.points) + '</span></button>'; }).join('') + '</div>', function (el, close) {
      el.addEventListener('click', function (e) { var b = e.target.closest('[data-sw]'); if (!b) return; LSL.switchMerchant(b.dataset.sw); close(); toast('已切换'); go('home'); });
    });
  }

  $page.addEventListener('input', function (e) {
    if (e.target.id !== 'bindSearch') return;
    var q = e.target.value.trim().toLowerCase();
    document.querySelectorAll('#bindList [data-q]').forEach(function (b) { b.style.display = !q || b.dataset.q.toLowerCase().indexOf(q) >= 0 ? '' : 'none'; });
  });
  $page.addEventListener('submit', function (e) {
    var f = e.target, fd = new FormData(f), c = LSL.current(), btn = f.querySelector('[type=submit]');
    e.preventDefault();
    if (f.id === 'leadForm') {
      when(LSL.submitLead({ name: String(fd.get('name')).trim(), phone: String(fd.get('phone')).trim(), company: String(fd.get('company') || '').trim(), type: fd.get('type') }), function (r) {
        if (!r.ok) return toast(r.msg);
        state.leadDone = true; LSLFX.burst($screen, T().burst); toast('提交成功'); render({ quiet: true });
        var lb = $page.querySelector('.lead-box'); if (lb) lb.scrollIntoView({ block: 'center' });
      }, btn);
    } else if (f.id === 'codeBind') {
      when(LSL.bindByCode(c.user.id, state.bindPick, fd.get('code')), function (r) {
        if (!r.ok) return toast(r.msg);
        LSLFX.burst($screen, T().burst); toast('绑定成功'); state.bindPick = ''; go('home');
      }, btn);
    } else if (f.id === 'reviewBind') {
      var nm = String(fd.get('name') || '').trim();
      when(nm && nm !== c.user.name ? LSL.setUserName(c.user.id, nm) : null, function () {
        when(LSL.requestBind(c.user.id, state.bindPick, fd.get('note'), f.__img ? f.__img() : ''), function (r) {
          if (!r.ok) return toast(r.msg);
          toast('已提交，等待运营审核'); state.bindPick = ''; render();
        }, btn);
      });
    } else if (f.id === 'applyForm') {
      if (!fd.getAll('districts').length) return toast('请选择所属商圈');
      var ct = String(fd.get('contact') || '').trim();
      when(LSL.apply({ name: fd.get('name'), category: fd.get('category'), unit: fd.get('unit'), contact: ct, districts: fd.getAll('districts'), phone: c.user.phone, userId: c.user.id }), function (r) {
        if (r.ok === false) return toast(r.msg);
        when(ct && ct !== c.user.name ? LSL.setUserName(c.user.id, ct) : null, function () {
          toast('入驻申请已提交，等待运营审核'); state.bindMode = 'code'; render();
        });
      }, btn);
    }
  });
  // 审核表单的图片上传
  $page.addEventListener('change', function (e) {
    var f = e.target.closest('#reviewBind'); if (!f || e.target.type !== 'file') return;
    var file = e.target.files[0]; if (!file) return;
    compress(file, function (d) { f.__img = function () { return d; }; f.querySelector('#up span').innerHTML = '<img src="' + d + '" alt="" />点击更换'; });
  });

  // 后台改动（另一个标签页）实时同步
  LSL.onChange(function (src) { if (src === 'remote' && !document.querySelector('.mask')) { var y = $page.scrollTop; render({ quiet: true }); $page.scrollTop = y; } });

  /* ---------- 启动 ---------- */
  // 正式版：页面左侧说明去掉演示验证码
  if (LSL.API) Array.prototype.forEach.call(document.querySelectorAll('.demo-only'), function (el) { el.remove(); });
  LSLFX.setShape('dot');
  if (LSL.ready) LSL.ready.then(function () { render(); }); else render();
})();
