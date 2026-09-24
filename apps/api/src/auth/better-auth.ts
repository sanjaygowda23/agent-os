/**
 * Better Auth setup (roadmap Section 8: "Auth — Better Auth — Authentication
 * and sessions").
 *
 * Better Auth's default model names are singular (`user`, `session`, ...).
 * They are remapped here onto the Section 10 table names so the database model
 * in the roadmap stays literal. See
 * docs/decisions/0004-better-auth-schema-mapping.md.
 */
import { getServerEnv } from '@agent-os/config';
import { accounts, getDatabase, sessions, users, verifications } from '@agent-os/database';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';

export function createAuth() {
  const env = getServerEnv();

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: '/api/auth',

    database: drizzleAdapter(getDatabase(), {
      provider: 'pg',
      schema: { users, sessions, accounts, verifications },
      usePlural: true,
    }),

    // Email + password only. Section 14 rules out enterprise SSO, and no
    // social providers are listed in the roadmap.
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      minPasswordLength: 8,
    },

    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },

    trustedOrigins: [env.WEB_URL],

    advanced: {
      defaultCookieAttributes: {
        sameSite: 'lax',
        secure: env.NODE_ENV === 'production',
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

let instance: Auth | undefined;

export function getAuth(): Auth {
  if (!instance) instance = createAuth();
  return instance;
}
