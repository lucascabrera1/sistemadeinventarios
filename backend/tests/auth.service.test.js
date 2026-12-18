import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import bcrypt from 'bcryptjs';
import User from '../src/models/User.js';
import { authenticateCredentials } from '../src/services/auth.service.js';
import {
  BCRYPT_ROUNDS,
  hashPassword,
} from '../src/services/password.service.js';
import { ApiError } from '../src/utils/ApiError.js';

const USER_ID = '507f1f77bcf86cd799439011';
const PASSWORD = '  contraseña de prueba  ';
const PASSWORD_HASH = await hashPassword(PASSWORD);

const createUser = (overrides = {}) => ({
  _id: USER_ID,
  name: 'Usuario de prueba',
  email: 'usuario@example.com',
  role: 'empleado',
  active: true,
  passwordHash: PASSWORD_HASH,
  ...overrides,
});

const isApiError = (statusCode, code) => (error) =>
  error instanceof ApiError &&
  error.statusCode === statusCode &&
  error.code === code;

const isInvalidCredentials = isApiError(401, 'AUTH_INVALID_CREDENTIALS');
const isValidationError = isApiError(422, 'VALIDATION_ERROR');

let originalFindOne;
let findOneCalls;
let lastFilter;
let lastProjection;

const stubUserQuery = ({
  user = null,
  findError = null,
  leanError = null,
} = {}) => {
  findOneCalls = 0;
  lastFilter = null;
  lastProjection = null;

  User.findOne = (filter) => {
    findOneCalls += 1;
    lastFilter = filter;

    if (findError) {
      throw findError;
    }

    return {
      select(projection) {
        lastProjection = projection;
        return this;
      },
      lean() {
        if (leanError) {
          return Promise.reject(leanError);
        }

        return Promise.resolve(user);
      },
    };
  };
};

beforeEach(() => {
  originalFindOne = User.findOne;
});

afterEach(() => {
  User.findOne = originalFindOne;
});

describe('authenticateCredentials', () => {
  it('normaliza el email y devuelve solo los datos públicos del usuario', async () => {
    stubUserQuery({ user: createUser() });

    const result = await authenticateCredentials({
      email: '  USUARIO@Example.COM  ',
      password: PASSWORD,
    });

    assert.deepEqual(result, {
      id: USER_ID,
      name: 'Usuario de prueba',
      email: 'usuario@example.com',
      role: 'empleado',
    });
    assert.deepEqual(lastFilter, {
      email: 'usuario@example.com',
    });
    assert.equal(lastProjection, '+passwordHash');
    assert.equal(findOneCalls, 1);
    assert.equal(Object.hasOwn(result, 'passwordHash'), false);
    assert.equal(Object.hasOwn(result, 'active'), false);
  });

  it('no recorta ni transforma la contraseña', async () => {
    stubUserQuery({ user: createUser() });

    await assert.doesNotReject(
      authenticateCredentials({
        email: 'usuario@example.com',
        password: PASSWORD,
      }),
    );
    await assert.rejects(
      authenticateCredentials({
        email: 'usuario@example.com',
        password: PASSWORD.trim(),
      }),
      isInvalidCredentials,
    );
  });

  it('rechaza una contraseña incorrecta con el error genérico', async () => {
    stubUserQuery({ user: createUser() });

    await assert.rejects(
      authenticateCredentials({
        email: 'usuario@example.com',
        password: 'contraseña incorrecta',
      }),
      (error) =>
        isInvalidCredentials(error) &&
        error.message === 'Credenciales inválidas',
    );
  });

  it('rechaza un email inexistente con el mismo error genérico', async () => {
    stubUserQuery({ user: null });

    await assert.rejects(
      authenticateCredentials({
        email: 'nadie@example.com',
        password: PASSWORD,
      }),
      isInvalidCredentials,
    );
  });

  it('usa un hash ficticio bcrypt válido de costo 12 cuando no existe el usuario', async () => {
    stubUserQuery({ user: null });

    const originalCompare = bcrypt.compare;
    let comparedHash = null;

    bcrypt.compare = async (_password, passwordHash) => {
      comparedHash = passwordHash;
      return false;
    };

    try {
      await assert.rejects(
        authenticateCredentials({
          email: 'nadie@example.com',
          password: PASSWORD,
        }),
        isInvalidCredentials,
      );
    } finally {
      bcrypt.compare = originalCompare;
    }

    assert.equal(typeof comparedHash, 'string');
    assert.equal(bcrypt.getRounds(comparedHash), BCRYPT_ROUNDS);
  });

  it('rechaza usuarios inactivos con el error genérico', async () => {
    stubUserQuery({
      user: createUser({ active: false }),
    });

    await assert.rejects(
      authenticateCredentials({
        email: 'usuario@example.com',
        password: PASSWORD,
      }),
      isInvalidCredentials,
    );
  });

  it('rechaza un usuario sin passwordHash con el error genérico', async () => {
    stubUserQuery({
      user: createUser({ passwordHash: undefined }),
    });

    await assert.rejects(
      authenticateCredentials({
        email: 'usuario@example.com',
        password: PASSWORD,
      }),
      isInvalidCredentials,
    );
  });

  it('rechaza emails inválidos sin consultar el modelo User', async () => {
    stubUserQuery();

    for (const email of [undefined, null, '', 'sin-arroba', 123]) {
      await assert.rejects(
        authenticateCredentials({
          email,
          password: PASSWORD,
        }),
        isValidationError,
      );
    }

    assert.equal(findOneCalls, 0);
  });

  it('rechaza contraseñas que no sean texto sin consultar el modelo User', async () => {
    stubUserQuery();

    for (const password of [undefined, null, 123, true]) {
      await assert.rejects(
        authenticateCredentials({
          email: 'usuario@example.com',
          password,
        }),
        isValidationError,
      );
    }

    assert.equal(findOneCalls, 0);
  });

  it('propaga errores de MongoDB ocurridos al iniciar la consulta', async () => {
    const databaseError = new Error('fallo de MongoDB');
    stubUserQuery({ findError: databaseError });

    await assert.rejects(
      authenticateCredentials({
        email: 'usuario@example.com',
        password: PASSWORD,
      }),
      (error) => error === databaseError,
    );
  });

  it('propaga errores de MongoDB ocurridos al resolver la consulta', async () => {
    const databaseError = new Error('fallo de MongoDB');
    stubUserQuery({ leanError: databaseError });

    await assert.rejects(
      authenticateCredentials({
        email: 'usuario@example.com',
        password: PASSWORD,
      }),
      (error) => error === databaseError,
    );
  });
});
