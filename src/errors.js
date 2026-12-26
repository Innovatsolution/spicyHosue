export class ApiError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
export const bad = (message) => new ApiError(400, message);
export const missing = (message = 'Not found.') => new ApiError(404, message);
export const clash = (message) => new ApiError(409, message);
