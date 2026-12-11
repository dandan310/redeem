/** 业务错误：统一转成 { ok: false, code, msg }，HTTP 状态码同步 */
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, code = 'BAD_REQUEST') => new AppError(400, code, msg);
export const unauthorized = (msg = '请先登录', code = 'UNAUTHORIZED') => new AppError(401, code, msg);
export const forbidden = (msg = '没有权限', code = 'FORBIDDEN') => new AppError(403, code, msg);
export const notFound = (msg = '数据不存在', code = 'NOT_FOUND') => new AppError(404, code, msg);
export const conflict = (msg: string, code = 'CONFLICT') => new AppError(409, code, msg);
export const tooMany = (msg: string, code = 'TOO_MANY') => new AppError(429, code, msg);
