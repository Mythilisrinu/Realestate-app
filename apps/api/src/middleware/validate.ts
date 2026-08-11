import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { ValidationError, type FieldIssue } from '../shared/errors.js';

/**
 * Schema-first request validation.
 *
 * Two things make this more than a thin wrapper:
 *
 *  1. The parsed (and therefore *coerced*) result replaces `req.body/query/
 *     params`. Downstream handlers receive `price: number`, not `"4200000"`,
 *     and the controller types are inferred from the same schema — so a schema
 *     change is a compile error at every call site, not a runtime surprise.
 *
 *  2. Unknown keys are stripped by Zod's default object behaviour, which closes
 *     mass-assignment holes (a client cannot smuggle `role: "ADMIN"` or
 *     `isVerified: true` into a create payload).
 */

export interface RequestSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export type Validated<S extends RequestSchemas> = Request<
  S['params'] extends ZodTypeAny ? z.infer<S['params']> : Record<string, string>,
  unknown,
  S['body'] extends ZodTypeAny ? z.infer<S['body']> : unknown,
  S['query'] extends ZodTypeAny ? z.infer<S['query']> : Record<string, unknown>
>;

export function validate(schemas: RequestSchemas): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (schemas.params) req.params = schemas.params.parse(req.params) as typeof req.params;
      if (schemas.query) {
        // Express 5 exposes `req.query` as a getter-only property, so assigning
        // the parsed value has to go through defineProperty to stay portable.
        const parsedQuery = schemas.query.parse(req.query);
        Object.defineProperty(req, 'query', { value: parsedQuery, configurable: true });
      }
      if (schemas.body) req.body = schemas.body.parse(req.body);
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        next(new ValidationError(toFieldIssues(error)));
        return;
      }
      next(error);
    }
  };
}

export function toFieldIssues(error: ZodError): FieldIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || '(root)',
    message: issue.message,
  }));
}
