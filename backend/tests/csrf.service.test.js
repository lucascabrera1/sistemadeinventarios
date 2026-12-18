import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  issueAnonymousCsrf,
  resolveCsrfToken,
  rotateForLogin,
  rotateForLogout,
  validateAnonymousCsrf,
  validateAuthenticatedCsrf,
} from '../src/services/csrf.service.js';
import { parseCsrfCookie } from '../src/utils/csrf.js';

const SECRET = Buffer.alloc(32, 11).toString('base64url');
const JTI = '123e4567-e89b-12d3-a456-426614174000';
const OTHER_JTI = '123e4567-e89b-12d3-a456-426614174001';

const getRawToken = (cookieValue) => parseCsrfCookie(cookieValue).rawToken;

describe('issueAnonymousCsrf', () => {
  it('emite una cookie anónima cuando no existe cookie previa', () => {
    const result = issueAnonymousCsrf({ secret: SECRET });

    assert.equal(result.shouldSetCookie, true);
    assert.equal(parseCsrfCookie(result.cookieValue).prefix, 'anon');
    assert.equal(
      validateAnonymousCsrf({
        cookieValue: result.cookieValue,
        headerToken: result.rawToken,
        secret: SECRET,
      }),
      true,
    );
  });

  it('reutiliza una cookie anónima válida', () => {
    const first = issueAnonymousCsrf({ secret: SECRET });
    const second = issueAnonymousCsrf({
      currentCookieValue: first.cookieValue,
      secret: SECRET,
    });

    assert.equal(second.shouldSetCookie, false);
    assert.equal(second.cookieValue, first.cookieValue);
    assert.equal(second.rawToken, first.rawToken);
  });

  it('rota una cookie anónima alterada', () => {
    const first = issueAnonymousCsrf({ secret: SECRET });
    const tampered = `${first.cookieValue.slice(0, -1)}${
      first.cookieValue.endsWith('A') ? 'B' : 'A'
    }`;
    const second = issueAnonymousCsrf({
      currentCookieValue: tampered,
      secret: SECRET,
    });

    assert.equal(second.shouldSetCookie, true);
    assert.notEqual(second.cookieValue, first.cookieValue);
  });

  it('rota una cookie jwt cuando se pide una anónima', () => {
    const jwt = rotateForLogin({ jti: JTI, secret: SECRET });
    const result = issueAnonymousCsrf({
      currentCookieValue: jwt.cookieValue,
      secret: SECRET,
    });

    assert.equal(result.shouldSetCookie, true);
    assert.equal(parseCsrfCookie(result.cookieValue).prefix, 'anon');
  });
});

describe('rotación de tokens', () => {
  it('crea y valida un token vinculado al jti', () => {
    const token = rotateForLogin({ jti: JTI, secret: SECRET });

    assert.equal(parseCsrfCookie(token.cookieValue).binding, `jwt.${JTI}`);
    assert.equal(
      validateAuthenticatedCsrf({
        cookieValue: token.cookieValue,
        headerToken: token.rawToken,
        jti: JTI,
        secret: SECRET,
      }),
      true,
    );
    assert.equal(
      validateAnonymousCsrf({
        cookieValue: token.cookieValue,
        headerToken: token.rawToken,
        secret: SECRET,
      }),
      false,
    );
  });

  it('rechaza un jti distinto', () => {
    const token = rotateForLogin({ jti: JTI, secret: SECRET });

    assert.equal(
      validateAuthenticatedCsrf({
        cookieValue: token.cookieValue,
        headerToken: token.rawToken,
        jti: OTHER_JTI,
        secret: SECRET,
      }),
      false,
    );
  });

  it('crea una cookie anónima al cerrar sesión', () => {
    const token = rotateForLogout({ secret: SECRET });

    assert.equal(parseCsrfCookie(token.cookieValue).prefix, 'anon');
    assert.equal(
      validateAnonymousCsrf({
        cookieValue: token.cookieValue,
        headerToken: token.rawToken,
        secret: SECRET,
      }),
      true,
    );
  });

  it('rechaza una cookie anónima como autenticada', () => {
    const token = issueAnonymousCsrf({ secret: SECRET });

    assert.equal(
      validateAuthenticatedCsrf({
        cookieValue: token.cookieValue,
        headerToken: token.rawToken,
        jti: JTI,
        secret: SECRET,
      }),
      false,
    );
  });
});

describe('resolveCsrfToken', () => {
  it('resuelve el flujo anónimo y reutiliza la cookie', () => {
    const first = resolveCsrfToken({ secret: SECRET });
    const second = resolveCsrfToken({
      currentCookieValue: first.cookieValue,
      secret: SECRET,
    });

    assert.equal(first.shouldSetCookie, true);
    assert.equal(second.shouldSetCookie, false);
    assert.equal(second.rawToken, first.rawToken);
  });

  it('resuelve el flujo autenticado y rota al cambiar de jti', () => {
    const first = resolveCsrfToken({ jti: JTI, secret: SECRET });
    const reused = resolveCsrfToken({
      currentCookieValue: first.cookieValue,
      jti: JTI,
      secret: SECRET,
    });
    const rotated = resolveCsrfToken({
      currentCookieValue: first.cookieValue,
      jti: OTHER_JTI,
      secret: SECRET,
    });

    assert.equal(first.shouldSetCookie, true);
    assert.equal(reused.shouldSetCookie, false);
    assert.equal(rotated.shouldSetCookie, true);
    assert.equal(parseCsrfCookie(rotated.cookieValue).id, OTHER_JTI);
  });

  it('reutiliza el header token derivado de la cookie', () => {
    const token = resolveCsrfToken({ secret: SECRET });

    assert.equal(getRawToken(token.cookieValue), token.rawToken);
  });
});
