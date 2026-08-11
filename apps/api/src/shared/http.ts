import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Express 4 does not forward rejected promises to the error middleware, so
 * every async handler is wrapped. Keeping the wrapper explicit (rather than
 * monkey-patching the Router) means the control flow is visible at the route
 * definition, where a reviewer will actually look.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export function asyncHandler<Req extends Request<any, any, any, any>>(
  handler: (req: Req, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    // The cast is confined to this one line: the concrete request generics are
    // supplied by the controller's own signature, which is what we type-check
    // against. Express itself only ever hands us a plain `Request`.
    handler(req as unknown as Req, res, next).catch(next);
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Successful payloads are always wrapped, so clients parse one shape. */
export interface SuccessEnvelope<T> {
  success: true;
  data: T;
  meta?: Record<string, unknown>;
}

export function ok<T>(res: Response, data: T, meta?: Record<string, unknown>): Response {
  const body: SuccessEnvelope<T> = meta ? { success: true, data, meta } : { success: true, data };
  return res.status(200).json(body);
}

export function created<T>(res: Response, data: T): Response {
  return res.status(201).json({ success: true, data } satisfies SuccessEnvelope<T>);
}

export function noContent(res: Response): Response {
  return res.status(204).send();
}
