import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import mongoose from 'mongoose';
import {
  createFirstAdmin,
  validateBootstrapIdentity,
} from '../src/services/bootstrap.service.js';

describe('validación de identidad del bootstrap', () => {
  it('normaliza nombre y email', () => {
    assert.deepEqual(
      validateBootstrapIdentity({
        name: '  Administrador  ',
        email: '  Admin@Example.com ',
      }),
      {
        name: 'Administrador',
        email: 'admin@example.com',
      },
    );
  });

  it('rechaza nombres inválidos', () => {
    for (const name of [undefined, null, 123, '', ' a ', 'x'.repeat(81)]) {
      assert.throws(
        () =>
          validateBootstrapIdentity({
            name,
            email: 'admin@example.com',
          }),
        (error) =>
          error.code === 'VALIDATION_ERROR' &&
          error.details?.[0]?.field === 'name',
      );
    }
  });

  it('rechaza emails inválidos', () => {
    for (const email of [undefined, null, 123, '', 'sin-arroba', 'a@b']) {
      assert.throws(
        () =>
          validateBootstrapIdentity({
            name: 'Administrador',
            email,
          }),
        (error) =>
          error.code === 'VALIDATION_ERROR' &&
          error.details?.[0]?.field === 'email',
      );
    }
  });

  it('rechaza un identificador de bootstrap inválido antes de tocar MongoDB', async () => {
    await assert.rejects(
      createFirstAdmin({
        name: 'Administrador',
        email: 'admin@example.com',
        password: 'password-seguro',
        bootstrapId: ' ',
      }),
      (error) => error.code === 'BOOTSTRAP_STATE_INVALID',
    );
  });

  it('conserva el error original si falla el cierre de la sesión', async () => {
    const originalStartSession = mongoose.startSession;
    const originalWarn = console.warn;
    const warnings = [];

    mongoose.startSession = async () => ({
      withTransaction: async () => {
        throw new Error('fallo original del bootstrap');
      },
      endSession: async () => {
        throw new Error('fallo de cierre');
      },
    });
    console.warn = (message) => warnings.push(message);

    try {
      await assert.rejects(
        createFirstAdmin({
          name: 'Administrador',
          email: 'admin@example.com',
          password: 'password-seguro',
        }),
        /fallo original del bootstrap/,
      );
      assert.deepEqual(warnings, [
        'No se pudo cerrar la sesión de MongoDB del bootstrap.',
      ]);
    } finally {
      mongoose.startSession = originalStartSession;
      console.warn = originalWarn;
    }
  });
});
