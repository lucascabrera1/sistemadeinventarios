import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import RevokedToken from '../src/models/RevokedToken.js';

const JTI = '123e4567-e89b-12d3-a456-426614174000';
const FUTURE_DATE = new Date(Date.now() + 60_000);

const buildRevokedToken = (overrides = {}) =>
  new RevokedToken({
    jti: JTI,
    expiresAt: FUTURE_DATE,
    ...overrides,
  });

const isValidationErrorFor = (field) => (error) =>
  error.name === 'ValidationError' && Boolean(error.errors[field]);

describe('modelo RevokedToken', () => {
  it('valida un registro de revocación', async () => {
    const revokedToken = buildRevokedToken();

    await revokedToken.validate();

    assert.equal(revokedToken.jti, JTI);
    assert.equal(revokedToken.expiresAt.getTime(), FUTURE_DATE.getTime());
  });

  it('exige jti y expiresAt', async () => {
    await assert.rejects(
      buildRevokedToken({ jti: undefined }).validate(),
      isValidationErrorFor('jti'),
    );
    await assert.rejects(
      buildRevokedToken({ expiresAt: undefined }).validate(),
      isValidationErrorFor('expiresAt'),
    );
  });

  it('rechaza jti con formato inválido', async () => {
    for (const jti of ['corto', 'con espacios en el jti', 'jti.invalido']) {
      await assert.rejects(
        buildRevokedToken({ jti }).validate(),
        isValidationErrorFor('jti'),
      );
    }
  });

  it('declara jti único e índice TTL sobre expiresAt', () => {
    const indexes = RevokedToken.schema.indexes();
    const jtiIndex = indexes.find(([fields]) => fields.jti === 1);
    const ttlIndex = indexes.find(([fields]) => fields.expiresAt === 1);

    assert.ok(jtiIndex);
    assert.equal(jtiIndex[1].unique, true);
    assert.ok(ttlIndex);
    assert.equal(ttlIndex[1].expireAfterSeconds, 0);
  });
});
