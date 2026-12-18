import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runCreateAdmin } from '../scripts/create-admin.js';
import User from '../src/models/User.js';

const VALID_URI =
  'mongodb://127.0.0.1:27018/inventario?replicaSet=rs0';

const CONNECTION = {
  host: '127.0.0.1',
  port: 27018,
  name: 'inventario',
};

const createTextPromptStub = (answers) => {
  const prompt = {
    questions: [],
    closed: false,
    ask: async (question) => {
      prompt.questions.push(question);
      return answers.shift();
    },
    close: () => {
      prompt.closed = true;
    },
  };

  return prompt;
};

const createDependencies = (overrides = {}) => {
  const state = {
    connected: 0,
    disconnected: 0,
    prompt: null,
    secretPrompts: [],
    createdPayloads: [],
  };

  const textPrompt = createTextPromptStub([
    'Administrador',
    'admin@example.com',
    's',
  ]);

  const dependencies = {
    uri: VALID_URI,
    connect: async () => {
      state.connected += 1;
      return CONNECTION;
    },
    disconnect: async () => {
      state.disconnected += 1;
    },
    initBootstrapState: async () => {},
    stateExists: async () => null,
    adminExists: async () => null,
    emailExists: async () => null,
    createTextPrompt: () => {
      state.prompt = textPrompt;
      return textPrompt;
    },
    promptSecret: async (prompt) => {
      state.secretPrompts.push(prompt);
      return 'password-seguro';
    },
    createFirstAdmin: async (payload) => {
      state.createdPayloads.push(payload);
      return {
        outcome: 'created',
        admin: {
          id: '507f1f77bcf86cd799439011',
          name: payload.name,
          email: payload.email,
          role: 'admin',
          active: true,
        },
      };
    },
    consumeBootstrap: async () => ({
      outcome: 'consumed',
      reason: 'existing-admin',
    }),
    ...overrides,
  };

  return { dependencies, state, textPrompt };
};

