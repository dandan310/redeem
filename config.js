/* 运行配置：api 为空 = 演示版（数据存在浏览器本地）；填接口前缀（如 '/api'）= 正式版，由 api.js 接管登录、门店、活动、申报与积分。
 * 本地联调时由 server（WEB_ROOT）动态返回 { api: '/api' }；生产环境部署时把这里改成 '/api'。 */
window.LSL_CONFIG = window.LSL_CONFIG || { api: '' };
