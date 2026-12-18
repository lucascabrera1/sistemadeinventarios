import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildSessionCookieOptions,
  getClearSessionCookieOptions,
  getSessionCookieName,
  getSessionCookieOptions,
  SESSION_COOKIE_NAME,
} from '../src/config/cookies.js';
import { env } from '../src/config/env.js';
import { isCanonicalBase64Url } from '../src/config/secrets.js';

const getDatabaseNameFromUri = (uri) => {
  const { pathname } = new URL(uri);
  return decodeURIComponent(pathname.slice(1));
};

describe('configuración de entorno', () => {
  it('carga un JWT_SECRET válido y distinto de CSRF_SECRET', () => {
    assert.equal(isCanonicalBase64Url(env.jwtSecret), true);
    assert.notEqual(env.jwtSecret, env.csrfSecret);
  });

  it('usa la base de datos de test y no la principal', () => {
    assert.equal(env.isTest, true);
    assert.ok(process.env.MONGODB_URI);

    const testDatabase = getDatabaseNameFromUri(env.mongodbUri);
    const mainDatabase = getDatabaseNameFromUri(process.env.MONGODB_URI);

    assert.equal(testDatabase, 'inventario_test');
    assert.notEqual(testDatabase, mainDatabase);
  });

  it('expone un TTL de JWT válido', () => {
    assert.equal(Number.isInteger(env.jwtTtlSeconds), true);
    assert.ok(env.jwtTtlSeconds >= 300);
    assert.ok(env.jwtTtlSeconds <= 604800);
  });
});

describe('cookie de sesión', () => {
  it('usa el nombre correcto según el entorno', () => {
    assert.equal(getSessionCookieName(false), 'app_session');
    assert.equal(getSessionCookieName(true), '__Host-app_session');
    assert.equal(SESSION_COOKIE_NAME, 'app_session');
  });

  it('construye opciones seguras en producción', () => {
    const options = buildSessionCookieOptions({
      isProduction: true,
      maxAge: 1000,
    });

    assert.deepEqual(options, {
      httpOnly: true,
      sameSite: 'strict',
      secure: true,
      path: '/',
      maxAge: 1000,
    });
  });

  it('construye opciones de desarrollo', () => {
    const options = buildSessionCookieOptions({
      isProduction: false,
      maxAge: 1000,
    });

    assert.equal(options.httpOnly, true);
    assert.equal(options.sameSite, 'strict');
    assert.equal(options.secure, false);
    assert.equal(options.path, '/');
    assert.equal(options.maxAge, 1000);
  });

  it('aplica el TTL actual a la cookie de sesión', () => {
    const options = getSessionCookieOptions();

    assert.equal(options.maxAge, env.jwtTtlSeconds * 1000);
    assert.equal(options.secure, env.isProduction);
  });

  it('construye opciones de borrado', () => {
    const options = getClearSessionCookieOptions();

    assert.equal(options.httpOnly, true);
    assert.equal(options.sameSite, 'strict');
    assert.equal(options.path, '/');
    assert.equal(options.maxAge, 0);
  });
});
