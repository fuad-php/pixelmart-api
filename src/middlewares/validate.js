import { ApiError } from '../utils/ApiError.js';

const formatIssues = (issues = []) =>
  issues.map((issue) => ({
    field: issue.path?.join('.') || 'body',
    message: issue.message,
  }));

/**
 * Validates and replaces request parts with parsed zod output.
 * Usage: validate({ body: schema, query: schema, params: schema })
 */
export const validate = (schemas = {}) => (req, _res, next) => {
  try {
    if (schemas.params) {
      req.params = schemas.params.parse(req.params);
    }
    if (schemas.query) {
      const parsedQuery = schemas.query.parse(req.query || {});
      // Express 5 exposes req.query as a prototype getter, so define an own property.
      Object.defineProperty(req, 'query', { value: parsedQuery, writable: true, configurable: true, enumerable: true });
    }
    if (schemas.body) {
      req.body = schemas.body.parse(req.body ?? {});
    }
    return next();
  } catch (error) {
    if (error?.issues) {
      return next(ApiError.badRequest('Please check the highlighted fields and try again.', 'VALIDATION_ERROR', formatIssues(error.issues)));
    }
    return next(error);
  }
};

export const objectIdSchema = (z) => z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');

export default validate;