describe('orquestación del CLI create-admin', () => {
  it('rechaza la URI antes de conectar', async () => {
    const { dependencies, state } = createDependencies({
      uri: 'mongodb://127.0.0.1:27017/inventario?replicaSet=rs0',
    });

    await assert.rejects(
      runCreateAdmin(dependencies),
      (error) => error.code === 'TARGET_INVALID',
    );
    assert.equal(state.connected, 0);
    assert.equal(state.disconnected, 0);
  });

  it('rechaza la conexión real fuera del destino permitido', async () => {
    const { dependencies, state } = createDependencies({
      connect: async () => ({
        host: '127.0.0.1',
        port: 27017,
        name: 'inventario',
      }),
    });

    await assert.rejects(
      runCreateAdmin(dependencies),
      (error) => error.code === 'TARGET_CONNECTION_INVALID',
    );
    assert.equal(state.disconnected, 1);
  });

  it('no hace prompts si el bootstrap ya fue consumido', async () => {
    let promptCalled = false;
    const { dependencies, state } = createDependencies({
      stateExists: async () => ({ _id: 'test-bootstrap-state-exists' }),
      createTextPrompt: () => {
        promptCalled = true;
        return createTextPromptStub([]);
      },
    });

    const result = await runCreateAdmin(dependencies);

    assert.equal(result.outcome, 'already-consumed');
    assert.equal(promptCalled, false);
    assert.equal(state.disconnected, 1);
  });

  it('consume el bootstrap si ya existe un administrador', async () => {
    let consumeCalls = 0;
    const { dependencies, state } = createDependencies({
      adminExists: async () => ({ _id: 'admin-existente' }),
      consumeBootstrap: async () => {
        consumeCalls += 1;
        return { outcome: 'consumed', reason: 'existing-admin' };
      },
    });

    const result = await runCreateAdmin(dependencies);

    assert.equal(result.outcome, 'consumed');
    assert.equal(consumeCalls, 1);
    assert.equal(state.prompt, null);
    assert.equal(state.disconnected, 1);
  });

  it('considera suficiente un administrador inactivo', async () => {
    const originalExists = User.exists;
    const adminFilters = [];
    let consumeCalls = 0;

    User.exists = function patchedExists(filter, ...args) {
      if (filter?.role === 'admin') {
        adminFilters.push(filter);
        return Promise.resolve(
          filter.active === true ? null : { _id: 'admin-inactivo' },
        );
      }

      return originalExists.call(this, filter, ...args);
    };

    try {
      const { dependencies, state } = createDependencies({
        adminExists: undefined,
        consumeBootstrap: async () => {
          consumeCalls += 1;
          return { outcome: 'consumed', reason: 'existing-admin' };
        },
      });

      const result = await runCreateAdmin(dependencies);

      assert.equal(result.outcome, 'consumed');
      assert.equal(consumeCalls, 1);
      assert.deepEqual(adminFilters, [{ role: 'admin' }]);
      assert.equal(state.prompt, null);
      assert.equal(state.disconnected, 1);
    } finally {
      User.exists = originalExists;
    }
  });

  it('crea el administrador después de validar y confirmar', async () => {
    const { dependencies, state, textPrompt } =
      createDependencies();

    const result = await runCreateAdmin(dependencies);

    assert.equal(result.outcome, 'created');
    assert.equal(result.admin.email, 'admin@example.com');
    assert.deepEqual(state.createdPayloads, [
      {
        name: 'Administrador',
        email: 'admin@example.com',
        password: 'password-seguro',
      },
    ]);
    assert.deepEqual(state.secretPrompts, [
      'Contraseña: ',
      'Confirmar contraseña: ',
    ]);
    assert.equal(
      textPrompt.questions.some((question) =>
        question.includes('127.0.0.1:27018/inventario'),
      ),
      true,
    );
    assert.equal(textPrompt.closed, true);
    assert.equal(state.disconnected, 1);
  });

  it('informa consumo cuando createFirstAdmin devuelve outcome consumed', async () => {
    const { dependencies, state } = createDependencies({
      createFirstAdmin: async () => ({
        outcome: 'consumed',
        reason: 'existing-admin',
      }),
    });

    const result = await runCreateAdmin(dependencies);

    assert.equal(result.outcome, 'consumed');
    assert.equal(result.reason, 'existing-admin');
    assert.equal(result.admin, undefined);
    assert.match(result.message, /Bootstrap consumido/);
    assert.deepEqual(state.createdPayloads, []);
    assert.equal(state.disconnected, 1);
  });

  it('cancela sin pedir contraseña cuando la confirmación es negativa', async () => {
    const { dependencies, state } = createDependencies({
      createTextPrompt: () =>
        createTextPromptStub([
          'Administrador',
          'admin@example.com',
          'n',
        ]),
    });

    const result = await runCreateAdmin(dependencies);

    assert.equal(result.outcome, 'cancelled');
    assert.deepEqual(state.createdPayloads, []);
    assert.deepEqual(state.secretPrompts, []);
    assert.equal(state.disconnected, 1);
  });

  it('rechaza un email ya registrado antes de pedir contraseña', async () => {
    const { dependencies, state } = createDependencies({
      emailExists: async () => ({ _id: 'usuario-existente' }),
    });

    await assert.rejects(
      runCreateAdmin(dependencies),
      (error) => error.code === 'EMAIL_IN_USE',
    );
    assert.deepEqual(state.createdPayloads, []);
    assert.deepEqual(state.secretPrompts, []);
    assert.equal(state.disconnected, 1);
  });

  it('rechaza contraseñas distintas sin llamar al servicio', async () => {
    const secrets = ['password-seguro', 'otra-password'];
    const { dependencies, state } = createDependencies({
      promptSecret: async (prompt) => {
        state.secretPrompts.push(prompt);
        return secrets.shift();
      },
    });

    await assert.rejects(
      runCreateAdmin(dependencies),
      (error) => error.code === 'PASSWORD_MISMATCH',
    );
    assert.deepEqual(state.createdPayloads, []);
    assert.equal(state.disconnected, 1);
  });

  it('convierte una carrera en bootstrap ya consumido', async () => {
    const { dependencies, state } = createDependencies({
      createFirstAdmin: async () => {
        const error = new Error('bootstrap consumido');
        error.code = 'BOOTSTRAP_ALREADY_CONSUMED';
        throw error;
      },
    });

    const result = await runCreateAdmin(dependencies);

    assert.equal(result.outcome, 'already-consumed');
    assert.deepEqual(state.createdPayloads, []);
    assert.equal(state.disconnected, 1);
  });

  it('convierte una carrera de consumo en bootstrap ya consumido', async () => {
    const { dependencies, state } = createDependencies({
      adminExists: async () => ({ _id: 'admin-existente' }),
      consumeBootstrap: async () => {
        const error = new Error('bootstrap consumido');
        error.code = 'BOOTSTRAP_ALREADY_CONSUMED';
        throw error;
      },
    });

    const result = await runCreateAdmin(dependencies);

    assert.equal(result.outcome, 'already-consumed');
    assert.equal(state.disconnected, 1);
  });

  it('conserva el error original si falla el cierre de la conexión', async () => {
    const originalWarn = console.warn;
    const warnings = [];

    console.warn = (message) => warnings.push(message);

    try {
      const { dependencies, state } = createDependencies({
        emailExists: async () => ({ _id: 'usuario-existente' }),
        disconnect: async () => {
          state.disconnected += 1;
          throw new Error('fallo de cierre');
        },
      });

      await assert.rejects(
        runCreateAdmin(dependencies),
        (error) => error.code === 'EMAIL_IN_USE',
      );
      assert.equal(state.disconnected, 1);
      assert.deepEqual(warnings, [
        'No se pudo cerrar la conexión a MongoDB.',
      ]);
    } finally {
      console.warn = originalWarn;
    }
  });
});
