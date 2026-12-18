import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EMAIL_MAX_LENGTH,
  isValidEmail,
  normalizeEmail,
} from '../src/utils/email.js';

describe('normalizeEmail', () => {
  it('elimina espacios externos y convierte a minúsculas', () => {
    assert.equal(normalizeEmail('  User@Example.COM  '), 'user@example.com');
  });

  it('devuelve valores no string sin transformarlos', () => {
    for (const value of [undefined, null, 123, true]) {
      assert.equal(normalizeEmail(value), value);
    }
  });
});

describe('isValidEmail', () => {
  it('acepta emails válidos y normaliza antes de validar', () => {
    assert.equal(isValidEmail('user@example.com'), true);
    assert.equal(isValidEmail('  USER@EXAMPLE.COM  '), true);
    assert.equal(isValidEmail('nombre.apellido+etiqueta@dominio.com'), true);
  });

  it('rechaza emails inválidos o de tipo incorrecto', () => {
    for (const value of [
      undefined,
      null,
      123,
      '',
      'usuario',
      'usuario@',
      '@dominio.com',
      'usuario@dominio',
      'usuario @dominio.com',
      'usuario@dominio .com',
    ]) {
      assert.equal(isValidEmail(value), false);
    }
  });

  it('respeta el máximo de 254 caracteres', () => {
    const maxLengthEmail = `${'a'.repeat(EMAIL_MAX_LENGTH - 7)}@ex.com`;
    const tooLongEmail = `${'a'.repeat(EMAIL_MAX_LENGTH - 6)}@ex.com`;

    assert.equal(maxLengthEmail.length, EMAIL_MAX_LENGTH);
    assert.equal(isValidEmail(maxLengthEmail), true);
    assert.equal(isValidEmail(tooLongEmail), false);
  });
});
