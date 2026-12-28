import { clerkMiddleware, getAuth, clerkClient } from '@clerk/express';
import { env } from '../config/env.js';
import { User } from '../models/User.js';

export const initClerkMiddleware = env.isClerkConfigured
  ? clerkMiddleware({
      secretKey: env.clerkSecretKey,
      publishableKey: env.clerkPublishableKey || undefined,
    })
  : (_req, _res, next) => next();

export class ApiError extends Error {
  constructor(statusCode, code, message, details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export async function requireAuth(req, _res, next) {
  try {
    if (env.isClerkConfigured) {
      const auth = getAuth(req);
      if (!auth || !auth.userId) {
        return next(new ApiError(401, 'UNAUTHORIZED', 'Authentication required. Please sign in with Clerk.'));
      }
      let user = await User.findOne({ clerkUserId: auth.userId });
      if (!user) {
        let name = 'Architect';
        let email = '';
        let profileImage = '';
        try {
          const clerkUser = await clerkClient.users.getUser(auth.userId);
          name = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ') || clerkUser.username || 'Architect';
          email = clerkUser.emailAddresses?.[0]?.emailAddress || '';
          profileImage = clerkUser.imageUrl || '';
        } catch {
          // Proceed with Clerk user ID if profile fetch temporarily fails
        }
        user = await User.findOneAndUpdate(
          { clerkUserId: auth.userId },
          { $setOnInsert: { clerkUserId: auth.userId, name, email, profileImage } },
          { new: true, upsert: true }
        );
      }
      req.authUser = user;
      req.authMode = 'clerk';
      return next();
    }

    if (env.devAuthAllowed) {
      const headerId = String(req.headers['x-dev-user-id'] || '').trim();
      const clerkUserId = /^dev_[a-zA-Z0-9_-]{3,40}$/.test(headerId) ? headerId : 'dev_architect_local';
      const user = await User.findOneAndUpdate(
        { clerkUserId },
        {
          $setOnInsert: {
            clerkUserId,
            name: String(req.headers['x-dev-user-name'] || 'Local Dev Architect').slice(0, 60),
            email: 'dev@archiverse3d.local',
            profileImage: '',
          },
        },
        { new: true, upsert: true }
      );
      req.authUser = user;
      req.authMode = 'dev';
      return next();
    }

    return next(
      new ApiError(
        503,
        'AUTH_NOT_CONFIGURED',
        'Clerk authentication is not configured. Set CLERK_SECRET_KEY in backend environment.'
      )
    );
  } catch (err) {
    return next(err);
  }
}
