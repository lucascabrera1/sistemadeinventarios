import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCookieHeader } from '../src/utils/cookies.js';

describe('parseCookieHeader', () => {
  it('devuelve cookies y duplicados vacíos sin header', () => {
    for (const header of [undefined, null, '', 123]) {
      const { cookies, duplicates } = parseCookieHeader(header);

      assert.equal(Object.keys(cookies).length, 0);
      assert.equal(duplicates.size, 0);
      assert.equal(Object.getPrototypeOf(cookies), null);
    }
  });

  it('parsea múltiples cookies y conserva valores vacíos', () => {
    const { cookies, duplicates } = parseCookieHeader('a=1; b=two; c=');

    assert.equal(cookies.a, '1');
    assert.equal(cookies.b, 'two');
    assert.equal(cookies.c, '');
    assert.equal(duplicates.size, 0);
  });

  it('no decodifica valores', () => {
    const { cookies } = parseCookieHeader('token=a%2Fb%20c');

    assert.equal(cookies.token, 'a%2Fb%20c');
  });

  it('conserva el primer separador dentro del valor', () => {
    const { cookies } = parseCookieHeader('token=a=b=c');

    assert.equal(cookies.token, 'a=b=c');
  });

  it('detecta cookies duplicadas y conserva el último valor', () => {
    const { cookies, duplicates } = parseCookieHeader('a=1; a=2; b=3');

    assert.equal(cookies.a, '2');
    assert.equal(cookies.b, '3');
    assert.equal(duplicates.has('a'), true);
    assert.equal(duplicates.has('b'), false);
  });

  it('ignora nombres inválidos, segmentos vacíos y sin separador', () => {
    const { cookies } = parseCookieHeader(
      'bad name=1; ok=2; =3; noequals; __Host-x=4',
    );

    assert.equal(Object.hasOwn(cookies, 'bad name'), false);
    assert.equal(cookies.ok, '2');
    assert.equal(Object.hasOwn(cookies, ''), false);
    assert.equal(Object.hasOwn(cookies, 'noequals'), false);
    assert.equal(cookies['__Host-x'], '4');
  });

  it('recorta espacios del nombre pero no del valor', () => {
    const { cookies } = parseCookieHeader(' a = 1 ');

    assert.equal(cookies.a, ' 1 ');
  });
});
