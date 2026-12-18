import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, afterEach, before, describe, it } from 'node:test';
import BootstrapState from '../src/models/BootstrapState.js';
import User from '../src/models/User.js';
import {
  consumeBootstrapForExistingAdmin,
  createFirstAdmin,
} from '../src/services/bootstrap.service.js';
import {
  hashPassword,
  verifyPassword,
} from '../src/services/password.service.js';
import {
  connectTestDB,
  disconnectTestDB,
} from './helpers/test-db.js';

const trackedStateIds = new Set();
const trackedUserIds = new Set();
const trackedEmails = new Set();

const trackState = (bootstrapId) => {
  trackedStateIds.add(bootstrapId);
  return bootstrapId;
};

const trackUser = (user) => {
  trackedUserIds.add(String(user._id));
  trackedEmails.add(user.email);
  return user;
};

const trackEmail = (email) => {
  trackedEmails.add(email);
  return email;
};

const uniqueBootstrapId = () =>
  trackState(`test-bootstrap-${randomUUID()}`);

const uniqueEmail = (prefix = 'test-bootstrap-user') =>
  trackEmail(`${prefix}-${randomUUID()}@example.com`);

const cleanupTrackedDocuments = async () => {
  for (const bootstrapId of trackedStateIds) {
    await BootstrapState.deleteOne({ _id: bootstrapId });
  }

  for (const userId of trackedUserIds) {
    await User.deleteOne({ _id: userId });
  }

  for (const email of trackedEmails) {
    await User.deleteOne({ email });
  }

  trackedStateIds.clear();
  trackedUserIds.clear();
  trackedEmails.clear();
};

const insertAdmin = async (email, { active = true } = {}) => {
  const admin = await User.create({
    name: 'Administrador existente',
    email,
    passwordHash: await hashPassword('Password-Seguro-123'),
    role: 'admin',
    active,
  });

  return trackUser(admin);
};

const getAdminSnapshot = (adminId) =>
  User.findById(adminId).select('+passwordHash').lean();

const withNoVisibleAdmins = async (callback) => {
  const originalExists = User.exists;

  User.exists = function patchedExists() {
    return originalExists.call(this, { role: '__test_no_admin__' });
  };

  try {
    return await callback();
  } finally {
    User.exists = originalExists;
  }
};

const withOnlyAdmin = async (admin, callback) => {
  const originalExists = User.exists;

  User.exists = function patchedExists(filter) {
    if (filter?.role === 'admin') {
      return originalExists.call(this, {
        _id: admin._id,
        role: 'admin',
      });
    }

    return originalExists.call(this, filter);
  };

  try {
    return await callback();
  } finally {
    User.exists = originalExists;
  }
};

const runConcurrentCreateRound = async () => {
  const bootstrapId = uniqueBootstrapId();
  const emails = Array.from({ length: 7 }, (_, index) =>
    uniqueEmail(`test-concurrent-create-${index}`),
  );

  try {
    const results = await Promise.allSettled(
      emails.map((email, index) =>
        createFirstAdmin({
          name: `Admin concurrente ${index}`,
          email,
          password: 'Password-Seguro-123',
          bootstrapId,
        }),
      ),
    );

    const fulfilled = results.filter(
      (result) => result.status === 'fulfilled',
    );
    const rejected = results.filter(
      (result) => result.status === 'rejected',
    );

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, emails.length - 1);
    assert.equal(fulfilled[0].value.outcome, 'created');
    assert.ok(emails.includes(fulfilled[0].value.admin.email));
    assert.equal(
      rejected.every(
        (result) =>
          result.reason.code === 'BOOTSTRAP_ALREADY_CONSUMED',
      ),
      true,
    );

    const createdAdmin = fulfilled[0].value.admin;

    trackUser({ _id: createdAdmin.id, email: createdAdmin.email });

    assert.equal(
      await User.countDocuments({ email: { $in: emails } }),
      1,
    );
    assert.equal(
      await User.countDocuments({
        email: { $in: emails },
        role: 'admin',
      }),
      1,
    );

    const states = await BootstrapState.find({ _id: bootstrapId });

    assert.equal(states.length, 1);
    assert.equal(states[0].status, 'completed');
    assert.equal(String(states[0].adminId), String(createdAdmin.id));

    return createdAdmin;
  } finally {
    await cleanupTrackedDocuments();
  }
};

before(async () => {
  await connectTestDB();
  await BootstrapState.init();
});

afterEach(async () => {
  await cleanupTrackedDocuments();
});

after(async () => {
  await cleanupTrackedDocuments();
  await disconnectTestDB();
});

