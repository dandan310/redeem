// 积分年度按北京时间的自然年计算（年度贡献值跨年清零）
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric' });
export const yearOf = (d: Date = new Date()) => Number(fmt.format(d));
