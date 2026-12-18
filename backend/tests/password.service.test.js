import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import bcrypt from 'bcryptjs';
import {
  assertPassword,
  BCRYPT_ROUNDS,
  hashPassword,
  PASSWORD_MAX_BYTES,
  verifyPassword,
} from '../src/services/password.service.js';
import { ApiError } from '../src/utils/ApiError.js';

const isPasswordError = (error) =>
  error instanceof ApiError &&
  error.statusCode === 422 &&
  error.code === 'PASSWORD_INVALID';

describe('assertPassword', () => {
  it('acepta contraseñas de 8 caracteres o más', () => {
    assert.equal(assertPassword('12345678'), '12345678');
    assert.doesNotThrow(() => assertPassword('😀'.repeat(8)));
  });

  it('rechaza contraseñas demasiado cortas', () => {
    assert.throws(() => assertPassword('1234567'), isPasswordError);
  });

  it('rechaza valores que no sean string', () => {
    for (const value of [undefined, null, 123, true]) {
      assert.throws(() => assertPassword(value), isPasswordError);
    }
  });

  it('no recorta ni trunca la contraseña', () => {
    const password = '  contraseña con espacios  ';

    assert.equal(assertPassword(password), password);
  });

  it('respeta el máximo de 72 bytes UTF-8', () => {
    const maxPassword = '😀'.repeat(18);

    assert.equal(Buffer.byteLength(maxPassword, 'utf8'), PASSWORD_MAX_BYTES);
    assert.doesNotThrow(() => assertPassword(maxPassword));
    assert.throws(() => assertPassword(`${maxPassword}😀`), isPasswordError);
  });
});

describe('hashPassword', () => {
  it('genera un hash bcrypt y no trunca contraseñas con espacios', async () => {
    const password = '  contraseña segura  ';
    const passwordHash = await hashPassword(password);

    assert.notEqual(passwordHash, password);
    assert.equal(bcrypt.getRounds(passwordHash), BCRYPT_ROUNDS);
    assert.equal(await verifyPassword(password, passwordHash), true);
    assert.equal(await verifyPassword(password.trim(), passwordHash), false);
  });

  it('rechaza contraseñas inválidas sin generar hash', async () => {
    await assert.rejects(hashPassword('corta'), isPasswordError);
    await assert.rejects(hashPassword(12345678), isPasswordError);
  });

  it('no permite verificar con una contraseña que exceda 72 bytes', async () => {
    const maxPassword = 'a'.repeat(PASSWORD_MAX_BYTES);
    const passwordHash = await hashPassword(maxPassword);

    assert.equal(await verifyPassword(maxPassword, passwordHash), true);
    assert.equal(await verifyPassword(`${maxPassword}b`, passwordHash), false);
  });
});

describe('verifyPassword', () => {
  it('devuelve false para contraseñas incorrectas o entradas inválidas', async () => {
    const passwordHash = await hashPassword('contraseña-correcta');

    assert.equal(await verifyPassword('contraseña-incorrecta', passwordHash), false);
    assert.equal(await verifyPassword('contraseña-correcta', 'hash-invalido'), false);
    assert.equal(await verifyPassword(undefined, passwordHash), false);
    assert.equal(await verifyPassword('contraseña-correcta', undefined), false);
  });
});
