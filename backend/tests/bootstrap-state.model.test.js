import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import BootstrapState, {
  BOOTSTRAP_STATE_IDS,
  BOOTSTRAP_STATE_STATUSES,
} from '../src/models/BootstrapState.js';

describe('modelo BootstrapState', () => {
  it('usa la colección bootstrap_states y el id fijo', () => {
    assert.equal(BootstrapState.collection.name, 'bootstrap_states');
    assert.equal(BOOTSTRAP_STATE_IDS.FIRST_ADMIN, 'first-admin');

    const state = new BootstrapState({ startedAt: new Date() });

    assert.equal(state._id, 'first-admin');
    assert.equal(state.status, 'pending');
  });

  it('no declara un índice TTL', () => {
    const indexes = BootstrapState.schema.indexes();

    assert.equal(
      indexes.some(
        ([, options]) => options?.expireAfterSeconds !== undefined,
      ),
      false,
    );
  });

  it('solo admite los estados aprobados', () => {
    assert.deepEqual(BOOTSTRAP_STATE_STATUSES, ['pending', 'completed']);

    const state = new BootstrapState({
      status: 'otro',
      startedAt: new Date(),
    });

    const error = state.validateSync();

    assert.ok(error);
    assert.match(error.errors.status.message, /pending o completed/);
  });

  it('exige startedAt', () => {
    const state = new BootstrapState({});
    const error = state.validateSync();

    assert.ok(error);
    assert.ok(error.errors.startedAt);
  });

  it('exige completedAt cuando el estado es completed', () => {
    const state = new BootstrapState({
      status: 'completed',
      startedAt: new Date(),
    });
    const error = state.validateSync();

    assert.ok(error);
    assert.ok(error.errors.completedAt);
    assert.match(error.errors.completedAt.message, /completedAt/);
  });

  it('rechaza completedAt cuando el estado es pending', () => {
    const state = new BootstrapState({
      status: 'pending',
      startedAt: new Date(),
      completedAt: new Date(),
    });
    const error = state.validateSync();

    assert.ok(error);
    assert.ok(error.errors.completedAt);
    assert.match(error.errors.completedAt.message, /pending/);
  });

  it('permite adminId opcional', () => {
    const state = new BootstrapState({
      status: 'completed',
      startedAt: new Date(),
      completedAt: new Date(),
    });

    assert.equal(state.validateSync(), undefined);
    assert.equal(state.adminId, undefined);
  });
});
