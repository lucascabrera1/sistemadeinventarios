import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertConnectedMongoTarget,
  assertMongoUriTarget,
} from '../src/utils/mongoTarget.js';

const VALID_URI =
  'mongodb://127.0.0.1:27018/inventario?replicaSet=rs0';

const isTargetError = (code) => (error) => error.code === code;

describe('validación de la base destino del bootstrap', () => {
  it('acepta la URI exacta del proyecto', () => {
    const target = assertMongoUriTarget(VALID_URI);

    assert.deepEqual(target, {
      hostname: '127.0.0.1',
      port: '27018',
      databaseName: 'inventario',
      replicaSet: 'rs0',
    });
  });

  it('acepta directConnection=false explícito', () => {
    const target = assertMongoUriTarget(
      `${VALID_URI}&directConnection=false`,
    );

    assert.equal(target.replicaSet, 'rs0');
  });

  it('rechaza hosts, puertos y bases no permitidos', () => {
    const invalidUris = [
      'mongodb://127.0.0.1:27017/inventario?replicaSet=rs0',
      'mongodb://127.0.0.1:27018/inventario_test?replicaSet=rs0',
      'mongodb://localhost:27018/inventario?replicaSet=rs0',
      'mongodb://127.0.0.1/inventario?replicaSet=rs0',
      'mongodb://127.0.0.1:27018/inventario?replicaSet=rs1',
      'mongodb://127.0.0.1:27018/inventario',
      'mongodb://127.0.0.1:27018/inventario?replicaSet=rs0&directConnection=true',
      'mongodb://127.0.0.1:27018/inventario?replicaSet=rs0&directConnection=TRUE',
      'mongodb://127.0.0.1:27018/inventario?replicaSet=rs0&replicaSet=rs0',
      'mongodb://127.0.0.1:27018/inventario?replicaSet=rs0&replicaSet=rs1',
      'mongodb://127.0.0.1:27018/inventario?replicaSet=rs0&directConnection=true&directConnection=false',
      'mongodb+srv://127.0.0.1/inventario?replicaSet=rs0',
      'mongodb://127.0.0.1:27018,127.0.0.1:27019/inventario?replicaSet=rs0',
      'mongodb://127.0.0.1:27018/inventario/?replicaSet=rs0',
      'mongodb://127.0.0.1:27018/otra?replicaSet=rs0',
      'http://127.0.0.1:27018/inventario?replicaSet=rs0',
    ];

    for (const uri of invalidUris) {
      assert.throws(
        () => assertMongoUriTarget(uri),
        isTargetError('TARGET_INVALID'),
        uri,
      );
    }
  });

  it('rechaza URIs que no son cadenas', () => {
    for (const uri of [undefined, null, 123, {}]) {
      assert.throws(
        () => assertMongoUriTarget(uri),
        isTargetError('TARGET_INVALID'),
      );
    }
  });

  it('valida la conexión real', () => {
    assert.deepEqual(
      assertConnectedMongoTarget({
        host: '127.0.0.1',
        port: 27018,
        name: 'inventario',
      }),
      {
        hostname: '127.0.0.1',
        port: '27018',
        databaseName: 'inventario',
      },
    );
  });

  it('rechaza conexiones reales fuera del destino permitido', () => {
    const invalidConnections = [
      { host: 'localhost', port: 27018, name: 'inventario' },
      { host: '127.0.0.1', port: 27017, name: 'inventario' },
      { host: '127.0.0.1', port: 27018, name: 'inventario_test' },
      null,
      undefined,
    ];

    for (const connection of invalidConnections) {
      assert.throws(
        () => assertConnectedMongoTarget(connection),
        isTargetError('TARGET_CONNECTION_INVALID'),
      );
    }
  });
});
