export type UserRole = 'USER' | 'AGENT' | 'ADMIN';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
}

export interface UserRecord {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  password_hash: string;
  role: UserRole;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface PublicUser {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: UserRole;
  createdAt: string;
}

export interface AuthResult {
  user: PublicUser;
  accessToken: string;
  /** Seconds until `accessToken` expires — lets the client refresh proactively. */
  expiresIn: number;
  /** Opaque; the HTTP layer puts this in an httpOnly cookie, never in a body. */
  refreshToken: string;
}

export interface SessionContext {
  userAgent?: string | undefined;
  ipAddress?: string | undefined;
}

export function toPublicUser(record: UserRecord): PublicUser {
  return {
    id: record.id,
    fullName: record.full_name,
    email: record.email,
    phone: record.phone,
    role: record.role,
    createdAt: record.created_at.toISOString(),
  };
}
