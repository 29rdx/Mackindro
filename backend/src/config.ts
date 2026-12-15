import crypto from 'node:crypto';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  dbPath: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  encryptionMasterKey: Buffer;
  allowedOrigins: string[];
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  googleClientId: string;
  maxFileSizeBytes: number;
}

function loadSecret(envName: string, isProd: boolean): string {
  const val = process.env[envName];
  if (val && val.length >= 32) {
    return val;
  }
  if (isProd) {
    throw new Error(`FATAL: ${envName} must be set and at least 32 characters in production.`);
  }
  // Ephemeral CSPRNG secret for local development / testing only
  return crypto.randomBytes(32).toString('hex');
}

export function loadConfig(): AppConfig {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const isProd = nodeEnv === 'production';

  const masterKeyHex = process.env.ENCRYPTION_MASTER_KEY;
  let encryptionMasterKey: Buffer;
  if (masterKeyHex && /^[0-9a-fA-F]{64}$/.test(masterKeyHex)) {
    encryptionMasterKey = Buffer.from(masterKeyHex, 'hex');
  } else if (isProd) {
    throw new Error('FATAL: ENCRYPTION_MASTER_KEY must be a 64-char hex string in production.');
  } else {
    encryptionMasterKey = crypto.randomBytes(32);
  }

  const rawOrigins = process.env.ALLOWED_ORIGINS ?? 'http://localhost:3000,http://127.0.0.1:3000,mackindro://app';
  const allowedOrigins = rawOrigins
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  return {
    nodeEnv,
    port: Number(process.env.PORT ?? 8443),
    dbPath: process.env.DB_PATH ?? './mackindro.sqlite',
    jwtAccessSecret: loadSecret('JWT_ACCESS_SECRET', isProd),
    jwtRefreshSecret: loadSecret('JWT_REFRESH_SECRET', isProd),
    encryptionMasterKey,
    allowedOrigins,
    accessTokenTtlSeconds: 900, // 15 minutes
    refreshTokenTtlSeconds: 60 * 60 * 24 * 7, // 7 days
    googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
    maxFileSizeBytes: 100 * 1024 * 1024 // 100 MB per transfer manifest
  };
}
