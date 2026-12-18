import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createAnonymousBinding,
  createCsrfToken,
  createJtiBinding,
  isAnonymousBinding,
  isJtiBinding,
  parseCsrfCookie,
  safeEqual,
  verifyCsrfCookie,
} from '../src/utils/csrf.js';

const SECRET = Buffer.alloc(32, 9).toString('base64url');

describe('bindings CSRF', () => {
  it('crea bindings anónimos con id de 32 bytes', () => {
    const binding = createAnonymousBinding();

    assert.match(binding, /^anon\.[A-Za-z0-9_-]{43}$/);
    assert.equal(isAnonymousBinding(binding), true);
    assert.equal(isJtiBinding(binding), false);
  });

  it('crea bindings jwt a partir del jti', () => {
    const binding = createJtiBinding('jti-de-prueba');

    assert.equal(binding, 'jwt.jti-de-prueba');
    assert.equal(isJtiBinding(binding), true);
    assert.equal(isAnonymousBinding(binding), false);
  });

  it('rechaza jti inválidos', () => {
    for (const jti of [undefined, null, '', 'a.b', 'a b', 123]) {
      assert.throws(() => createJtiBinding(jti), /jti inválido/);
    }
  });
});

describe('createCsrfToken', () => {
  it('crea token con rawToken de 43 caracteres y cookie de 4 partes', () => {
    const binding = createAnonymousBinding();
    const token = createCsrfToken(binding, SECRET);

    assert.equal(token.binding, binding);
    assert.equal(token.rawToken.length, 43);
    assert.equal(token.cookieValue.split('.').length, 4);
  });

  it('rechaza bindings y secretos inválidos', () => {
    assert.throws(
      () => createCsrfToken('anon.short', SECRET),
      /Binding CSRF inválido/,
    );
    assert.throws(
      () => createCsrfToken(createAnonymousBinding(), ''),
      /CSRF_SECRET inválido/,
    );
  });
});

describe('parseCsrfCookie', () => {
  it('parsea una cookie válida', () => {
    const token = createCsrfToken(createAnonymousBinding(), SECRET);
    const parsed = parseCsrfCookie(token.cookieValue);

    assert.equal(parsed.prefix, 'anon');
    assert.equal(parsed.binding, token.binding);
    assert.equal(parsed.rawToken, token.rawToken);
  });

  it('devuelve null para valores malformados', () => {
    const binding = createAnonymousBinding();
    const token = createCsrfToken(binding, SECRET);

    for (const value of [
      undefined,
      null,
      '',
      'anon',
      'anon.a.b',
      'bad.abc.raw.sig',
      'anon.short.raw.sig',
      `anon.${binding.split('.')[1]}.short.sig`,
      `anon.${binding.split('.')[1]}.${token.rawToken}.short`,
    ]) {
      assert.equal(parseCsrfCookie(value), null);
    }
  });
});

describe('verifyCsrfCookie', () => {
  it('acepta cookie y header que coinciden', () => {
    const token = createCsrfToken(createAnonymousBinding(), SECRET);

    assert.equal(
      verifyCsrfCookie({
        cookieValue: token.cookieValue,
        headerToken: token.rawToken,
        expectedBinding: token.binding,
        secret: SECRET,
      }),
      true,
    );
  });

  it('rechaza header distinto, binding distinto o firma alterada', () => {
    const token = createCsrfToken(createAnonymousBinding(), SECRET);
    const tamperedSignature = `${token.cookieValue.slice(0, -1)}${
      token.cookieValue.endsWith('A') ? 'B' : 'A'
    }`;

    assert.equal(
      verifyCsrfCookie({
        cookieValue: token.cookieValue,
        headerToken: 'A'.repeat(43),
        expectedBinding: token.binding,
        secret: SECRET,
      }),
      false,
    );

    assert.equal(
      verifyCsrfCookie({
        cookieValue: token.cookieValue,
        headerToken: token.rawToken,
        expectedBinding: createAnonymousBinding(),
        secret: SECRET,
      }),
      false,
    );

    assert.equal(
      verifyCsrfCookie({
        cookieValue: tamperedSignature,
        headerToken: token.rawToken,
        expectedBinding: token.binding,
        secret: SECRET,
      }),
      false,
    );
  });

  it('rechaza header ausente o cookie malformada', () => {
    const token = createCsrfToken(createAnonymousBinding(), SECRET);

    assert.equal(
      verifyCsrfCookie({
        cookieValue: token.cookieValue,
        headerToken: undefined,
        expectedBinding: token.binding,
        secret: SECRET,
      }),
      false,
    );

    assert.equal(
      verifyCsrfCookie({
        cookieValue: 'malformada',
        headerToken: token.rawToken,
        expectedBinding: token.binding,
        secret: SECRET,
      }),
      false,
    );
  });
});

describe('safeEqual', () => {
  it('compara strings en tiempo constante', () => {
    assert.equal(safeEqual('abc', 'abc'), true);
    assert.equal(safeEqual('abc', 'abd'), false);
    assert.equal(safeEqual('abc', 'abcd'), false);
    assert.equal(safeEqual(undefined, 'abc'), false);
  });
});
