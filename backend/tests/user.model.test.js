import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import User, { USER_ROLES } from '../src/models/User.js';
import { EMAIL_MAX_LENGTH } from '../src/utils/email.js';

const buildUser = (overrides = {}) =>
  new User({
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    passwordHash: 'hash-de-prueba',
    ...overrides,
  });

const isValidationErrorFor = (field) => (error) =>
  error.name === 'ValidationError' && Boolean(error.errors[field]);

describe('modelo User', () => {
  it('valida y normaliza nombre y email', async () => {
    const user = buildUser({
      name: '  Ada Lovelace  ',
      email: '  ADA@EXAMPLE.COM  ',
      role: 'admin',
    });

    await user.validate();

    assert.equal(user.name, 'Ada Lovelace');
    assert.equal(user.email, 'ada@example.com');
    assert.equal(user.role, 'admin');
  });

  it('asigna el rol empleado por defecto', async () => {
    const user = buildUser({ role: undefined });

    await user.validate();

    assert.equal(user.role, 'empleado');
    assert.deepEqual([...USER_ROLES], ['admin', 'empleado']);
  });

  it('activa los usuarios nuevos por defecto', async () => {
    const user = buildUser();

    await user.validate();

    assert.equal(user.active, true);
  });

  it('acepta active false', async () => {
    const user = buildUser({ active: false });

    await user.validate();

    assert.equal(user.active, false);
  });

  it('rechaza valores inválidos para active', async () => {
    for (const active of ['no-booleano', 2, null]) {
      await assert.rejects(
        buildUser({ active }).validate(),
        isValidationErrorFor('active'),
      );
    }
  });

  it('exige nombre entre 2 y 80 caracteres después del trim', async () => {
    await assert.rejects(
      buildUser({ name: ' A ' }).validate(),
      isValidationErrorFor('name'),
    );
    await assert.rejects(
      buildUser({ name: 'a'.repeat(81) }).validate(),
      isValidationErrorFor('name'),
    );

    const validUser = buildUser({ name: 'a'.repeat(80) });

    await validUser.validate();
  });

  it('rechaza emails inválidos o demasiado largos', async () => {
    await assert.rejects(
      buildUser({ email: 'no-es-un-email' }).validate(),
      isValidationErrorFor('email'),
    );
    await assert.rejects(
      buildUser({ email: `${'a'.repeat(EMAIL_MAX_LENGTH - 6)}@ex.com` }).validate(),
      isValidationErrorFor('email'),
    );
  });

  it('exige passwordHash y no lo selecciona por defecto', async () => {
    await assert.rejects(
      buildUser({ passwordHash: undefined }).validate(),
      isValidationErrorFor('passwordHash'),
    );

    assert.equal(User.schema.path('passwordHash').options.select, false);
  });

  it('rechaza roles fuera del enum', async () => {
    await assert.rejects(
      buildUser({ role: 'superadmin' }).validate(),
      isValidationErrorFor('role'),
    );
  });

  it('oculta passwordHash al serializar', () => {
    const user = buildUser();
    const json = user.toJSON();
    const object = user.toObject();

    assert.equal(Object.hasOwn(json, 'passwordHash'), false);
    assert.equal(Object.hasOwn(object, 'passwordHash'), false);
    assert.equal(json.email, 'ada@example.com');
  });

  it('declara email único y timestamps', () => {
    const emailIndex = User.schema
      .indexes()
      .find(([fields]) => fields.email === 1);

    assert.ok(emailIndex);
    assert.equal(emailIndex[1].unique, true);
    assert.equal(User.schema.options.timestamps, true);
  });
});
