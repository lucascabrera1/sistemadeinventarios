import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const TOKEN_BYTES = 32;
const ANONYMOUS_PREFIX = 'anon';
const JWT_PREFIX = 'jwt';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

const isValidToken = (value) =>
  typeof value === 'string' && TOKEN_PATTERN.test(value);

const isValidId = (value) =>
  typeof value === 'string' && value.length > 0 && ID_PATTERN.test(value);

const isValidJti = (value) => isValidId(value);

const sign = (binding, rawToken, secret) =>
  createHmac('sha256', secret)
    .update(`${binding}.${rawToken}`)
    .digest('base64url');

const safeEqual = (left, right) => {
  if (typeof left !== 'string' || typeof right !== 'string') {
    return false;
  }

  const leftBuffer = Buffer.from(left, 'utf8');
  const rightBuffer = Buffer.from(right, 'utf8');

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return timingSafeEqual(leftBuffer, rightBuffer);
};

const isValidBinding = (binding) => {
  if (typeof binding !== 'string') {
    return false;
  }

  const parts = binding.split('.');

  if (parts.length !== 2) {
    return false;
  }

  const [prefix, id] = parts;

  if (prefix !== ANONYMOUS_PREFIX && prefix !== JWT_PREFIX) {
    return false;
  }

  if (!isValidId(id)) {
    return false;
  }

  if (prefix === ANONYMOUS_PREFIX && !TOKEN_PATTERN.test(id)) {
    return false;
  }

  return true;
};

const createAnonymousBinding = () =>
  `${ANONYMOUS_PREFIX}.${randomBytes(TOKEN_BYTES).toString('base64url')}`;

const createJtiBinding = (jti) => {
  if (!isValidJti(jti)) {
    throw new Error('jti inválido');
  }

  return `${JWT_PREFIX}.${jti}`;
};

const createCsrfToken = (binding, secret) => {
  if (!isValidBinding(binding)) {
    throw new Error('Binding CSRF inválido');
  }

  if (typeof secret !== 'string' || secret.length === 0) {
    throw new Error('CSRF_SECRET inválido');
  }

  const rawToken = randomBytes(TOKEN_BYTES).toString('base64url');
  const signature = sign(binding, rawToken, secret);

  return {
    binding,
    rawToken,
    cookieValue: `${binding}.${rawToken}.${signature}`,
  };
};

const parseCsrfCookie = (cookieValue) => {
  if (typeof cookieValue !== 'string') {
    return null;
  }

  const parts = cookieValue.split('.');

  if (parts.length !== 4) {
    return null;
  }

  const [prefix, id, rawToken, signature] = parts;

  if (prefix !== ANONYMOUS_PREFIX && prefix !== JWT_PREFIX) {
    return null;
  }

  if (!isValidId(id)) {
    return null;
  }

  if (prefix === ANONYMOUS_PREFIX && !TOKEN_PATTERN.test(id)) {
    return null;
  }

  if (!isValidToken(rawToken) || !isValidToken(signature)) {
    return null;
  }

  return {
    prefix,
    id,
    binding: `${prefix}.${id}`,
    rawToken,
    signature,
  };
};

const verifyCsrfCookie = ({
  cookieValue,
  headerToken,
  expectedBinding,
  secret,
}) => {
  const parsed = parseCsrfCookie(cookieValue);

  if (!parsed) {
    return false;
  }

  if (typeof headerToken !== 'string' || headerToken.length === 0) {
    return false;
  }

  if (expectedBinding && parsed.binding !== expectedBinding) {
    return false;
  }

  if (!safeEqual(parsed.rawToken, headerToken)) {
    return false;
  }

  const expectedSignature = sign(parsed.binding, parsed.rawToken, secret);

  return safeEqual(parsed.signature, expectedSignature);
};

const isAnonymousBinding = (binding) =>
  typeof binding === 'string' &&
  binding.startsWith(`${ANONYMOUS_PREFIX}.`) &&
  isValidBinding(binding);

const isJtiBinding = (binding) =>
  typeof binding === 'string' &&
  binding.startsWith(`${JWT_PREFIX}.`) &&
  isValidBinding(binding);

export {
  createAnonymousBinding,
  createCsrfToken,
  createJtiBinding,
  isAnonymousBinding,
  isJtiBinding,
  parseCsrfCookie,
  safeEqual,
  verifyCsrfCookie,
};
