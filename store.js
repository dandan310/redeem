/* 麓商联商户积分系统 · 共用数据层（v7）
 * 商户端（index.html）与运营后台（admin.html）共用。
 * 演示版数据保存在浏览器 localStorage，键名 lsl-points-db-v7。
 * 正式版这些逻辑全部迁到服务端：验证码、会话、密码校验都必须在服务器上完成。
 */
(function (global) {
  'use strict';

  var DB_KEY = 'lsl-points-db-v7';
  var SESSION_KEY = 'lsl-session';          // 商户登录凭证
  var CUR_KEY = 'lsl-current-merchant';     // 当前选中的门店（一个手机号可绑定多家店）
  var DIST_KEY = 'lsl-current-district';    // 当前查看的商圈（已绑定门店固定为所属商圈，游客可切换）
  var ADMIN_KEY = 'lsl-admin-session';      // 后台登录凭证
  var SMS_KEY = 'lsl-sms';                  // 验证码发送记录（演示用）
  var DAY = 86400000;
  var SESSION_DAYS = 30;                    // 30 天免登录，每次打开自动续期
  var ADMIN_HOURS = 12;
  var DEMO_CODE = '1234';                   // 演示环境固定验证码
  // 正式版接口模式（config.js 配了 api）：本地只保留尚未接入接口的内容（Banner、权益、公益等），不写 localStorage
  var PERSIST = !(global.LSL_CONFIG && global.LSL_CONFIG.api);

  /* ---------- 三大板块与积分规则（第一年试行方案） ---------- */
  // 三大板块（名称固定）；各板块的说明、规则、上限、核验方式存在 db.content.rules，后台「内容管理 → 积分规则」可改
  var SECTIONS = [
    { key: 'donation', name: '公益捐赠值', en: 'GIVING', color: 'var(--sec-donation)' },
    { key: 'synergy', name: '商圈共生值', en: 'TOGETHER', color: 'var(--sec-synergy)' },
    { key: 'community', name: '社区参与值', en: 'NEIGHBOR', color: 'var(--sec-community)' }
  ];
  var FORMS = ['线上参与', '线下市集', '商学院课程', '社区活动'];
  // 活动分类（与积分板块分开选择）与参与对象；非商户 = 非麓之山湖商户的个人用户，积分记在个人账号下
  var TASK_CATS = ['公益活动', '商圈共创', '点评/体验任务'];
  // 活动分类固定对应积分板块：公益活动 → 公益捐赠值，商圈共创 → 商圈共生值，点评 / 体验任务 → 社区参与值
  var CAT_SECTION = { '公益活动': 'donation', '商圈共创': 'synergy', '点评/体验任务': 'community' };
  var AUDIENCES = { all: '两类均可', merchant: '仅商户', person: '仅非商户' };
  var LEVELS = [
    { min: 0, name: '新芽', en: 'SEED' }, { min: 200, name: '同行', en: 'RUNNER' }, { min: 500, name: '共建', en: 'BUILDER' },
    { min: 1000, name: '共生', en: 'PARTNER' }, { min: 2000, name: '灯塔', en: 'BEACON' }
  ];
  var REWARD_CATS = ['经营服务', '曝光推广', '活动福利'];
  // 入会申请：麓客商业与机构联合会（麓商友 365 元 / 年 · 麓商同行 1000 元 / 年），后台人工审核；会员在商户端只做身份标识
  var ACADEMY_QR = 'assets/lukeplus-qr.png';
  var ACADEMY_POSTER = 'assets/academy-poster.jpg'; // 商学院当月课程海报（含报名小程序码）
  var MEMBER_TYPES = ['麓商友成员', '麓商同行成员'];
  var MEMBER_DETAIL = 'assets/member-benefits.png';  // 会员权益长图（后台「入会介绍」可替换）
  var LEAD_STATUS = { 'new': '待审核', contacted: '已联系', approved: '已通过', invalid: '未通过' };
  // 首页统计数据：系统自动统计的口径（商户端数字下方会显示口径说明）
  var STAT_METRICS = {
    merchants: { name: '入驻商户数', note: '状态为正常的入驻门店' },
    activities: { name: '本月开放活动数', note: '当前开放报名的活动' },
    donation: { name: '公益项目已筹金额', note: '各公益项目已确认到账金额之和' },
    points: { name: '累计发放积分', note: '审核通过后发放的积分合计' },
    members: { name: '联合会会员数', note: '审核通过的麓商友 / 麓商同行成员门店' }
  };
  var LINKS = { tasks: '本月活动', charity: '公益参与', mall: '兑换页', join: '加入联合会', rules: '积分规则', contrib: '年度贡献值', about: '关于商联', memberDetail: '会员权益详情', data: '我的数据', academy: '商学院（麓客+小程序）', '': '不跳转' };
  // 首页 Banner 点击后的动作
  var BANNER_ACTIONS = { none: '无', image: '放大长图', link: '链接跳转' };
  var ADMIN_ROLES = { 'super': '超级管理员', ops: '运营人员' };

  /* ---------- 工具 ---------- */
  function uid(p) { return (p || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function now() { return Date.now(); }
  function monthLabel(ts) { var d = new Date(ts); return d.getFullYear() + '年' + (d.getMonth() + 1) + '月'; }
  function sameMonth(a, b) { var x = new Date(a), y = new Date(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth(); }
  function sectionOf(key) { for (var i = 0; i < SECTIONS.length; i++) if (SECTIONS[i].key === key) return SECTIONS[i]; return null; }
  function findIn(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function randStr(n, chars) { chars = chars || 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; var s = ''; for (var i = 0; i < n; i++) s += chars.charAt(Math.floor(Math.random() * chars.length)); return s; }

  /* SHA-256（演示用的同步实现；HTTP 直连 IP 时浏览器不提供 crypto.subtle）
   * 正式版密码在服务端用 bcrypt / argon2 存储，前端不做任何校验。 */
  function sha256(str) {
    var s = unescape(encodeURIComponent(str));
    var K = [], H = [], i, j, isPrime = function (n) { for (var f = 2; f * f <= n; f++) if (n % f === 0) return false; return true; };
    for (var c = 2, n = 0; n < 64; c++) if (isPrime(c)) { if (n < 8) H[n] = (Math.pow(c, 1 / 2) * 4294967296) | 0; K[n++] = (Math.pow(c, 1 / 3) * 4294967296) | 0; }
    var words = [], bitLen = s.length * 8;
    s += '\x80'; while (s.length % 64 - 56) s += '\x00';
    for (i = 0; i < s.length; i++) words[i >> 2] |= s.charCodeAt(i) << ((3 - i) % 4) * 8;
    words[words.length] = (bitLen / 4294967296) | 0; words[words.length] = bitLen | 0;
    var rotr = function (v, a) { return (v >>> a) | (v << (32 - a)); };
    for (j = 0; j < words.length;) {
      var w = words.slice(j, j += 16), old = H.slice(0, 8);
      for (i = 0; i < 64; i++) {
        var w15 = w[i - 15], w2 = w[i - 2], a = H[0], e = H[4];
        var t1 = H[7] + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & H[5]) ^ (~e & H[6])) + K[i] +
          (w[i] = i < 16 ? w[i] : (w[i - 16] + (rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10))) | 0);
        var t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & H[1]) ^ (a & H[2]) ^ (H[1] & H[2]));
        H = [(t1 + t2) | 0].concat(H); H[4] = (H[4] + t1) | 0; H.length = 8;
      }
      for (i = 0; i < 8; i++) H[i] = (H[i] + old[i]) | 0;
    }
    var out = ''; for (i = 0; i < 8; i++) for (j = 3; j + 1; j--) { var b = (H[i] >> (j * 8)) & 255; out += (b < 16 ? '0' : '') + b.toString(16); }
    return out;
  }
  function hashPw(pw, salt) { return sha256(salt + ':' + pw); }

  /* 演示配图：用 SVG 生成，避免依赖外部图片 */
  // Banner 演示配图：德劳内三角网 + 标题（1:1，文字在中间横条；首页高度在 16:7 ~ 1:1 之间自适应，只裁上下）
  function bannerArt(title, en, k) {
    var pal = [['#c39bd3', '#9fb8e6', '#8fd1c1', '#e8a7c8', '#b5c7f2', '#a4dccb'], ['#9fd0c6', '#f1c27d', '#b9a3e3', '#8db7e8', '#f0a6a6', '#c9e3a5'], ['#a7b8f0', '#d6a4e0', '#9ad9d0', '#f2c6a0', '#b7d4f7', '#cfa9e8'], ['#f0b7a6', '#c8b3ef', '#98cfe0', '#f3d38c', '#a9dcc0', '#e3a3c3']][k % 4];
    var W = 800, H = 800, cols = 8, rows = 8, pts = [], r, c, tri = '', n = 0;
    function rnd(i) { var x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); }
    for (r = 0; r <= rows; r++) for (c = 0; c <= cols; c++) {
      var edge = r === 0 || c === 0 || r === rows || c === cols;
      pts.push([c * W / cols + (edge ? 0 : (rnd(r * 31 + c) - .5) * 70), r * H / rows + (edge ? 0 : (rnd(r * 17 + c * 3) - .5) * 60)]);
    }
    function P(rr, cc) { return pts[rr * (cols + 1) + cc].join(','); }
    for (r = 0; r < rows; r++) for (c = 0; c < cols; c++) {
      var a = P(r, c), b = P(r, c + 1), d = P(r + 1, c), e = P(r + 1, c + 1), flip = (r + c) % 2;
      tri += '<path d="M' + (flip ? a + 'L' + b + 'L' + e : a + 'L' + b + 'L' + d) + 'Z" fill="' + pal[n++ % 6] + '"/>';
      tri += '<path d="M' + (flip ? a + 'L' + e + 'L' + d : b + 'L' + e + 'L' + d) + 'Z" fill="' + pal[(n++ + 3) % 6] + '"/>';
    }
    var s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800"><defs><pattern id="dt" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.1" fill="#fff" fill-opacity=".45"/></pattern></defs>' +
      '<rect width="800" height="800" fill="#eceee9"/><g transform="translate(300 0) scale(.625 1)">' + tri + '</g><rect x="300" width="500" height="800" fill="url(#dt)"/>' +
      '<text x="44" y="394" font-family="PingFang SC,Microsoft YaHei,sans-serif" font-size="62" font-weight="700" fill="#111">' + title + '</text>' +
      '<text x="48" y="444" font-family="Helvetica,Arial,sans-serif" font-size="24" letter-spacing="1" fill="#111">' + en + '</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
  }
  // 面向非商户个人用户的演示活动
  function personTasks() {
    return [
      { id: 't10', cat: '点评/体验任务', audience: 'person', title: '湖畔餐厅体验点评', section: 'community', form: '线上参与', districts: ['d1'], points: 15, pointsText: '15 分 / 篇', verify: '点评截图',
        desc: '到 CPI 商圈任一合作餐厅消费后，在点评平台发布真实体验。', signup: '无需报名', join: '到店消费并发布 50 字以上图文点评', finish: '上传点评截图申报，核验通过计分' },
      { id: 't11', cat: '点评/体验任务', audience: 'person', title: '麓坊中心新店体验官', section: 'community', form: '线下市集', districts: ['d2'], points: 20, pointsText: '20 分 / 次', verify: '体验问卷 + 现场照片',
        desc: '体验麓坊中心新开业门店，帮助商户改进服务。', signup: '在本页申报意向，工作人员确认体验名额', join: '到店体验并填写体验问卷', finish: '提交问卷与现场照片，核验通过计分' }
    ];
  }
  // 权益同活动一样有参与对象（两类均可 / 仅商户 / 仅非商户）
  function extraRewards() {
    return [
      { id: 'r5', name: '寻麓书馆 50 元抵扣券', desc: '寻麓书馆消费满 100 元可用', audience: 'all', cost: 80, stock: 30, category: '活动福利', cond: '每次限用 1 张', valid: '兑换后 60 天内使用' }
    ];
  }
  // 关于商联 · 轮值商户（后台「内容管理 → 轮值商户」设置）
  function defaultRotation() {
    return [
      { id: 'rt1', merchantId: 'm1', name: '', period: '2026 年 12 月', intro: '本月轮值：负责商户例会召集与湖畔市集协调，有建议可直接找店长林晓。', active: true },
      { id: 'rt2', merchantId: 'm3', name: '', period: '2027 年 1 月', intro: '下期轮值：将牵头组织新春社区运动会。', active: true }
    ];
  }
  function defaultBanners() {
    return [
      { id: 'bn1', title: '麓商联会员权益', image: bannerArt('麓商联会员权益', 'GROW WITH CONNECT', 0), action: 'image', longImage: 'assets/member-benefits.png', link: '', active: true },
      { id: 'bn2', title: '会员与非会员', image: bannerArt('成为联合会成员', 'JOIN US · 会员与非会员', 1), action: 'link', longImage: '', link: 'join', active: true },
      { id: 'bn3', title: '我的年度贡献值', image: bannerArt('我的年度贡献值', 'ANNUAL CONTRIBUTION', 2), action: 'link', longImage: '', link: 'contrib', active: true },
      { id: 'bn4', title: '三大板块 · 怎么积分', image: bannerArt('三大板块怎么积分', 'HOW TO EARN POINTS', 3), action: 'link', longImage: '', link: 'rules', active: true }
    ];
  }

  function scene(kind, title) {
    var svg = {
      lake: '<rect width="800" height="450" fill="#9fc6d6"/><circle cx="620" cy="110" r="54" fill="#f6d27a"/><path d="M0 250 L140 160 L260 230 L380 140 L520 240 L640 170 L800 250 V450 H0Z" fill="#6f8f6a"/><path d="M0 300 H800 V450 H0Z" fill="#5a93ad"/><path d="M60 330 H300 M420 360 H700 M160 400 H520" stroke="#cfe6ee" stroke-width="6" stroke-linecap="round"/>',
      market: '<rect width="800" height="450" fill="#f2e6cf"/><path d="M60 170 L180 110 L300 170Z M300 170 L420 110 L540 170Z M540 170 L660 110 L780 170Z" fill="#e2683c"/><path d="M60 170 H780 V200 H60Z" fill="#c74f2a"/><rect x="80" y="200" width="200" height="140" fill="#fff7e6"/><rect x="320" y="200" width="200" height="140" fill="#fff7e6"/><rect x="560" y="200" width="200" height="140" fill="#fff7e6"/><path d="M0 340 H800 V450 H0Z" fill="#8fb07a"/><circle cx="180" cy="270" r="26" fill="#f2b84b"/><circle cx="420" cy="270" r="26" fill="#7fb8c9"/><circle cx="660" cy="270" r="26" fill="#d9776a"/>',
      class: '<rect width="800" height="450" fill="#e8e3f3"/><rect x="120" y="70" width="560" height="220" rx="10" fill="#3d3a5c"/><path d="M170 130 H460 M170 170 H560 M170 210 H400" stroke="#f3efe2" stroke-width="10" stroke-linecap="round"/><circle cx="220" cy="360" r="34" fill="#f2b84b"/><circle cx="330" cy="370" r="34" fill="#7fb8c9"/><circle cx="440" cy="360" r="34" fill="#d9776a"/><circle cx="550" cy="370" r="34" fill="#8fb07a"/><path d="M0 410 H800 V450 H0Z" fill="#c9c1de"/>',
      run: '<rect width="800" height="450" fill="#dfeccb"/><path d="M0 300 C200 240 400 360 800 280 V450 H0Z" fill="#9cc56b"/><path d="M0 340 C240 300 460 400 800 330" stroke="#f7f1e1" stroke-width="22" fill="none"/><circle cx="130" cy="120" r="46" fill="#f6d27a"/><g fill="#3a5a40"><circle cx="560" cy="170" r="60"/><circle cx="640" cy="190" r="50"/><rect x="590" y="210" width="16" height="80"/></g>'
    }[kind] || '';
    var s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450">' + svg + '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
  }

  /* ---------- 初始演示数据 ---------- */
  function seed() {
    var t = now();
    var ago = function (d, h) { return t - d * DAY - (h || 0) * 3600000; };
    var later = function (d, h) { var x = new Date(t + d * DAY); x.setHours(h || 14, 0, 0, 0); return x.getTime(); };

    // 商圈：后台「商圈管理」维护；门店只属于一个商圈（districts 数组只放一个），活动按商圈建立且可多选（不选商圈 = 全域活动）
    var districts = [
      { id: 'd1', name: 'CPI', desc: '', order: 1, active: true },
      { id: 'd2', name: '麓坊中心', desc: '', order: 2, active: true }
    ];

    var merchants = [
      ['m1', '湖畔手冲咖啡', '餐饮 · 咖啡', '林晓', 'A-102', ['d1'], '麓商友成员'], ['m2', '麓野烘焙', '餐饮 · 烘焙', '周野', 'A-108', ['d1'], ''],
      ['m3', '跃动瑜伽馆', '运动 · 健身', '许妍', 'B-201', ['d2'], '麓商同行成员'], ['m4', '水岸花事', '零售 · 花艺', '陈默', 'A-115', ['d1'], ''],
      ['m5', '小麓书房', '文化 · 书店', '何川', 'C-003', ['d2'], ''], ['m6', '湖光骑行社', '运动 · 户外', '吴越', 'B-012', ['d2'], '']
    ].map(function (x, i) {
      return { id: x[0], name: x[1], category: x[2], contact: x[3], unit: x[4], code: 'LH00' + (i + 1), bindCode: String(2601 + i), districts: x[5], memberType: x[6],
        status: 'active', points: 0, sections: { donation: 0, synergy: 0, community: 0 }, donationCarry: 0, createdAt: ago(300 - i * 20) };
    });

    // 商户用户（手机号即账号）与门店成员关系
    var users = [], members = [];
    function addUser(phone, name, mid, role, status, d) {
      var u = { id: 'u' + (users.length + 1), phone: phone, name: name, createdAt: ago(d || 100), lastLoginAt: ago(Math.min(d || 100, 3)) };
      users.push(u);
      if (mid) members.push({ id: 'mb' + (members.length + 1), userId: u.id, merchantId: mid, role: role, status: status || 'active', note: '', photo: '', createdAt: ago(d || 100) });
      return u;
    }
    addUser('13800000001', '林晓', 'm1', 'owner'); addUser('13800000011', '小周（店员）', 'm1', 'staff', 'active', 40);
    addUser('13800000002', '周野', 'm2', 'owner'); addUser('13800000003', '许妍', 'm3', 'owner');
    addUser('13800000004', '陈默', 'm4', 'owner'); addUser('13800000005', '何川', 'm5', 'owner'); addUser('13800000006', '吴越', 'm6', 'owner');
    // 非商户个人用户：积分记在个人账号（kind: 'person'）下
    merchants.push({ id: 'p1', kind: 'person', name: '陈小麓', category: '非麓之山湖商户', contact: '陈小麓', unit: '', code: 'P1001', bindCode: '', districts: [], memberType: '',
      status: 'active', points: 0, sections: { donation: 0, synergy: 0, community: 0 }, donationCarry: 0, createdAt: ago(30) });
    addUser('13900000002', '陈小麓', 'p1', 'owner', 'active', 30);
    var pend = addUser('13900000009', '阿南', null, null, null, 1);
    members.push({ id: 'mb' + (members.length + 1), userId: pend.id, merchantId: 'm5', role: 'staff', status: 'pending', note: '新来的店员，负责周末班', photo: '', createdAt: ago(0, 6) });

    // 本月活动：districts 为空 = 全域活动；signup / join / finish 写清报名、参与、完成要求
    var tasks = [
      { id: 't2', cat: '公益活动', audience: 'merchant', title: '社区旧衣物资收捐点', section: 'community', form: '社区活动', districts: [], points: 40, pointsText: '40 分 / 月', verify: '负责人确认 + 现场照片',
        desc: '门店设置旧衣物资收捐点，满一个月由社区负责人确认。', signup: '联系社区负责人领取收捐箱', join: '门店内摆放收捐箱，每周交接一次物资', finish: '连续设置满 1 个月，负责人确认后计分' },
      { id: 't3', cat: '点评/体验任务', audience: 'all', title: '商圈消费体验问卷', section: 'synergy', form: '线上参与', districts: ['d1'], points: 20, pointsText: '20 分 / 份', verify: '系统记录',
        desc: 'CPI 商圈本季度消费体验问卷。', signup: '无需报名', join: '在线填写问卷，约 8 分钟', finish: '提交有效问卷后申报，核验通过计分' },
      { id: 't4', cat: '商圈共创', audience: 'merchant', title: '重点调研 · 夜间经济访谈', section: 'synergy', form: '线上参与', districts: ['d2'], points: 60, pointsText: '30–100 分', verify: '项目确认',
        desc: '麓坊中心夜间经营情况深度访谈。', signup: '在本页申报意向，工作人员联系约时间', join: '参加 45 分钟访谈', finish: '访谈完成，按调研深度确认 30–100 分' },
      { id: 't6', cat: '商圈共创', audience: 'merchant', title: '周末湖畔市集 · 联合摆摊', section: 'synergy', form: '线下市集', districts: ['d1'], points: 50, pointsText: '50 分 / 场', verify: '现场签到 + 项目确认',
        desc: '周六 CPI 湖畔草坪联合市集。', signup: '联系活动运营报名，确认摊位', join: '周六 10:00–18:00 出摊', finish: '完成整场出摊并现场签到后计分' },
      { id: 't7', cat: '公益活动', audience: 'all', title: '社区议事会 · 街区公共空间', section: 'community', form: '社区活动', districts: [], points: 20, pointsText: '20 分 / 次', verify: '活动签到',
        desc: '月度社区议事，讨论街区外摆与公共空间。', signup: '无需报名，现场签到', join: '每月最后一个周三 19:00', finish: '全程参会并签到后计分' },
      { id: 't8', cat: '公益活动', audience: 'all', title: '湖岸净滩志愿行动', section: 'community', form: '社区活动', districts: ['d2'], points: 30, pointsText: '30 分 / 次', verify: '活动签到 + 现场照片',
        desc: '麓坊中心湖岸净滩志愿服务。', signup: '联系活动运营报名', join: '周日早 8 点集合，2 小时', finish: '完成服务并签到、上传现场照片后计分' },
      { id: 't9', cat: '商圈共创', audience: 'merchant', title: '商学院分享嘉宾招募', section: 'synergy', form: '商学院课程', districts: [], points: 100, pointsText: '100 分', verify: '项目确认',
        desc: '分享你的经营经验，担任一期商学院分享嘉宾。', signup: '申报意向，商学院负责人联系确认', join: '准备并完成一期 30 分钟分享', finish: '分享完成，项目确认后计分' }
    ].concat(personTasks()).map(function (x) { x.section = CAT_SECTION[x.cat] || x.section; x.active = true; x.createdAt = ago(9); return x; });

    // 兑换权益：只保留能实际交付的；写清兑换条件与有效期
    var rewards = [
      { id: 'r1', audience: 'merchant', name: '商学院课程席位', desc: '麓客+ 商学院任选一节课程 1 个席位', cost: 150, stock: 10, category: '经营服务', cond: '每店每季度限兑 2 次', valid: '兑换后 90 天内使用' },
      { id: 'r2', audience: 'merchant', name: '门店拍摄剪辑服务', desc: '专业团队上门拍摄，交付 1 条 60 秒短视频 + 10 张精修', cost: 400, stock: 3, category: '经营服务', cond: '需提前 14 天预约档期', valid: '兑换后 60 天内完成拍摄' },
      { id: 'r3', audience: 'merchant', name: '点评达人探店', desc: '邀请 1 位本地点评达人到店探店并发布笔记', cost: 300, stock: 4, category: '曝光推广', cond: '门店需正常营业满 3 个月', valid: '兑换后 60 天内安排' }
    ].concat(extraRewards()).map(function (x) { x.active = true; x.createdAt = ago(9); return x; });

    // 公益项目（参考腾讯公益）：商户选择项目参与，捐赠后上传凭证申报，审核通过发放公益捐赠值
    var charity = [
      { id: 'cp1', title: '冬日温暖捐', org: '麓湖社区发展基金会', summary: '为社区困难家庭送去过冬物资', desc: '为社区内的独居老人与困难家庭筹集棉被、取暖器等过冬物资，由基金会统一采购、志愿者入户发放。',
        guide: '通过麓湖社区发展基金会官方渠道捐赠（备注门店名称），保存到账截图或捐赠证书后，在本页上传申报。', target: 50000, raised: 32600, donors: 41, image: scene('lake') },
      { id: 'cp2', title: '社区图书角共建', org: '麓湖社区发展基金会', summary: '在社区公共空间设立 10 个图书角', desc: '在社区活动中心、湖畔步道等公共空间设立 10 个开放图书角，接受图书与书架捐赠，物资按确认价值折算。',
        guide: '捐款或捐赠图书 / 书架均可。物资捐赠由工作人员确认价值后折算计分。', target: 30000, raised: 9800, donors: 17, image: scene('class') },
      { id: 'cp3', title: '湖岸生态守护', org: '麓湖社区发展基金会', summary: '湖岸植被修复与净滩行动', desc: '支持湖岸植被修复与每月净滩行动所需的工具、物资与专业指导。',
        guide: '通过基金会官方渠道捐赠后上传凭证；也可报名「湖岸净滩志愿行动」参与。', target: 20000, raised: 4300, donors: 9, image: scene('run') }
    ].map(function (x, i) { x.active = true; x.order = i + 1; x.createdAt = ago(20 - i); return x; });

    var staff = [
      { id: 's1', name: '陈晨', title: '商户服务经理', duties: '商户入驻、门店绑定、积分申报问题', phone: '028-6000-0101', wechat: 'lsl_chenchen', color: '#e8501f' },
      { id: 's2', name: '刘洋', title: '活动运营', duties: '活动报名、湖畔市集、社区议事', phone: '028-6000-0102', wechat: 'lsl_liuyang', color: '#5f7d14' },
      { id: 's3', name: '孙悦', title: '公益项目专员', duties: '基金会捐赠、公益票据、收捐点', phone: '028-6000-0103', wechat: 'lsl_sunyue', color: '#1597a6' },
      { id: 's4', name: '王磊', title: '商学院负责人', duties: '课程安排、到场名单与发分', phone: '028-6000-0104', wechat: 'lsl_wanglei', color: '#7a4fb3' },
      { id: 's5', name: '赵敏', title: '权益履约', duties: '积分兑换、拍摄与探店排期', phone: '028-6000-0105', wechat: 'lsl_zhaomin', color: '#c48a1c' }
    ].map(function (x, i) { x.visible = true; x.order = i + 1; x.photo = ''; return x; });

    // 商学院：课程在麓客+小程序报名；后台按到场名单发分
    var academy = {
      link: '#小程序://麓客+/ylk9ZK9DSML1QaC',
      poster: ACADEMY_POSTER, // 点击「商学院」直接弹出海报
      qr: ACADEMY_QR,  // 麓客+小程序码：微信内长按识别直接打开（无海报时使用）
      courses: [
        { id: 'ac1', title: '小店私域与会员运营', teacher: '许妍', start: later(3, 14), place: '麓坊中心 2F 多功能厅', points: 30, desc: '会员分层、社群欢迎语、复购活动设计。', awarded: [] },
        { id: 'ac2', title: '用手机拍出门店质感', teacher: '周舟', start: later(10, 15), place: '湖畔草坪 · 户外', points: 30, desc: '光线、构图、修图三步。', awarded: [] },
        { id: 'ac0', title: '门店陈列与橱窗', teacher: '周舟', start: ago(12, -15), place: '小麓书房', points: 30, desc: '实地走访门店，给出改造前后对比。', awarded: ['m1', 'm3', 'm5'] }
      ].map(function (c) { c.active = true; return c; })
    };

    var friends = [
      ['lululemon', 'SPORTSWEAR'], ['DJI 大疆', 'CONTENT'], ['迪卡侬', 'CO-BRAND'], ['Brompton', 'VENUE'],
      ['蔚来', 'SPONSOR'], ['卡士酸奶', 'SPONSOR'], ['昆仑山矿泉水', 'SPONSOR'], ['农夫山泉', 'SPONSOR'],
      ['复利活动医学中心', 'PARTNER'], ['华西天府医院', 'PARTNER'], ['BlackRoll', 'GEAR'], ['ZEEKR 极氪汽车', 'CO-BRAND'],
      ['理想汽车', 'SPONSOR'], ['查普艺设艺', 'CONTENT'], ['Luxe Land', 'ECOSYSTEM'], ['AURA 光氧健身', 'VENUE'],
      ['安泊酒店', 'VENUE'], ['SIGMA 适马相机', 'GEAR'], ['泛海水上俱乐部', 'PARTNER'], ['萤游文旅', 'ECOSYSTEM']
    ].map(function (x, i) { return { id: 'f' + (i + 1), name: x[0], tag: x[1] }; });

    var db = {
      version: 7,
      districts: districts,
      merchants: merchants, users: users, members: members, sessions: [],
      tasks: tasks, rewards: rewards, charity: charity, claims: [], ledger: [], orders: [], leads: [],
      applications: [
        { id: 'a1', name: '湖畔精酿小馆', category: '餐饮 · 酒馆', contact: '赵一舟', phone: '13100008807', unit: 'B-110', districts: ['d1'], userId: '', status: 'pending', createdAt: ago(1, 3) }
      ],
      staff: staff,
      academy: academy,
      content: {
        banners: defaultBanners(),
        rotation: defaultRotation(),
        stats: [
          { id: 'st1', label: '入驻商户', mode: 'auto', metric: 'merchants', value: '', unit: '家', note: '', link: 'about' },
          { id: 'st2', label: '公益已筹', mode: 'auto', metric: 'donation', value: '', unit: '元', note: '', link: 'charity' },
          { id: 'st3', label: '本月活动', mode: 'auto', metric: 'activities', value: '', unit: '场', note: '', link: 'tasks' }
        ],
        // 三大板块规则：confirmed 为 false 时，商户端提示「试行分值，以最终确认规则为准」
        rules: {
          confirmed: false,
          donation: { what: '通过麓湖社区发展基金会等指定公益渠道完成的捐赠', brief: '每捐赠 100 元计 10 分',
            rules: ['每捐赠 100 元计 10 分', '最低统计单位 100 元，不足部分年度内累计', '物资 / 服务捐赠按确认价值每 100 元计 10 分', '同一笔捐赠只计一个账户，退款同步撤回'],
            cap: '待确认', verify: '基金会到账记录、捐赠证书或公益票据' },
          synergy: { what: '参与调研、商学院、商圈共创及联合活动', brief: '问卷 20 分起，商学院到场 30 分',
            rules: ['有效问卷每份 20 分，重点调研 30–100 分', '商学院到场 30 分，完成系列课程 +50 分', '担任分享嘉宾 100 分', '报名不计分，完成后发放'],
            cap: '待确认', verify: '系统记录、现场签到及项目确认' },
          community: { what: '参加社区活动、社区议事、志愿服务和社区共建项目', brief: '按活动要求完成计分',
            rules: ['按活动要求完成计分', '共建项目（收捐点、物资支持）按负责人确认计分', '仅作参与记录，不作考核'],
            cap: '待确认', verify: '活动签到、现场照片及负责人确认' }
        },
        // 入会：首页圆圈入口进入；会员简介待提供
        join: {
          title: '麓客商业与机构联合会',
          intro: '（会员简介待提供）麓客商业与机构联合会连接麓湖的商户、品牌与机构，一起做生意、做公益、做社区。',
          nonMember: ['登录并绑定门店后即可查看积分', '参与活动、公益项目并申报积分', '用积分兑换经营与曝光权益'],
          member: ['包含非会员的全部功能', '麓商友 / 麓商同行成员身份标识', '麓湖一日游、展览票、商学院课程等会员权益'],
          detailImage: MEMBER_DETAIL
        },
        friends: friends,
        follow: {
          title: '期待你的加入',
          items: [
            { id: 'q1', name: '小红书', handle: '', image: '' },
            { id: 'q2', name: '微信公众号', handle: '', image: '' },
            { id: 'q3', name: '小助理', handle: '', image: '' }
          ]
        },
        about: {
          intro: '麓商联是麓湖商户的共同体：把商户、社区和公益连在一起。在这里，每一次参与都被记录，每一份贡献都有回报。',
          mission: '让在麓湖开店的人，彼此认识、互相帮忙、一起变好。'
        },
        topics: [
          { id: 'tp1', name: '入驻与门店绑定', staffId: 's1' }, { id: 'tp2', name: '积分申报与审核', staffId: 's1' },
          { id: 'tp3', name: '活动报名 / 市集', staffId: 's2' }, { id: 'tp4', name: '公益捐赠与票据', staffId: 's3' },
          { id: 'tp5', name: '商学院课程', staffId: 's4' }, { id: 'tp6', name: '积分兑换与履约', staffId: 's5' }
        ]
      },
      admins: [],
      adminLogs: []
    };

    // 后台账号（演示）：超级管理员 admin / admin123，运营 yunying / lsl2026
    [['ad1', 'admin', '系统管理员', '13700000000', 'super', 'admin123'], ['ad2', 'yunying', '李运营', '13700000001', 'ops', 'lsl2026'], ['ad3', 'shenhe', '赵审核', '13700000002', 'ops', 'lsl2026']]
      .forEach(function (a, i) {
        var salt = randStr(12);
        db.admins.push({ id: a[0], username: a[1], name: a[2], phone: a[3], role: a[4], salt: salt, pwHash: hashPw(a[5], salt), status: 'active', mustChange: false, createdAt: ago(60 - i), lastLoginAt: i ? ago(i) : 0 });
      });

    // 历史流水
    var hist = [
      ['m1', 'donation', 80, '公益 · 冬日温暖捐 800 元', 120], ['m1', 'synergy', 30, '商学院到场 · 门店陈列与橱窗', 12], ['m1', 'synergy', 50, '完成系列课程', 40],
      ['m1', 'community', 40, '社区收捐点 · 10 月', 20], ['m1', 'synergy', 20, '商圈问卷', 4], ['m1', 'community', 30, '湖岸净滩志愿行动', 2], ['m1', 'donation', 100, '公益 · 社区图书角共建 1000 元', 6],
      ['m2', 'donation', 50, '公益 · 冬日温暖捐 500 元', 90], ['m2', 'synergy', 50, '湖畔市集联合摆摊', 30], ['m2', 'synergy', 50, '湖畔市集联合摆摊', 6], ['m2', 'community', 20, '社区议事会', 3],
      ['m3', 'donation', 200, '公益 · 湖岸生态守护 2000 元', 150], ['m3', 'synergy', 100, '商学院分享嘉宾', 80], ['m3', 'synergy', 80, '重点调研 · 运动社群', 50],
      ['m3', 'community', 30, '湖岸净滩志愿行动', 35], ['m3', 'community', 40, '社区收捐点 · 10 月', 18], ['m3', 'synergy', 30, '商学院到场 · 门店陈列与橱窗', 12], ['m3', 'community', 30, '社区跑团领跑', 1],
      ['p1', 'community', 15, '湖畔餐厅体验点评', 9], ['p1', 'community', 30, '湖岸净滩志愿行动', 35], ['p1', 'donation', 20, '公益 · 冬日温暖捐 200 元', 20],
      ['m4', 'synergy', 20, '商圈问卷', 70], ['m4', 'community', 20, '社区议事会', 8],
      ['m5', 'donation', 30, '图书捐赠（确认价值 300 元）', 100], ['m5', 'synergy', 30, '商学院到场 · 门店陈列与橱窗', 12], ['m5', 'community', 20, '社区读书会', 7],
      ['m6', 'donation', 60, '公益 · 冬日温暖捐 600 元', 200], ['m6', 'synergy', 60, '重点调研 · 骑行路线', 110], ['m6', 'community', 30, '湖岸净滩志愿行动', 35], ['m6', 'synergy', 50, '湖畔市集联合摆摊', 2]
    ];
    hist.forEach(function (h) { grant(db, h[0], h[1], h[2], h[3], ago(h[4], 2)); });
    [['m1', 'r1', 25, '已完成'], ['m3', 'r3', 12, '处理中'], ['m6', 'r1', 1, '待处理']].forEach(function (o) { redeemInto(db, o[0], o[1], '', ago(o[2], 1), o[3]); });

    db.claims.push(
      { id: 'c1', merchantId: 'm2', userId: 'u3', projectId: 'cp1', section: 'donation', title: '公益 · 冬日温暖捐', amount: 650, points: 60, note: '基金会小程序转账，附到账截图。', image: '', status: 'pending', createdAt: ago(0, 4) },
      { id: 'c2', merchantId: 'm4', userId: 'u5', taskId: 't6', section: 'synergy', title: '周末湖畔市集 · 联合摆摊', points: 50, note: '本月第一周市集全天出摊。', image: '', status: 'pending', createdAt: ago(1, 2) },
      { id: 'c3', merchantId: 'm1', userId: 'u1', taskId: 't3', section: 'synergy', title: '商圈消费体验问卷', points: 20, note: '已在线填写。', image: '', status: 'pending', createdAt: ago(0, 1) }
    );
    db.leads.push(
      { id: 'ld1', name: '王先生', company: '山野咖啡烘焙', phone: '13612345678', type: '麓商友成员', status: 'new', note: '', createdAt: ago(0, 3) },
      { id: 'ld2', name: '许妍', company: '跃动瑜伽馆', phone: '13800000003', type: '麓商同行成员', status: 'approved', note: '已通过，门店已标记会员', createdAt: ago(20) }
    );
    return db;
  }

  /* ---------- 核心规则 ---------- */
  // 发放积分：同时更新可用积分、板块分项（年度贡献 = 分项之和），并写入流水
  // 个人账号（非麓之山湖商户）：与门店共用积分账户结构，kind 为 'person'
  function isPerson(m) { return !!(m && m.kind === 'person'); }
  // 活动的参与对象：all 两类均可、merchant 仅商户、person 仅非商户；未登录（acct 为空）时都可浏览
  function audienceOk(item, acct) {
    var a = (item && item.audience) || 'all';
    if (a === 'all' || !acct) return true;
    return a === (isPerson(acct) ? 'person' : 'merchant');
  }
  function grant(db, merchantId, section, pts, title, ts, refId) {
    var m = findIn(db.merchants, merchantId);
    if (!m || !pts) return null;
    m.points += pts;
    m.sections[section] = (m.sections[section] || 0) + pts;
    var row = { id: uid('l'), merchantId: merchantId, type: 'earn', section: section, points: pts, title: title, createdAt: ts || now(), refId: refId || '' };
    db.ledger.push(row);
    return row;
  }
  function redeemInto(db, merchantId, rewardId, userId, ts, status) {
    var m = findIn(db.merchants, merchantId), r = findIn(db.rewards, rewardId);
    if (!m || !r) return { ok: false, msg: '数据不存在' };
    if (!r.active) return { ok: false, msg: '该权益已下架' };
    if (r.stock <= 0) return { ok: false, msg: '库存不足' };
    if (!audienceOk(r, m)) return { ok: false, msg: '该权益' + AUDIENCES[r.audience] + '兑换' };
    if (m.points < r.cost) return { ok: false, msg: '可用积分不足，还差 ' + (r.cost - m.points) + ' 分' };
    m.points -= r.cost; // 只扣可用积分，年度贡献值不扣减
    r.stock -= 1;
    var order = { id: uid('o'), no: 'DH' + String(ts || now()).slice(-8), merchantId: merchantId, userId: userId || '', rewardId: rewardId, name: r.name, cost: r.cost, status: status || '待处理', createdAt: ts || now() };
    db.orders.push(order);
    db.ledger.push({ id: uid('l'), merchantId: merchantId, type: 'spend', section: '', points: -r.cost, title: '兑换 · ' + r.name, createdAt: ts || now(), refId: order.id });
    return { ok: true, order: order };
  }

  /* ---------- 存储 ---------- */
  var cache = null;
  var listeners = [];
  // 兼容已存的 v7 数据：门店商圈只保留一个；会员类型改名；商学院补默认小程序码；补轮值商户
  function migrate(db) {
    (db.merchants || []).concat(db.applications || []).forEach(function (x) { if (x.districts && x.districts.length > 1) x.districts = x.districts.slice(0, 1); });
    var REN = { '麓伴成员': '麓商友成员', '麓友成员': '麓商同行成员', '麓荟成员': '麓商同行成员' };
    (db.merchants || []).forEach(function (m) { if (REN[m.memberType]) m.memberType = REN[m.memberType]; });
    (db.leads || []).forEach(function (l) { if (REN[l.type]) l.type = REN[l.type]; });
    var j = db.content && db.content.join;
    if (j && j.member) j.member = j.member.filter(function (x) { return x !== '更多会员权益待公布'; }).map(function (x) { return String(x).replace(/麓伴 \/ 麓[友荟]/g, '麓商友 / 麓商同行'); });
    if (j && j.detailImage === undefined) j.detailImage = MEMBER_DETAIL;
    if (db.content && !db.content.rotation) db.content.rotation = defaultRotation();
    // 活动分类 / 参与对象：旧活动按板块推断分类，默认仅商户；补充面向个人的演示活动与权益
    (db.tasks || []).forEach(function (t) { if (!t.cat) t.cat = t.section === 'synergy' ? '商圈共创' : '公益活动'; if (!t.audience) t.audience = 'merchant'; });
    if (db.tasks && !db.tasks.some(function (t) { return t.audience !== 'merchant'; })) personTasks().forEach(function (t) { t.active = true; t.createdAt = now(); db.tasks.push(t); });
    (db.tasks || []).forEach(function (t) { if (CAT_SECTION[t.cat]) t.section = CAT_SECTION[t.cat]; });  // 板块跟随分类
    // 权益参与对象：旧权益默认仅商户（演示用的书馆抵扣券设为两类均可）
    if (db.rewards && !db.rewards.some(function (r) { return r.audience; })) db.rewards.forEach(function (r) { r.audience = r.id === 'r5' ? 'all' : 'merchant'; });
    (db.rewards || []).forEach(function (r) { if (!r.audience) r.audience = 'merchant'; });
    if (db.academy && db.academy.qr === undefined) db.academy.qr = ACADEMY_QR;
    if (db.academy && db.academy.poster === undefined) db.academy.poster = ACADEMY_POSTER;
    // 首页轮播图 → 首页 Banner
    var ct = db.content;
    if (ct && ct.banners) {
      var fresh = {}; defaultBanners().forEach(function (b) { fresh[b.id] = b.image; });
      ct.banners.forEach(function (b) { if (fresh[b.id] && /viewBox%3D%220%200%20800%20(350|600)%22/.test(b.image || '')) b.image = fresh[b.id]; });
    }
    if (ct && !ct.banners) {
      ct.banners = defaultBanners().concat((ct.carousel || []).map(function (s) { return { id: s.id, title: s.title, image: s.image, action: s.link ? 'link' : 'none', longImage: '', link: s.link || '', active: true }; }));
      delete ct.carousel;
    }
  }
  function load() {
    if (cache) return cache;
    if (!PERSIST) return (cache = seed());
    try { var raw = localStorage.getItem(DB_KEY); if (raw) { cache = JSON.parse(raw); migrate(cache); return cache; } } catch (e) { /* ignore */ }
    cache = seed(); save(true); return cache;
  }
  function save(silent) {
    if (PERSIST) try { localStorage.setItem(DB_KEY, JSON.stringify(cache)); } catch (e) { console.warn('保存失败（可能是图片过大）', e); return false; }
    if (!silent) listeners.forEach(function (fn) { fn('local'); });
    return true;
  }
  global.addEventListener && global.addEventListener('storage', function (e) {
    if (PERSIST && e.key === DB_KEY) { cache = null; listeners.forEach(function (fn) { fn('remote'); }); }
  });
  function ls(key, val) {
    try { if (val === undefined) return localStorage.getItem(key); if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) { return null; }
  }

  function level(total) {
    var cur = LEVELS[0], next = null;
    for (var i = 0; i < LEVELS.length; i++) if (total >= LEVELS[i].min) { cur = LEVELS[i]; next = LEVELS[i + 1] || null; }
    return { cur: cur, next: next, idx: LEVELS.indexOf(cur) };
  }
  function annual(m) { return (m.sections.donation || 0) + (m.sections.synergy || 0) + (m.sections.community || 0); }
  function adminLog(db, action) {
    var a = LSL.admin();
    db.adminLogs.unshift({ id: uid('lg'), adminId: a ? a.id : '', adminName: a ? a.name : '系统', action: action, createdAt: now() });
    if (db.adminLogs.length > 300) db.adminLogs.length = 300;
  }

  /* ---------- 对外 API ---------- */
  var LSL = {
    SECTIONS: SECTIONS, FORMS: FORMS, TASK_CATS: TASK_CATS, CAT_SECTION: CAT_SECTION, AUDIENCES: AUDIENCES, LEVELS: LEVELS, REWARD_CATS: REWARD_CATS, MEMBER_TYPES: MEMBER_TYPES, LEAD_STATUS: LEAD_STATUS,
    STAT_METRICS: STAT_METRICS, LINKS: LINKS, BANNER_ACTIONS: BANNER_ACTIONS, ADMIN_ROLES: ADMIN_ROLES, DEMO_CODE: DEMO_CODE,
    section: sectionOf, level: level, annual: annual, monthLabel: monthLabel, sameMonth: sameMonth, scene: scene, uid: uid,
    db: load, save: function () { return save(); },
    onChange: function (fn) { listeners.push(fn); },
    reset: function () { cache = seed(); save(); ls(SESSION_KEY, null); ls(CUR_KEY, null); ls(DIST_KEY, null); ls(ADMIN_KEY, null); return '已恢复初始演示数据'; },
    rules: function () { return load().content.rules; },

    /* ======== 商圈 ======== */
    districts: function () { return load().districts.filter(function (d) { return d.active; }).sort(function (a, b) { return a.order - b.order; }); },
    districtName: function (id) { var d = findIn(load().districts, id); return d ? d.name : ''; },
    // 可查看的商圈：已绑定门店 = 门店所属商圈（单个）；游客 / 未绑定 = 全部商圈，可切换
    myDistricts: function () {
      var c = LSL.current(), all = LSL.districts();
      if (!c || !c.merchant || isPerson(c.merchant)) return all;  // 游客 / 个人用户可在全部商圈间切换
      var mine = all.filter(function (d) { return (c.merchant.districts || []).indexOf(d.id) >= 0; });
      return mine.length ? mine : all;
    },
    currentDistrict: function () {
      var list = LSL.myDistricts(), id = ls(DIST_KEY);
      return list.filter(function (d) { return d.id === id; })[0] || list[0] || null;
    },
    setDistrict: function (id) { ls(DIST_KEY, id); },
    // 活动是否属于某商圈；districts 为空的是全域活动
    isGlobalTask: function (t) { return !t.districts || !t.districts.length; },
    find: function (list, id) { return findIn(load()[list], id); },

    monthEarned: function (mid) {
      var t = now();
      return load().ledger.filter(function (l) { return l.merchantId === mid && l.type === 'earn' && sameMonth(l.createdAt, t); }).reduce(function (s, l) { return s + l.points; }, 0);
    },
    ledgerOf: function (mid) { return load().ledger.filter(function (l) { return l.merchantId === mid; }).sort(function (a, b) { return b.createdAt - a.createdAt; }); },

    /* 首页统计数值：自动统计或后台手动填写 */
    statValue: function (st) {
      if (st.mode === 'manual') return st.value;
      var db = load(), t = now();
      var v = {
        merchants: function () { return db.merchants.filter(function (m) { return m.status === 'active' && !isPerson(m); }).length; },
        activities: function () { return db.tasks.filter(function (x) { return x.active; }).length; },
        donation: function () { return db.charity.reduce(function (s, p) { return s + (Number(p.raised) || 0); }, 0); },
        points: function () { return db.ledger.filter(function (l) { return l.type === 'earn'; }).reduce(function (s, l) { return s + l.points; }, 0); },
        members: function () { return db.merchants.filter(function (m) { return m.memberType; }).length; }
      }[st.metric];
      return v ? Number(v()).toLocaleString('en-US') : st.value;
    },
    // 统计口径说明：后台填写的优先，否则用系统自动统计的默认口径
    statNote: function (st) {
      if (st.note) return st.note;
      return st.mode === 'manual' ? '运营手动填写' : (STAT_METRICS[st.metric] || {}).note || '';
    },

    /* ======== 商户端：手机号 + 验证码登录 ======== */
    validPhone: function (p) { return /^1[3-9]\d{9}$/.test(String(p || '')); },
    sendCode: function (phone) {
      if (!LSL.validPhone(phone)) return { ok: false, msg: '请输入正确的手机号' };
      var rec = {}; try { rec = JSON.parse(ls(SMS_KEY) || '{}'); } catch (e) { rec = {}; }
      var r = rec[phone] || { last: 0, day: '', count: 0 };
      var today = new Date().toDateString();
      if (r.day !== today) { r.day = today; r.count = 0; }
      var wait = Math.ceil((r.last + 60000 - now()) / 1000);
      if (wait > 0) return { ok: false, wait: wait, msg: wait + ' 秒后可重新获取' };
      if (r.count >= 10) return { ok: false, msg: '今日获取次数已达上限' };
      r.last = now(); r.count++; rec[phone] = r; ls(SMS_KEY, JSON.stringify(rec));
      return { ok: true, wait: 60 }; // 正式版：服务端调用短信平台下发
    },
    login: function (phone, code) {
      if (!LSL.validPhone(phone)) return { ok: false, msg: '请输入正确的手机号' };
      if (String(code) !== DEMO_CODE) return { ok: false, msg: '验证码不正确' };
      var db = load(), isNew = false;
      var u = db.users.filter(function (x) { return x.phone === phone; })[0];
      if (!u) { u = { id: uid('u'), phone: phone, name: '', createdAt: now(), lastLoginAt: now() }; db.users.push(u); isNew = true; }
      u.lastLoginAt = now();
      var token = randStr(32);
      db.sessions.push({ token: token, userId: u.id, createdAt: now(), expiresAt: now() + SESSION_DAYS * DAY });
      ls(SESSION_KEY, token);
      var mb = LSL.membershipsOf(u.id).filter(function (x) { return x.status === 'active'; })[0];
      if (mb && !LSL.memberOk(u.id, ls(CUR_KEY))) ls(CUR_KEY, mb.merchantId);
      save();
      return { ok: true, user: u, isNew: isNew };
    },
    // 校验登录凭证；有效则自动续期 30 天
    me: function () {
      var token = ls(SESSION_KEY); if (!token) return null;
      var db = load();
      var s = db.sessions.filter(function (x) { return x.token === token; })[0];
      if (!s || s.expiresAt < now()) { ls(SESSION_KEY, null); return null; }
      var u = findIn(db.users, s.userId);
      if (!u) { ls(SESSION_KEY, null); return null; }
      if (s.expiresAt - now() < (SESSION_DAYS - 1) * DAY) { s.expiresAt = now() + SESSION_DAYS * DAY; save(true); }
      return u;
    },
    logout: function () {
      var token = ls(SESSION_KEY), db = load();
      db.sessions = db.sessions.filter(function (x) { return x.token !== token; });
      ls(SESSION_KEY, null); ls(CUR_KEY, null); save();
    },
    membershipsOf: function (userId) { return load().members.filter(function (x) { return x.userId === userId; }); },
    memberOk: function (userId, mid) { return load().members.some(function (x) { return x.userId === userId && x.merchantId === mid && x.status === 'active'; }); },
    // 当前门店：登录 + 有效成员关系
    current: function () {
      var u = LSL.me(); if (!u) return null;
      var mid = ls(CUR_KEY);
      if (!LSL.memberOk(u.id, mid)) {
        var mb = LSL.membershipsOf(u.id).filter(function (x) { return x.status === 'active'; })[0];
        mid = mb ? mb.merchantId : ''; ls(CUR_KEY, mid || null);
      }
      var m = mid && findIn(load().merchants, mid);
      if (!m) return { user: u, merchant: null, member: null };
      var member = load().members.filter(function (x) { return x.userId === u.id && x.merchantId === mid; })[0];
      return { user: u, merchant: m, member: member };
    },
    switchMerchant: function (mid) { ls(CUR_KEY, mid); },
    isPerson: isPerson,
    audienceOk: audienceOk,
    // 门店（不含个人账号）
    stores: function () { return load().merchants.filter(function (m) { return !isPerson(m); }); },
    persons: function () { return load().merchants.filter(isPerson); },
    // 注册时选择「非麓之山湖商户」：开通个人账号，积分记在个人名下（已有则直接切换过去）
    createPersonal: function () {
      var db = load(), u = LSL.me(); if (!u) return { ok: false, msg: '请先登录' };
      var has = db.members.filter(function (x) { return x.userId === u.id && x.status === 'active' && isPerson(findIn(db.merchants, x.merchantId)); })[0];
      if (has) { ls(CUR_KEY, has.merchantId); return { ok: true, merchant: findIn(db.merchants, has.merchantId), existed: true }; }
      var n = db.merchants.filter(isPerson).length;
      var m = { id: uid('p'), kind: 'person', name: u.name || ('用户' + u.phone.slice(-4)), category: '非麓之山湖商户', contact: u.name || '', unit: '', code: 'P' + (1001 + n), bindCode: '', districts: [], memberType: '',
        status: 'active', points: 0, sections: { donation: 0, synergy: 0, community: 0 }, donationCarry: 0, createdAt: now() };
      db.merchants.push(m);
      db.members.push({ id: uid('mb'), userId: u.id, merchantId: m.id, role: 'owner', status: 'active', note: '', photo: '', createdAt: now() });
      ls(CUR_KEY, m.id); save();
      return { ok: true, merchant: m };
    },
    // 绑定方式一：输入门店绑定码，立即生效
    bindByCode: function (userId, mid, code) {
      var db = load(), m = findIn(db.merchants, mid);
      if (!m) return { ok: false, msg: '门店不存在' };
      if (String(code).trim() !== m.bindCode) return { ok: false, msg: '绑定码不正确，请向店长或运营人员获取' };
      var ex = db.members.filter(function (x) { return x.userId === userId && x.merchantId === mid; })[0];
      var hasOwner = db.members.some(function (x) { return x.merchantId === mid && x.role === 'owner' && x.status === 'active'; });
      if (ex) { ex.status = 'active'; } else db.members.push({ id: uid('mb'), userId: userId, merchantId: mid, role: hasOwner ? 'staff' : 'owner', status: 'active', note: '绑定码绑定', photo: '', createdAt: now() });
      ls(CUR_KEY, mid); save(); return { ok: true };
    },
    // 绑定方式二：提交运营审核
    requestBind: function (userId, mid, note, photo) {
      var db = load();
      var ex = db.members.filter(function (x) { return x.userId === userId && x.merchantId === mid; })[0];
      if (ex && ex.status === 'active') return { ok: false, msg: '已绑定该门店' };
      if (ex) { ex.status = 'pending'; ex.note = note; ex.photo = photo; ex.createdAt = now(); }
      else db.members.push({ id: uid('mb'), userId: userId, merchantId: mid, role: 'staff', status: 'pending', note: note || '', photo: photo || '', createdAt: now() });
      save(); return { ok: true };
    },
    apply: function (data) {
      var db = load();
      var a = { id: uid('a'), name: data.name, category: data.category, contact: data.contact, phone: data.phone, unit: data.unit || '', districts: (data.districts || []).slice(0, 1), userId: data.userId || '', status: 'pending', createdAt: now() };
      db.applications.push(a); save(); return a;
    },
    setUserName: function (userId, name) { var u = findIn(load().users, userId); if (u) { u.name = name; save(); } },

    submitClaim: function (data) {
      var db = load(), task = findIn(db.tasks, data.taskId);
      if (!task) return { ok: false, msg: '参与内容不存在' };
      if (!audienceOk(task, findIn(db.merchants, data.merchantId))) return { ok: false, msg: '该活动' + AUDIENCES[task.audience] + '参加' };
      var c = { id: uid('c'), merchantId: data.merchantId, userId: data.userId || '', taskId: task.id, section: task.section, title: task.title, points: task.points, note: data.note || '', image: data.image || '', status: 'pending', createdAt: now() };
      db.claims.push(c); save(); return { ok: true, claim: c };
    },
    // 公益项目捐赠申报：每 100 元计 10 分（审核时按年度累计余额折算）
    submitCharity: function (data) {
      var db = load(), p = findIn(db.charity, data.projectId);
      if (!p || !p.active) return { ok: false, msg: '公益项目不存在或已结束' };
      var amt = Math.max(0, Math.floor(Number(data.amount) || 0));
      if (!amt) return { ok: false, msg: '请填写捐赠金额' };
      if (!data.image) return { ok: false, msg: '请上传到账截图或捐赠证书' };
      var c = { id: uid('c'), merchantId: data.merchantId, userId: data.userId || '', projectId: p.id, section: 'donation', title: '公益 · ' + p.title, amount: amt, points: Math.floor(amt / 100) * 10, note: data.note || '', image: data.image, status: 'pending', createdAt: now() };
      db.claims.push(c); save(); return { ok: true, claim: c };
    },
    redeem: function (mid, rid, userId) { var r = redeemInto(load(), mid, rid, userId); if (r.ok) save(); return r; },
    // 商户撤回审核中的申报（凭证保留，不发分）
    withdrawClaim: function (mid, cid) {
      var c = findIn(load().claims, cid);
      if (!c || c.merchantId !== mid) return { ok: false, msg: '申报不存在' };
      if (c.status !== 'pending') return { ok: false, msg: '该申报已审核，不能撤回' };
      c.status = 'withdrawn'; save(); return { ok: true };
    },
    // 商户自行取消待处理的兑换订单：与后台取消相同，退回积分与库存
    cancelMyOrder: function (mid, oid) {
      var o = findIn(load().orders, oid);
      if (!o || o.merchantId !== mid) return { ok: false, msg: '订单不存在' };
      if (o.status !== '待处理') return { ok: false, msg: '订单已在处理，不能自行取消，请联系运营人员' };
      return LSL.cancelOrder(oid, '商户自行取消');
    },

    /* 入会申请：麓商友 / 麓商同行成员，后台人工审核 */
    submitLead: function (d) {
      if (!d.name || !LSL.validPhone(d.phone)) return { ok: false, msg: '请填写姓名和正确的手机号' };
      if (!d.company) return { ok: false, msg: '请填写公司 / 品牌名' };
      if (MEMBER_TYPES.indexOf(d.type) < 0) return { ok: false, msg: '请选择会员类型' };
      var db = load();
      var dup = db.leads.some(function (l) { return l.phone === d.phone && l.status === 'new'; });
      if (dup) return { ok: false, msg: '该手机号已有申请在审核中' };
      db.leads.unshift({ id: uid('ld'), name: d.name, company: d.company, phone: d.phone, type: d.type, status: 'new', note: '', createdAt: now() });
      save(); return { ok: true };
    },
    // 该手机号绑定的门店（用于入会审核通过后标记会员）
    merchantsOfPhone: function (phone) {
      var db = load(), u = db.users.filter(function (x) { return x.phone === phone; })[0];
      if (!u) return [];
      return db.members.filter(function (x) { return x.userId === u.id && x.status === 'active'; }).map(function (x) { return findIn(db.merchants, x.merchantId); }).filter(function (m) { return m && !isPerson(m); });
    },
    setLeadStatus: function (id, status) {
      var db = load(), l = findIn(db.leads, id); if (!l) return { ok: false };
      l.status = status; l.reviewedAt = now();
      var marked = [];
      if (status === 'approved') LSL.merchantsOfPhone(l.phone).forEach(function (m) { m.memberType = l.type; marked.push(m.name); });
      adminLog(db, '入会申请：' + l.name + '（' + l.company + '）→ ' + LEAD_STATUS[status] + (marked.length ? '，标记会员门店：' + marked.join('、') : ''));
      save(); return { ok: true, marked: marked };
    },

    /* ======== 运营后台：账号与权限 ======== */
    adminLogin: function (username, pw) {
      var db = load();
      var a = db.admins.filter(function (x) { return x.username === String(username || '').trim(); })[0];
      if (!a || a.pwHash !== hashPw(pw, a.salt)) return { ok: false, msg: '账号或密码不正确' };
      if (a.status !== 'active') return { ok: false, msg: '该账号已停用，请联系超级管理员' };
      a.lastLoginAt = now();
      ls(ADMIN_KEY, JSON.stringify({ id: a.id, exp: now() + ADMIN_HOURS * 3600000 }));
      adminLog(db, '登录后台'); save(true);
      return { ok: true, admin: a };
    },
    admin: function () {
      var s; try { s = JSON.parse(ls(ADMIN_KEY) || 'null'); } catch (e) { s = null; }
      if (!s || s.exp < now()) return null;
      var a = findIn(load().admins, s.id);
      return a && a.status === 'active' ? a : null;
    },
    isSuper: function () { var a = LSL.admin(); return !!(a && a.role === 'super'); },
    adminLogout: function () { ls(ADMIN_KEY, null); },
    log: function (action) { var db = load(); adminLog(db, action); save(true); },
    changeOwnPassword: function (oldPw, newPw) {
      var a = LSL.admin(); if (!a) return { ok: false, msg: '请重新登录' };
      if (a.pwHash !== hashPw(oldPw, a.salt)) return { ok: false, msg: '原密码不正确' };
      if (String(newPw).length < 6) return { ok: false, msg: '新密码至少 6 位' };
      a.salt = randStr(12); a.pwHash = hashPw(newPw, a.salt); a.mustChange = false;
      adminLog(load(), '修改了自己的密码'); save(); return { ok: true };
    },
    // 以下仅超级管理员可用
    addAdmin: function (d) {
      if (!LSL.isSuper()) return { ok: false, msg: '无权限' };
      var db = load(), username = String(d.username || '').trim();
      if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return { ok: false, msg: '账号为 3–20 位字母、数字或下划线' };
      if (db.admins.some(function (x) { return x.username === username; })) return { ok: false, msg: '账号已存在' };
      var pw = d.password || randStr(8), salt = randStr(12);
      var a = { id: uid('ad'), username: username, name: d.name || username, phone: d.phone || '', role: d.role === 'super' ? 'super' : 'ops', salt: salt, pwHash: hashPw(pw, salt), status: 'active', mustChange: true, createdAt: now(), lastLoginAt: 0 };
      db.admins.push(a); adminLog(db, '新增后台用户 ' + username + '（' + ADMIN_ROLES[a.role] + '）'); save();
      return { ok: true, admin: a, password: pw };
    },
    updateAdmin: function (id, d) {
      if (!LSL.isSuper()) return { ok: false, msg: '无权限' };
      var db = load(), a = findIn(db.admins, id); if (!a) return { ok: false, msg: '用户不存在' };
      var me = LSL.admin();
      if (d.role && d.role !== a.role && a.role === 'super' && LSL.superCount() <= 1) return { ok: false, msg: '至少保留一名超级管理员' };
      if (d.role && a.id === me.id && d.role !== 'super') return { ok: false, msg: '不能取消自己的超级管理员权限' };
      if (d.name != null) a.name = d.name; if (d.phone != null) a.phone = d.phone; if (d.role) a.role = d.role;
      adminLog(db, '编辑后台用户 ' + a.username); save(); return { ok: true };
    },
    resetAdminPassword: function (id) {
      if (!LSL.isSuper()) return { ok: false, msg: '无权限' };
      var db = load(), a = findIn(db.admins, id); if (!a) return { ok: false, msg: '用户不存在' };
      var pw = randStr(8); a.salt = randStr(12); a.pwHash = hashPw(pw, a.salt); a.mustChange = true;
      adminLog(db, '重置了 ' + a.username + ' 的密码'); save(); return { ok: true, password: pw };
    },
    setAdminStatus: function (id, status) {
      if (!LSL.isSuper()) return { ok: false, msg: '无权限' };
      var db = load(), a = findIn(db.admins, id), me = LSL.admin();
      if (a.id === me.id) return { ok: false, msg: '不能停用自己的账号' };
      if (status !== 'active' && a.role === 'super' && LSL.superCount() <= 1) return { ok: false, msg: '至少保留一名超级管理员' };
      a.status = status; adminLog(db, (status === 'active' ? '启用' : '停用') + '后台用户 ' + a.username); save(); return { ok: true };
    },
    deleteAdmin: function (id) {
      if (!LSL.isSuper()) return { ok: false, msg: '无权限' };
      var db = load(), a = findIn(db.admins, id), me = LSL.admin();
      if (!a) return { ok: false, msg: '用户不存在' };
      if (a.id === me.id) return { ok: false, msg: '不能删除自己的账号' };
      if (a.role === 'super' && LSL.superCount() <= 1) return { ok: false, msg: '至少保留一名超级管理员' };
      db.admins = db.admins.filter(function (x) { return x.id !== id; });
      adminLog(db, '删除后台用户 ' + a.username); save(); return { ok: true };
    },
    superCount: function () { return load().admins.filter(function (x) { return x.role === 'super' && x.status === 'active'; }).length; },

    /* ======== 运营后台：业务操作 ======== */
    approveClaim: function (cid, pts) {
      var db = load(), c = findIn(db.claims, cid);
      if (!c || c.status !== 'pending') return { ok: false, msg: '状态已变化' };
      var m = findIn(db.merchants, c.merchantId);
      pts = Math.max(0, Math.round(Number(pts)));
      if (c.section === 'donation' && c.amount && String(pts) === String(c.points)) {
        var total = (m.donationCarry || 0) + c.amount; // 不足 100 元的部分年度内累计
        pts = Math.floor(total / 100) * 10; m.donationCarry = total % 100;
      }
      c.status = 'approved'; c.points = pts; c.reviewedAt = now();
      if (pts > 0) grant(db, c.merchantId, c.section, pts, c.title, now(), c.id);
      var pj = c.projectId && findIn(db.charity, c.projectId);
      if (pj) { pj.raised = (Number(pj.raised) || 0) + (c.amount || 0); pj.donors = (pj.donors || 0) + 1; }
      adminLog(db, '通过积分申报：' + m.name + ' · ' + c.title + ' +' + pts); save(); return { ok: true, points: pts };
    },
    rejectClaim: function (cid, reason) {
      var db = load(), c = findIn(db.claims, cid);
      if (!c || c.status !== 'pending') return { ok: false };
      c.status = 'rejected'; c.reason = reason || ''; c.reviewedAt = now(); adminLog(db, '退回积分申报：' + c.title); save(); return { ok: true };
    },
    revokeClaim: function (cid) {
      var db = load(), c = findIn(db.claims, cid);
      if (!c || c.status !== 'approved') return { ok: false };
      var m = findIn(db.merchants, c.merchantId);
      m.points -= c.points; m.sections[c.section] = Math.max(0, (m.sections[c.section] || 0) - c.points);
      db.ledger.push({ id: uid('l'), merchantId: m.id, type: 'revoke', section: c.section, points: -c.points, title: '撤回 · ' + c.title, createdAt: now(), refId: c.id });
      var pj = c.projectId && findIn(db.charity, c.projectId);
      if (pj) { pj.raised = Math.max(0, (Number(pj.raised) || 0) - (c.amount || 0)); pj.donors = Math.max(0, (pj.donors || 0) - 1); }
      c.status = 'revoked'; adminLog(db, '撤回积分：' + m.name + ' · ' + c.title); save(); return { ok: true };
    },
    reviewApplication: function (aid, pass) {
      var db = load(), a = findIn(db.applications, aid);
      if (!a || a.status !== 'pending') return null;
      a.status = pass ? 'approved' : 'rejected'; a.reviewedAt = now();
      var m = null;
      if (pass) {
        m = LSL.addMerchant({ name: a.name, category: a.category, contact: a.contact, unit: a.unit, districts: a.districts }, true);
        a.merchantId = m.id;
        if (a.userId) db.members.push({ id: uid('mb'), userId: a.userId, merchantId: m.id, role: 'owner', status: 'active', note: '入驻申请', photo: '', createdAt: now() });
      }
      adminLog(db, (pass ? '通过' : '拒绝') + '入驻申请：' + a.name); save(); return m || true;
    },
    reviewMember: function (id, pass) {
      var db = load(), mb = findIn(db.members, id); if (!mb) return;
      mb.status = pass ? 'active' : 'rejected';
      var m = findIn(db.merchants, mb.merchantId), u = findIn(db.users, mb.userId);
      adminLog(db, (pass ? '通过' : '拒绝') + '门店绑定：' + (u && u.phone) + ' → ' + (m && m.name)); save();
    },
    removeMember: function (id) {
      var db = load(), mb = findIn(db.members, id); if (!mb) return;
      db.members = db.members.filter(function (x) { return x.id !== id; });
      var u = findIn(db.users, mb.userId), m = findIn(db.merchants, mb.merchantId);
      adminLog(db, '移除门店成员：' + (u && u.phone) + ' ← ' + (m && m.name)); save();
    },
    setMemberRole: function (id, role) { var mb = findIn(load().members, id); if (mb) { mb.role = role; save(); } },
    forceLogout: function (userId) {
      var db = load(); db.sessions = db.sessions.filter(function (s) { return s.userId !== userId; });
      var u = findIn(db.users, userId); adminLog(db, '强制下线：' + (u && u.phone)); save();
    },
    resetBindCode: function (mid) { var m = findIn(load().merchants, mid); if (m) { m.bindCode = randStr(4, '0123456789'); adminLog(load(), '重置绑定码：' + m.name); save(); } return m && m.bindCode; },
    addMerchant: function (data, silent) {
      var db = load();
      var m = { id: uid('m'), name: data.name, category: data.category || '', contact: data.contact || '', unit: data.unit || '', districts: (data.districts || []).slice(0, 1), memberType: data.memberType || '', code: 'LH' + String(100 + db.merchants.length + 1).slice(-3), bindCode: randStr(4, '0123456789'), status: 'active', points: 0, sections: { donation: 0, synergy: 0, community: 0 }, donationCarry: 0, createdAt: now() };
      db.merchants.push(m); if (!silent) { adminLog(db, '新增商户：' + m.name); save(); } return m;
    },
    // 商学院按到场名单发分（报名在麓客+小程序，名单确认后由运营在后台发放）；同一门店同一课程只发一次
    awardCourse: function (courseId, mids) {
      var db = load(), c = findIn(db.academy.courses, courseId);
      if (!c) return { ok: false, msg: '课程不存在' };
      c.awarded = c.awarded || [];
      var done = [];
      (mids || []).forEach(function (mid) {
        if (c.awarded.indexOf(mid) >= 0 || !findIn(db.merchants, mid)) return;
        grant(db, mid, 'synergy', c.points || 0, '商学院到场 · ' + c.title, now(), c.id);
        c.awarded.push(mid); done.push(mid);
      });
      if (done.length) adminLog(db, '商学院到场发分：' + c.title + ' · ' + done.length + ' 家门店 · 每家 +' + (c.points || 0));
      save(); return { ok: true, count: done.length, points: c.points || 0 };
    },
    upsert: function (list, item) {
      var db = load(), arr = list.split('.').reduce(function (o, k) { return o[k]; }, db);
      if (item.id) { var o = findIn(arr, item.id); if (o) { for (var k in item) o[k] = item[k]; save(); return o; } }
      item.id = uid(list.slice(-2)); item.createdAt = now(); arr.push(item); save(); return item;
    },
    remove: function (list, id) {
      var db = load(), path = list.split('.'), last = path.pop();
      var parent = path.reduce(function (o, k) { return o[k]; }, db);
      parent[last] = parent[last].filter(function (x) { return x.id !== id; }); save();
    },
    setOrderStatus: function (oid, st) { var o = findIn(load().orders, oid); if (o) { o.status = st; o.updatedAt = now(); adminLog(load(), '兑换订单 ' + o.no + ' → ' + st); save(); } },
    // 取消未完成的订单：退回可用积分与库存，写一条退回流水（不动年度分项）
    cancelOrder: function (oid, reason) {
      var db = load(), o = findIn(db.orders, oid);
      if (!o || o.status === '已完成' || o.status === '已取消') return { ok: false, msg: '该订单不能取消' };
      var m = findIn(db.merchants, o.merchantId), r = findIn(db.rewards, o.rewardId);
      o.status = '已取消'; o.reason = reason || ''; o.updatedAt = now();
      if (m) m.points += o.cost;
      if (r) r.stock += 1;
      db.ledger.push({ id: uid('l'), merchantId: o.merchantId, type: 'refund', section: '', points: o.cost, title: '退回 · ' + o.name, createdAt: now(), refId: o.id });
      adminLog(db, '取消兑换订单 ' + o.no + '，退回 ' + o.cost + ' 分'); save();
      return { ok: true };
    }
  };

  global.LSL = LSL;
})(window);
