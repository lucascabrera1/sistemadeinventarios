import path from 'node:path';
import { pathToFileURL } from 'node:url';
import readline from 'node:readline/promises';
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import BootstrapState, {
  BOOTSTRAP_STATE_IDS,
} from '../src/models/BootstrapState.js';
import User from '../src/models/User.js';
import {
  consumeBootstrapForExistingAdmin,
  createFirstAdmin as createFirstAdminService,
  validateBootstrapIdentity,
} from '../src/services/bootstrap.service.js';
import { ApiError } from '../src/utils/ApiError.js';
import {
  assertConnectedMongoTarget,
  assertMongoUriTarget,
} from '../src/utils/mongoTarget.js';
import { readSecret } from '../src/utils/readSecret.js';

const alreadyConsumedResult = () => ({
  outcome: 'already-consumed',
  message: 'El bootstrap ya fue consumido por otra ejecución.',
});

const consumedResult = () => ({
  outcome: 'consumed',
  reason: 'existing-admin',
  message:
    'Bootstrap consumido: ya existía un administrador. No se modificó ningún usuario.',
});

const cancelledResult = () => ({
  outcome: 'cancelled',
  message: 'Operación cancelada. No se creó ningún usuario.',
});

const isBootstrapConsumedError = (error) =>
  error?.code === 'BOOTSTRAP_ALREADY_CONSUMED';

const isAffirmative = (answer) =>
  ['s', 'si', 'sí', 'y', 'yes'].includes(
    String(answer ?? '').trim().toLowerCase(),
  );

const defaultCreateTextPrompt = () => {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return {
    ask: async (question) => {
      try {
        return await rl.question(question);
      } catch (error) {
        if (error?.name === 'AbortError') {
          throw new ApiError(130, 'Operación cancelada', 'CLI_CANCELLED');
        }

        throw error;
      }
    },
    close: () => rl.close(),
  };
};

const runCreateAdmin = async ({
  uri = env.mongodbUri,
  connect = connectDB,
  disconnect = disconnectDB,
  initBootstrapState = () => BootstrapState.init(),
  stateExists = () =>
    BootstrapState.exists({
      _id: BOOTSTRAP_STATE_IDS.FIRST_ADMIN,
    }),
  adminExists = () => User.exists({ role: 'admin' }),
  emailExists = (email) => User.exists({ email }),
  createTextPrompt = defaultCreateTextPrompt,
  promptSecret = readSecret,
  createFirstAdmin = createFirstAdminService,
  consumeBootstrap = consumeBootstrapForExistingAdmin,
} = {}) => {
  assertMongoUriTarget(uri);

  let connected = false;
  let textPrompt = null;

  try {
    const connection = await connect();
    connected = true;

    const target = assertConnectedMongoTarget(
      connection ?? mongoose.connection,
    );

    await initBootstrapState();

    if (await stateExists()) {
      return alreadyConsumedResult();
    }

    if (await adminExists()) {
      try {
        await consumeBootstrap();

        return consumedResult();
      } catch (error) {
        if (isBootstrapConsumedError(error)) {
          return alreadyConsumedResult();
        }

        throw error;
      }
    }

    textPrompt = createTextPrompt();

    const rawName = await textPrompt.ask('Nombre: ');
    const rawEmail = await textPrompt.ask('Email: ');
    const identity = validateBootstrapIdentity({
      name: rawName,
      email: rawEmail,
    });

    if (await emailExists(identity.email)) {
      throw new ApiError(409, 'El email ya está registrado', 'EMAIL_IN_USE');
    }

    const confirmed = await textPrompt.ask(
      [
        `¿Crear administrador ${identity.email} en`,
        `${target.hostname}:${target.port}/${target.databaseName}? (s/N): `,
      ].join(' '),
    );

    textPrompt.close();
    textPrompt = null;

    if (!isAffirmative(confirmed)) {
      return cancelledResult();
    }

    const password = await promptSecret('Contraseña: ');
    const passwordConfirmation = await promptSecret(
      'Confirmar contraseña: ',
    );

    if (password !== passwordConfirmation) {
      throw new ApiError(
        422,
        'Las contraseñas no coinciden',
        'PASSWORD_MISMATCH',
      );
    }

    let result;

    try {
      result = await createFirstAdmin({
        name: identity.name,
        email: identity.email,
        password,
      });
    } catch (error) {
      if (isBootstrapConsumedError(error)) {
        return alreadyConsumedResult();
      }

      throw error;
    }

    if (result.outcome === 'created') {
      return {
        outcome: 'created',
        admin: result.admin,
        message: `Administrador creado correctamente: ${result.admin.email}`,
      };
    }

    return consumedResult();
  } finally {
    if (textPrompt) {
      try {
        textPrompt.close();
      } catch {}
    }

    if (connected) {
      try {
        await disconnect();
      } catch {
        console.warn('No se pudo cerrar la conexión a MongoDB.');
      }
    }
  }
};

const isMain =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  runCreateAdmin()
    .then((result) => {
      if (result.message) {
        console.log(result.message);
      }

      if (result.outcome === 'already-consumed') {
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      if (error?.code === 'CLI_CANCELLED') {
        console.error(error.message);
        process.exitCode = 130;
        return;
      }

      if (error instanceof ApiError) {
        console.error(error.message);
        process.exitCode = 1;
        return;
      }

      console.error('No se pudo completar el bootstrap.');
      process.exitCode = 1;
    });
}

export { runCreateAdmin };
