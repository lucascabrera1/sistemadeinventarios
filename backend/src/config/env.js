import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { assertSecretsDiffer, assertValidSecret } from './secrets.js';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(currentDirectory, '../../.env') });

const requiredKeys = ['NODE_ENV', 'PORT', 'CORS_ORIGIN'];
const missingKeys = requiredKeys.filter((key) => !process.env[key]?.trim());

if (missingKeys.length > 0) {
  throw new Error(`Variables de entorno faltantes: ${missingKeys.join(', ')}`);
}

const nodeEnv = process.env.NODE_ENV.trim();
const allowedEnvironments = ['development', 'test', 'production'];

if (!allowedEnvironments.includes(nodeEnv)) {
  throw new Error(`NODE_ENV inválido. Valores permitidos: ${allowedEnvironments.join(', ')}`);
}

const port = Number(process.env.PORT);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT debe ser un entero entre 1 y 65535');
}

const mongodbKey = nodeEnv === 'test' ? 'MONGODB_URI_TEST' : 'MONGODB_URI';
const mongodbUri = process.env[mongodbKey]?.trim();

if (!mongodbUri) {
  throw new Error(`Variables de entorno faltantes: ${mongodbKey}`);
}

if (!/^mongodb(\+srv)?:\/\//.test(mongodbUri)) {
  throw new Error(`${mongodbKey} debe comenzar con mongodb:// o mongodb+srv://`);
}

let corsOrigin;

try {
  const parsedOrigin = new URL(process.env.CORS_ORIGIN.trim());

  if (!['http:', 'https:'].includes(parsedOrigin.protocol)) {
    throw new Error('Protocolo no permitido');
  }

  corsOrigin = parsedOrigin.origin;
} catch {
  throw new Error('CORS_ORIGIN debe ser una URL http o https válida');
}

const csrfSecret = assertValidSecret('CSRF_SECRET', process.env.CSRF_SECRET);
const jwtSecret = assertValidSecret('JWT_SECRET', process.env.JWT_SECRET);
assertSecretsDiffer('CSRF_SECRET', csrfSecret, 'JWT_SECRET', jwtSecret);

const DEFAULT_JWT_TTL_SECONDS = 8 * 60 * 60;
const rawJwtTtlSeconds = process.env.JWT_TTL_SECONDS;
const hasJwtTtlSeconds = rawJwtTtlSeconds !== undefined && rawJwtTtlSeconds !== '';

if (hasJwtTtlSeconds && !/^\d+$/.test(rawJwtTtlSeconds)) {
  throw new Error('JWT_TTL_SECONDS debe contener únicamente dígitos decimales');
}

const jwtTtlSeconds = hasJwtTtlSeconds
  ? Number(rawJwtTtlSeconds)
  : DEFAULT_JWT_TTL_SECONDS;

if (!Number.isInteger(jwtTtlSeconds) || jwtTtlSeconds < 300 || jwtTtlSeconds > 604800) {
  throw new Error('JWT_TTL_SECONDS debe ser un entero entre 300 y 604800 segundos');
}

export const env = Object.freeze({
  nodeEnv,
  isProduction: nodeEnv === 'production',
  isTest: nodeEnv === 'test',
  port,
  mongodbUri,
  corsOrigin,
  csrfSecret,
  jwtSecret,
  jwtTtlSeconds,
});
