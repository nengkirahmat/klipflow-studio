import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Firebase ID-token authentication.
 *
 * The verifier is injected so the middleware can be tested exhaustively without
 * a Firebase service account: production passes `admin.auth().verifyIdToken`,
 * tests pass a stub. Everything else about the middleware is real code.
 */
export interface AuthUser {
  uid: string;
  email?: string;
}

export interface AuthDeps {
  verifyIdToken(token: string): Promise<AuthUser>;
}

/** Express Request augmented with the authenticated caller. */
export interface AuthedRequest extends Request {
  auth?: AuthUser;
}

function extractBearer(header: string | undefined): string | null {
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export function unauthorized(res: Response, reason = 'Token tidak valid atau tidak ada.'): void {
  res.setHeader('WWW-Authenticate', 'Bearer realm="klip-ai-studio"');
  res.status(401).json({ error: `Autentikasi diperlukan. ${reason}` });
}

export function createAuthMiddleware(deps: AuthDeps, options: { allowlist?: RegExp[] } = {}): RequestHandler {
  const allowlist = options.allowlist ?? [];

  return async function authMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
    if (allowlist.some((re) => re.test(req.path))) {
      next();
      return;
    }

    const token = extractBearer(req.headers.authorization);
    if (!token) {
      unauthorized(res, 'Sertakan header "Authorization: Bearer <idToken>".');
      return;
    }

    try {
      const user = await deps.verifyIdToken(token);
      if (!user || typeof user.uid !== 'string' || user.uid.length === 0) {
        unauthorized(res);
        return;
      }
      (req as AuthedRequest).auth = { uid: user.uid, email: user.email };
      next();
    } catch {
      unauthorized(res);
    }
  };
}

/** Rejects when the caller was never authenticated. Use inside guarded handlers. */
export function requireUid(req: Request, res: Response): string | null {
  const uid = (req as AuthedRequest).auth?.uid;
  if (!uid) {
    unauthorized(res);
    return null;
  }
  return uid;
}
