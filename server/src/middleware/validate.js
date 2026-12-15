import { ApiError } from '../utils/ApiError.js';

/** validate({ body, query, params }) with zod schemas. Parsed (coerced/trimmed) values replace the originals. */
export const validate = (schemas) => (req, _res, next) => {
  try {
    for (const part of ['headers', 'params', 'query', 'body']) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part] ?? {});
      if (!result.success) {
        const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
        return next(ApiError.badRequest('Validation failed', details));
      }
      if (part === 'headers') continue; // validated only; the original headers stay untouched
      if (part === 'query') Object.defineProperty(req, 'query', { value: result.data, writable: true, configurable: true });
      else req[part] = result.data;
    }
    next();
  } catch (e) {
    next(e);
  }
};
