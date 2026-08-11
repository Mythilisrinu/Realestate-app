import { resolve } from 'node:path';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env, isProduction } from './config/env.js';
import { buildOpenApiDocument } from './docs/openapi.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { globalLimiter } from './middleware/rate-limit.js';
import { httpLogger, requestId } from './middleware/request-context.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { leadRouter } from './modules/leads/lead.routes.js';
import { propertyRouter } from './modules/properties/property.routes.js';

/**
 * The application is assembled here and started in server.ts.
 *
 * Keeping the two separate is what makes the API testable: supertest imports
 * `createApp()` and drives it in-process, with no port binding, no signal
 * handlers and no shared global state between test files.
 *
 * Middleware order below is deliberate and load-bearing — see the comments.
 */
export function createApp(): Express {
  const app = express();

  // Behind a reverse proxy (nginx/ALB/Vercel), `req.ip` is the proxy's address
  // unless we opt in to X-Forwarded-For. Every rate limiter keys on `req.ip`,
  // so getting this wrong makes them either useless or globally destructive.
  // `1` = trust exactly one hop; never `true`, which lets clients spoof the header.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // 1. Correlation id first, so every later log line and error carries it.
  app.use(requestId);
  app.use(httpLogger);

  // 2. Security headers before anything can produce a response.
  app.use(
    helmet({
      // The API returns JSON, not documents; a restrictive CSP here mainly
      // protects the Swagger UI page below.
      contentSecurityPolicy: isProduction
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'", "'unsafe-inline'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", 'data:', 'blob:'],
            },
          }
        : false,
      // Images are served from this origin and embedded by the Next.js app on
      // another port, which the default `same-origin` policy would block.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  // 3. CORS with an explicit allow-list. `credentials: true` is what lets the
  //    browser send the refresh cookie, and it is exactly why the origin list
  //    must never be `*` — the two are incompatible for good reason.
  app.use(
    cors({
      origin(origin, callback) {
        // No Origin header: same-origin, curl, or a server-side fetch.
        if (!origin || env.CORS_ORIGINS.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} is not allowed by CORS policy.`));
      },
      credentials: true,
      exposedHeaders: ['X-Request-Id', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset'],
      maxAge: 86_400,
    }),
  );

  app.use(compression());

  // 4. Body parsing with a hard ceiling. The default (100 KB) is generous for
  //    JSON here; multipart uploads bypass this and are bounded by multer.
  app.use(express.json({ limit: '256kb' }));
  app.use(express.urlencoded({ extended: false, limit: '256kb' }));
  app.use(cookieParser());

  // 5. Global rate limit, applied after parsing so limiters can key on the body
  //    (the auth limiter keys partly on the submitted email).
  app.use(globalLimiter);

  // Health probes sit outside /api/v1 and outside versioning: orchestrators
  // should not have to track an API version to know if a pod is alive.
  app.use('/health', healthRouter);

  // Locally-stored property images. `immutable` is safe because storage keys
  // are content-addressed by UUID and never rewritten in place.
  app.use(
    '/static',
    express.static(resolve(process.cwd(), env.STORAGE_LOCAL_DIR), {
      maxAge: '30d',
      immutable: true,
      index: false,
      dotfiles: 'deny',
    }),
  );

  // Interactive API documentation.
  const openApiDocument = buildOpenApiDocument();
  app.get('/api-docs.json', (_req, res) => {
    res.json(openApiDocument);
  });
  app.use(
    '/api-docs',
    swaggerUi.serve,
    swaggerUi.setup(openApiDocument, {
      customSiteTitle: 'EstateHub API',
      swaggerOptions: { persistAuthorization: true, docExpansion: 'list', tryItOutEnabled: true },
    }),
  );

  // URL versioning: the cheapest option for consumers to reason about, and it
  // lets /api/v2 run beside v1 during a migration.
  const v1 = express.Router();
  v1.use('/auth', authRouter);
  v1.use('/properties', propertyRouter);
  v1.use('/leads', leadRouter);
  app.use('/api/v1', v1);

  // 6. Terminal handlers, in this order: unmatched route → 404, then the single
  //    error serialiser.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
