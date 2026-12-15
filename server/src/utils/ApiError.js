export class ApiError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
  static badRequest(m = 'Bad request', details) { return new ApiError(400, m, 'BAD_REQUEST', details); }
  static unauthorized(m = 'Authentication required') { return new ApiError(401, m, 'UNAUTHORIZED'); }
  static forbidden(m = 'You do not have permission to do this') { return new ApiError(403, m, 'FORBIDDEN'); }
  static notFound(m = 'Not found') { return new ApiError(404, m, 'NOT_FOUND'); }
  static conflict(m = 'Conflict') { return new ApiError(409, m, 'CONFLICT'); }
  static tooMany(m = 'Too many requests') { return new ApiError(429, m, 'RATE_LIMITED'); }
}
