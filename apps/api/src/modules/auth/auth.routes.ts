import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authLimiter } from '../../middleware/rate-limit.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/http.js';
import { authController } from './auth.controller.js';
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
} from './auth.schema.js';

/**
 * Route files stay declarative: path, policy middleware, validation, handler.
 * Reading top to bottom tells you exactly what protects each endpoint.
 */
export const authRouter: Router = Router();

authRouter.post(
  '/register',
  authLimiter,
  validate({ body: registerSchema }),
  asyncHandler(authController.register),
);

authRouter.post(
  '/login',
  authLimiter,
  validate({ body: loginSchema }),
  asyncHandler(authController.login),
);

// Deliberately rate-limited too: the refresh endpoint is an oracle for guessing
// refresh tokens if left wide open.
authRouter.post('/refresh', authLimiter, asyncHandler(authController.refresh));

authRouter.post('/logout', asyncHandler(authController.logout));

authRouter.post('/logout-all', authenticate, asyncHandler(authController.logoutEverywhere));

authRouter.get('/me', authenticate, asyncHandler(authController.me));

authRouter.patch(
  '/me',
  authenticate,
  validate({ body: updateProfileSchema }),
  asyncHandler(authController.updateMe),
);

authRouter.post(
  '/change-password',
  authenticate,
  authLimiter,
  validate({ body: changePasswordSchema }),
  asyncHandler(authController.changePassword),
);
