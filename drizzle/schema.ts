/**
 * Database row types used by Tickwise.
 *
 * The production adapter is Supabase/PostgREST, so these types intentionally
 * remain ORM-independent while preserving the existing server API shape.
 */
export type UserRole = "user" | "admin";

export interface User {
  id: number;
  openId: string;
  name: string | null;
  email: string | null;
  loginMethod: string | null;
  role: UserRole;
  createdAt: Date;
  updatedAt: Date;
  lastSignedIn: Date;
}

export interface InsertUser {
  openId: string;
  name?: string | null;
  email?: string | null;
  loginMethod?: string | null;
  role?: UserRole;
  lastSignedIn?: Date;
}

export interface WorkspaceState {
  owner: string;
  payload: Record<string, unknown>;
  updatedAt: Date;
}
