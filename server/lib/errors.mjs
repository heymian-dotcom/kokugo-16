// 對外只會出現這裏列出的錯誤碼；message 是固定的英文短句，永不夾帶上游原文或使用者內容
export const STATUS = {
  bad_request: 400, login_required: 401, bad_login: 401, reauth_required: 403, not_owner: 403, setup_closed: 403, forbidden: 403,
  not_found: 404, conflict: 409, too_large: 413, locked: 429, rate_limited: 429, budget: 402,
  upstream_key: 502, upstream_quota: 502, upstream_region: 502, upstream_model: 502, upstream_verify: 502,
  upstream_refused: 502, upstream_busy: 503, google_down: 503, upstream_error: 502, internal: 500,
};
export class Fail extends Error {
  /** extra：retry（秒）、model、id、param、upstream，會一併回給前端 */
  constructor(code, message = code.replaceAll('_', ' '), extra = {}) { super(message); this.code = code; this.status = STATUS[code] ?? 500; this.extra = extra; }
  body() { return { error: { code: this.code, message: this.message, ...this.extra } }; }
}
export const fail = (code, message, extra) => { throw new Fail(code, message, extra); };
