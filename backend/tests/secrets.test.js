import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertSecretsDiffer,
  assertValidSecret,
  isCanonicalBase64Url,
  MIN_SECRET_BYTES,
  MIN_SECRET_LENGTH,
} from '../src/config/secrets.js';

const VALID_SECRET = Buffer.alloc(32, 7).toString('base64url');
const OTHER_SECRET = Buffer.alloc(32, 8).toString('base64url');

describe('isCanonicalBase64Url', () => {
  it('acepta un secreto canónico de 32 bytes', () => {
    assert.equal(VALID_SECRET.length, MIN_SECRET_LENGTH);
    assert.equal(Buffer.from(VALID_SECRET, 'base64url').length, MIN_SECRET_BYTES);
    assert.equal(isCanonicalBase64Url(VALID_SECRET), true);
  });

  it('rechaza valores ausentes o de tipo incorrecto', () => {
    assert.equal(isCanonicalBase64Url(undefined), false);
    assert.equal(isCanonicalBase64Url(null), false);
    assert.equal(isCanonicalBase64Url(123), false);
    assert.equal(isCanonicalBase64Url(''), false);
  });

  it('rechaza secretos de menos de 32 bytes', () => {
    const shortSecret = Buffer.alloc(31, 7).toString('base64url');

    assert.equal(isCanonicalBase64Url(shortSecret), false);
  });

  it('rechaza padding y espacios', () => {
    assert.equal(isCanonicalBase64Url(`${VALID_SECRET}=`), false);
    assert.equal(isCanonicalBase64Url(` ${VALID_SECRET}`), false);
    assert.equal(isCanonicalBase64Url(`${VALID_SECRET} `), false);
  });

  it('rechaza caracteres fuera de base64url', () => {
    assert.equal(
      isCanonicalBase64Url(`${VALID_SECRET.slice(0, -1)}+`),
      false,
    );
  });

  it('rechaza longitudes incompatibles con base64', () => {
    assert.equal(isCanonicalBase64Url(`${VALID_SECRET}AA`), false);
  });

  it('rechaza representaciones no canónicas', () => {
    const nonCanonical = `${VALID_SECRET.slice(0, -1)}d`;

    assert.equal(Buffer.from(nonCanonical, 'base64url').length, 32);
    assert.equal(isCanonicalBase64Url(nonCanonical), false);
  });
});

describe('assertValidSecret', () => {
  it('devuelve el secreto cuando es válido', () => {
    assert.equal(assertValidSecret('CSRF_SECRET', VALID_SECRET), VALID_SECRET);
  });

  it('falla cuando el secreto no está definido', () => {
    assert.throws(
      () => assertValidSecret('CSRF_SECRET', undefined),
      /CSRF_SECRET es obligatorio/,
    );
  });

  it('falla cuando el secreto no es canónico', () => {
    assert.throws(
      () => assertValidSecret('CSRF_SECRET', `${VALID_SECRET}=`),
      /CSRF_SECRET debe ser base64url canónico/,
    );
  });
});

describe('assertSecretsDiffer', () => {
  it('acepta secretos diferentes', () => {
    assert.doesNotThrow(() =>
      assertSecretsDiffer('CSRF_SECRET', VALID_SECRET, 'JWT_SECRET', OTHER_SECRET),
    );
  });

  it('rechaza secretos iguales', () => {
    assert.throws(
      () =>
        assertSecretsDiffer(
          'CSRF_SECRET',
          VALID_SECRET,
          'JWT_SECRET',
          VALID_SECRET,
        ),
      /CSRF_SECRET y JWT_SECRET deben ser diferentes/,
    );
  });
});