describe('bootstrap.service contra inventario_test', () => {
  it('crea el primer administrador y completa el estado', async () => {
    const bootstrapId = uniqueBootstrapId();
    const email = uniqueEmail();
    const password = 'Password-Seguro-123';

    await withNoVisibleAdmins(async () => {
      const result = await createFirstAdmin({
        name: '  Primer Admin  ',
        email,
        password,
        bootstrapId,
      });

      assert.equal(result.outcome, 'created');
      assert.equal(result.admin.name, 'Primer Admin');
      assert.equal(result.admin.email, email);
      assert.equal(result.admin.role, 'admin');
      assert.equal(result.admin.active, true);
      assert.equal('passwordHash' in result.admin, false);

      trackUser({ _id: result.admin.id, email });

      const admin = await User.findById(result.admin.id).select(
        '+passwordHash',
      );
      const state = await BootstrapState.findById(bootstrapId);

      assert.ok(admin);
      assert.equal(admin.role, 'admin');
      assert.equal(admin.active, true);
      assert.notEqual(admin.passwordHash, password);
      assert.equal(await verifyPassword(password, admin.passwordHash), true);
      assert.ok(state);
      assert.equal(state.status, 'completed');
      assert.equal(String(state.adminId), String(admin._id));
      assert.ok(state.startedAt instanceof Date);
      assert.ok(state.completedAt instanceof Date);
    });
  });

  it('rechaza una segunda ejecución con el mismo estado', async () => {
    const bootstrapId = uniqueBootstrapId();
    const email = uniqueEmail();

    await withNoVisibleAdmins(async () => {
      const first = await createFirstAdmin({
        name: 'Primer Admin',
        email,
        password: 'Password-Seguro-123',
        bootstrapId,
      });

      trackUser({ _id: first.admin.id, email });

      await assert.rejects(
        createFirstAdmin({
          name: 'Segundo Admin',
          email: uniqueEmail('test-second-admin'),
          password: 'Password-Seguro-123',
          bootstrapId,
        }),
        (error) => error.code === 'BOOTSTRAP_ALREADY_CONSUMED',
      );

      assert.equal(await User.countDocuments({ email }), 1);
      assert.equal(
        await BootstrapState.countDocuments({ _id: bootstrapId }),
        1,
      );
    });
  });

  it('consume el bootstrap sin crear usuario si ya existe un admin activo', async () => {
    const existingAdmin = await insertAdmin(uniqueEmail('test-existing-admin'));
    const bootstrapId = uniqueBootstrapId();
    const attemptedEmail = uniqueEmail('test-not-created');

    const result = await createFirstAdmin({
      name: 'No Debe Crearse',
      email: attemptedEmail,
      password: 'Password-Seguro-123',
      bootstrapId,
    });

    const state = await BootstrapState.findById(bootstrapId);

    assert.equal(result.outcome, 'consumed');
    assert.equal(result.reason, 'existing-admin');
    assert.ok(state);
    assert.equal(state.status, 'completed');
    assert.equal(state.adminId, undefined);
    assert.equal(await User.countDocuments({ email: attemptedEmail }), 0);
    assert.ok(await User.findById(existingAdmin._id));
  });

  it('consume el bootstrap cuando ya existe un admin activo (camino B)', async () => {
    const existingAdmin = await insertAdmin(uniqueEmail('test-existing-admin'));
    const beforeAdmin = await getAdminSnapshot(existingAdmin._id);
    const bootstrapId = uniqueBootstrapId();

    const result = await consumeBootstrapForExistingAdmin({
      bootstrapId,
    });

    const state = await BootstrapState.findById(bootstrapId);
    const afterAdmin = await getAdminSnapshot(existingAdmin._id);

    assert.equal(result.outcome, 'consumed');
    assert.equal(result.reason, 'existing-admin');
    assert.ok(state);
    assert.equal(state.status, 'completed');
    assert.equal(state.adminId, undefined);
    assert.equal(state.startedAt.getTime(), state.completedAt.getTime());
    assert.deepEqual(afterAdmin, beforeAdmin);
  });

  it('rechaza el camino B cuando no hay administradores visibles', async () => {
    const bootstrapId = uniqueBootstrapId();

    await withNoVisibleAdmins(async () => {
      await assert.rejects(
        consumeBootstrapForExistingAdmin({ bootstrapId }),
        (error) => error.code === 'BOOTSTRAP_ADMIN_REQUIRED',
      );
    });

    assert.equal(
      await BootstrapState.countDocuments({ _id: bootstrapId }),
      0,
    );
  });

  it('consume el camino B si solo existe un administrador inactivo', async () => {
    const inactiveAdmin = await insertAdmin(
      uniqueEmail('test-inactive-admin'),
      { active: false },
    );
    const bootstrapId = uniqueBootstrapId();
    const beforeAdmin = await getAdminSnapshot(inactiveAdmin._id);
    let result;

    await withOnlyAdmin(inactiveAdmin, async () => {
      result = await consumeBootstrapForExistingAdmin({ bootstrapId });
    });

    const state = await BootstrapState.findById(bootstrapId);
    const afterAdmin = await getAdminSnapshot(inactiveAdmin._id);

    assert.equal(result.outcome, 'consumed');
    assert.equal(result.reason, 'existing-admin');
    assert.ok(state);
    assert.equal(state.status, 'completed');
    assert.equal(state.adminId, undefined);
    assert.equal(state.startedAt.getTime(), state.completedAt.getTime());
    assert.deepEqual(afterAdmin, beforeAdmin);
  });

  it('rechaza el consumo si el estado ya existe', async () => {
    const bootstrapId = uniqueBootstrapId();

    await BootstrapState.create({
      _id: bootstrapId,
      status: 'completed',
      startedAt: new Date(),
      completedAt: new Date(),
    });

    await assert.rejects(
      consumeBootstrapForExistingAdmin({ bootstrapId }),
      (error) => error.code === 'BOOTSTRAP_ALREADY_CONSUMED',
    );
  });

  it('mapea E11000 de _id a BOOTSTRAP_ALREADY_CONSUMED', async () => {
    const bootstrapId = uniqueBootstrapId();
    const email = uniqueEmail('test-duplicate-state');
    const originalFindById = BootstrapState.findById;

    await BootstrapState.create({
      _id: bootstrapId,
      status: 'completed',
      startedAt: new Date(),
      completedAt: new Date(),
    });

    BootstrapState.findById = function patchedFindById(...args) {
      if (args[0] === bootstrapId) {
        return {
          session: async () => null,
        };
      }

      return originalFindById.apply(this, args);
    };

    try {
      await withNoVisibleAdmins(async () => {
        await assert.rejects(
          createFirstAdmin({
            name: 'Admin Duplicado',
            email,
            password: 'Password-Seguro-123',
            bootstrapId,
          }),
          (error) => error.code === 'BOOTSTRAP_ALREADY_CONSUMED',
        );
      });
    } finally {
      BootstrapState.findById = originalFindById;
    }

    assert.equal(await User.countDocuments({ email }), 0);

    const state = await BootstrapState.findById(bootstrapId);

    assert.ok(state);
    assert.equal(state.status, 'completed');
  });

  it('mapea E11000 de email a EMAIL_IN_USE y revierte el estado pending', async () => {
    const email = uniqueEmail('test-employee');
    const employee = await User.create({
      name: 'Empleado existente',
      email,
      passwordHash: await hashPassword('Password-Seguro-123'),
      role: 'empleado',
      active: true,
    });
    trackUser(employee);

    const bootstrapId = uniqueBootstrapId();

    await withNoVisibleAdmins(async () => {
      await assert.rejects(
        createFirstAdmin({
          name: 'Admin Duplicado',
          email,
          password: 'Password-Seguro-123',
          bootstrapId,
        }),
        (error) => error.code === 'EMAIL_IN_USE',
      );
    });

    assert.equal(await BootstrapState.countDocuments({ _id: bootstrapId }), 0);
    assert.equal(
      await User.countDocuments({ email, role: 'admin' }),
      0,
    );
  });

  it('revierte usuario y estado si falla la actualización a completed', async () => {
    const email = uniqueEmail('test-rollback-admin');
    const bootstrapId = uniqueBootstrapId();
    const originalUpdateOne = BootstrapState.updateOne;
    let forcedError = false;

    BootstrapState.updateOne = function patchedUpdateOne(...args) {
      const [filter] = args;

      if (filter?._id === bootstrapId) {
        forcedError = true;
        throw new Error('forced bootstrap update failure');
      }

      return originalUpdateOne.apply(this, args);
    };

    try {
      await withNoVisibleAdmins(async () => {
        await assert.rejects(
          createFirstAdmin({
            name: 'Admin Rollback',
            email,
            password: 'Password-Seguro-123',
            bootstrapId,
          }),
          (error) => error.message === 'forced bootstrap update failure',
        );
      });
    } finally {
      BootstrapState.updateOne = originalUpdateOne;
    }

    assert.equal(forcedError, true);
    assert.equal(await User.countDocuments({ email }), 0);
    assert.equal(
      await BootstrapState.countDocuments({ _id: bootstrapId }),
      0,
    );
  });

  it('revierte el alta si la actualización a completed no coincide', async () => {
    const email = uniqueEmail('test-matched-zero-create');
    const bootstrapId = uniqueBootstrapId();
    const originalUpdateOne = BootstrapState.updateOne;

    BootstrapState.updateOne = function patchedUpdateOne(filter, ...args) {
      if (filter?._id === bootstrapId) {
        return Promise.resolve({
          matchedCount: 0,
          modifiedCount: 0,
        });
      }

      return originalUpdateOne.call(this, filter, ...args);
    };

    try {
      await withNoVisibleAdmins(async () => {
        await assert.rejects(
          createFirstAdmin({
            name: 'Admin Sin Estado',
            email,
            password: 'Password-Seguro-123',
            bootstrapId,
          }),
          (error) => error.code === 'BOOTSTRAP_STATE_INVALID',
        );
      });
    } finally {
      BootstrapState.updateOne = originalUpdateOne;
    }

    assert.equal(await User.countDocuments({ email }), 0);
    assert.equal(
      await BootstrapState.countDocuments({ _id: bootstrapId }),
      0,
    );
  });

  it('revierte el consumo si la actualización a completed no coincide', async () => {
    const existingAdmin = await insertAdmin(
      uniqueEmail('test-matched-zero-existing-admin'),
    );
    const beforeAdmin = await getAdminSnapshot(existingAdmin._id);
    const bootstrapId = uniqueBootstrapId();
    const originalUpdateOne = BootstrapState.updateOne;

    BootstrapState.updateOne = function patchedUpdateOne(filter, ...args) {
      if (filter?._id === bootstrapId) {
        return Promise.resolve({
          matchedCount: 0,
          modifiedCount: 0,
        });
      }

      return originalUpdateOne.call(this, filter, ...args);
    };

    try {
      await assert.rejects(
        createFirstAdmin({
          name: 'Admin No Creado',
          email: uniqueEmail('test-matched-zero-existing-attempt'),
          password: 'Password-Seguro-123',
          bootstrapId,
        }),
        (error) => error.code === 'BOOTSTRAP_STATE_INVALID',
      );
    } finally {
      BootstrapState.updateOne = originalUpdateOne;
    }

    assert.equal(
      await BootstrapState.countDocuments({ _id: bootstrapId }),
      0,
    );
    assert.deepEqual(
      await getAdminSnapshot(existingAdmin._id),
      beforeAdmin,
    );
  });

  it('un estado completed bloquea el bootstrap aunque se borre el admin', async () => {
    const bootstrapId = uniqueBootstrapId();
    const email = uniqueEmail();

    await withNoVisibleAdmins(async () => {
      const result = await createFirstAdmin({
        name: 'Admin Temporal',
        email,
        password: 'Password-Seguro-123',
        bootstrapId,
      });

      trackUser({ _id: result.admin.id, email });
      await User.deleteOne({ _id: result.admin.id });

      await assert.rejects(
        createFirstAdmin({
          name: 'Admin Nuevo',
          email: uniqueEmail('test-recreated-admin'),
          password: 'Password-Seguro-123',
          bootstrapId,
        }),
        (error) => error.code === 'BOOTSTRAP_ALREADY_CONSUMED',
      );

      assert.equal(await User.countDocuments({ email }), 0);
      assert.equal(
        await BootstrapState.countDocuments({ _id: bootstrapId }),
        1,
      );
    });
  });

  it('dos createFirstAdmin concurrentes dejan un solo admin y un estado', async () => {
    const bootstrapId = uniqueBootstrapId();
    const email = uniqueEmail();

    await withNoVisibleAdmins(async () => {
      const results = await Promise.allSettled([
        createFirstAdmin({
          name: 'Admin Concurrente A',
          email,
          password: 'Password-Seguro-123',
          bootstrapId,
        }),
        createFirstAdmin({
          name: 'Admin Concurrente B',
          email,
          password: 'Password-Seguro-123',
          bootstrapId,
        }),
      ]);

      const fulfilled = results.filter(
        (result) => result.status === 'fulfilled',
      );
      const rejected = results.filter(
        (result) => result.status === 'rejected',
      );

      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);
      assert.equal(fulfilled[0].value.outcome, 'created');
      assert.equal(fulfilled[0].value.admin.email, email);
      assert.equal(
        rejected[0].reason.code,
        'BOOTSTRAP_ALREADY_CONSUMED',
      );

      trackUser({ _id: fulfilled[0].value.admin.id, email });

      assert.equal(await User.countDocuments({ email }), 1);
      assert.equal(
        await User.countDocuments({ email, role: 'admin' }),
        1,
      );
      assert.equal(
        await BootstrapState.countDocuments({ _id: bootstrapId }),
        1,
      );
    });
  });

  it('siete createFirstAdmin concurrentes crean un solo admin por ronda', async () => {
    await withNoVisibleAdmins(async () => {
      await runConcurrentCreateRound();
      await runConcurrentCreateRound();
    });
  });

  it('varias llamadas concurrentes a consumeBootstrap consumen una sola vez', async () => {
    const existingAdmin = await insertAdmin(uniqueEmail('test-existing-admin'));
    const beforeAdmin = await getAdminSnapshot(existingAdmin._id);
    const bootstrapId = uniqueBootstrapId();

    const results = await Promise.allSettled(
      Array.from({ length: 7 }, () =>
        consumeBootstrapForExistingAdmin({ bootstrapId }),
      ),
    );

    const fulfilled = results.filter(
      (result) => result.status === 'fulfilled',
    );
    const rejected = results.filter(
      (result) => result.status === 'rejected',
    );

    assert.equal(fulfilled.length, 1);
    assert.equal(fulfilled[0].value.outcome, 'consumed');
    assert.equal(rejected.length, 6);
    assert.equal(
      rejected.every(
        (result) =>
          result.reason.code === 'BOOTSTRAP_ALREADY_CONSUMED',
      ),
      true,
    );

    const states = await BootstrapState.find({ _id: bootstrapId });
    const afterAdmin = await getAdminSnapshot(existingAdmin._id);

    assert.equal(states.length, 1);
    assert.equal(states[0].status, 'completed');
    assert.equal(states[0].adminId, undefined);
    assert.deepEqual(afterAdmin, beforeAdmin);
  });

  it('createFirstAdmin y consumeBootstrap concurrentes con un admin existente consumen una sola vez', async () => {
    await insertAdmin(uniqueEmail('test-existing-admin'));
    const bootstrapId = uniqueBootstrapId();
    const attemptedEmail = uniqueEmail('test-not-created');

    const results = await Promise.allSettled([
      createFirstAdmin({
        name: 'No Debe Crearse',
        email: attemptedEmail,
        password: 'Password-Seguro-123',
        bootstrapId,
      }),
      consumeBootstrapForExistingAdmin({ bootstrapId }),
    ]);

    const fulfilled = results.filter(
      (result) => result.status === 'fulfilled',
    );
    const rejected = results.filter(
      (result) => result.status === 'rejected',
    );

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(fulfilled[0].value.outcome, 'consumed');
    assert.equal(
      rejected[0].reason.code,
      'BOOTSTRAP_ALREADY_CONSUMED',
    );
    assert.equal(await User.countDocuments({ email: attemptedEmail }), 0);

    const state = await BootstrapState.findById(bootstrapId);

    assert.ok(state);
    assert.equal(state.status, 'completed');
    assert.equal(state.adminId, undefined);
  });

  it('createFirstAdmin y consumeBootstrap concurrentes sin administradores visibles dejan un estado coherente', async () => {
    const bootstrapId = uniqueBootstrapId();
    const email = uniqueEmail('test-mixed-create');

    await withNoVisibleAdmins(async () => {
      const results = await Promise.allSettled([
        createFirstAdmin({
          name: 'Admin Mixto',
          email,
          password: 'Password-Seguro-123',
          bootstrapId,
        }),
        consumeBootstrapForExistingAdmin({ bootstrapId }),
      ]);

      const [createResult, consumeResult] = results;

      assert.equal(createResult.status, 'fulfilled');
      assert.equal(createResult.value.outcome, 'created');
      assert.equal(createResult.value.admin.email, email);

      assert.equal(consumeResult.status, 'rejected');
      assert.ok(
        ['BOOTSTRAP_ADMIN_REQUIRED', 'BOOTSTRAP_ALREADY_CONSUMED'].includes(
          consumeResult.reason.code,
        ),
      );

      trackUser({ _id: createResult.value.admin.id, email });

      assert.equal(await User.countDocuments({ email }), 1);
      assert.equal(
        await User.countDocuments({ email, role: 'admin' }),
        1,
      );
      assert.equal(
        await BootstrapState.countDocuments({ _id: bootstrapId }),
        1,
      );

      const state = await BootstrapState.findById(bootstrapId);

      assert.ok(state);
      assert.equal(state.status, 'completed');
      assert.equal(
        String(state.adminId),
        String(createResult.value.admin.id),
      );
    });
  });
});
