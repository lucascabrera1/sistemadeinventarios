import mongoose from 'mongoose';
import BootstrapState, {
  BOOTSTRAP_STATE_IDS,
} from '../models/BootstrapState.js';
import User from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { isValidEmail, normalizeEmail } from '../utils/email.js';
import { hashPassword } from './password.service.js';

const NAME_MIN_LENGTH = 2;
const NAME_MAX_LENGTH = 80;

const validationError = (field, message) =>
  new ApiError(422, 'Datos inválidos', 'VALIDATION_ERROR', [
    {
      field,
      message,
    },
  ]);

const bootstrapAlreadyConsumedError = () =>
  new ApiError(
    409,
    'El bootstrap ya fue consumido',
    'BOOTSTRAP_ALREADY_CONSUMED',
  );

const emailInUseError = () =>
  new ApiError(409, 'El email ya está registrado', 'EMAIL_IN_USE');

const bootstrapAdminRequiredError = () =>
  new ApiError(
    409,
    'El bootstrap requiere al menos un administrador existente',
    'BOOTSTRAP_ADMIN_REQUIRED',
  );

const bootstrapStateInvalidError = () =>
  new ApiError(
    500,
    'No se pudo completar el estado del bootstrap',
    'BOOTSTRAP_STATE_INVALID',
  );

const validateBootstrapName = (name) => {
  if (typeof name !== 'string') {
    throw validationError('name', 'El nombre debe ser una cadena de texto');
  }

  const normalizedName = name.trim();

  if (normalizedName.length < NAME_MIN_LENGTH) {
    throw validationError(
      'name',
      `El nombre debe tener al menos ${NAME_MIN_LENGTH} caracteres`,
    );
  }

  if (normalizedName.length > NAME_MAX_LENGTH) {
    throw validationError(
      'name',
      `El nombre no puede superar los ${NAME_MAX_LENGTH} caracteres`,
    );
  }

  return normalizedName;
};

const validateBootstrapIdentity = ({ name, email } = {}) => {
  const normalizedName = validateBootstrapName(name);
  const normalizedEmail = normalizeEmail(email);

  if (!isValidEmail(normalizedEmail)) {
    throw validationError('email', 'El email no es válido');
  }

  return {
    name: normalizedName,
    email: normalizedEmail,
  };
};

const validateBootstrapId = (bootstrapId) => {
  if (typeof bootstrapId !== 'string' || bootstrapId.trim() === '') {
    throw new ApiError(
      500,
      'El identificador del bootstrap no es válido',
      'BOOTSTRAP_STATE_INVALID',
    );
  }

  return bootstrapId.trim();
};

const toPublicAdmin = (admin) => ({
  id: String(admin._id),
  name: admin.name,
  email: admin.email,
  role: admin.role,
  active: admin.active,
});

const getDuplicateKey = (error) =>
  Object.keys(error?.keyPattern ?? {})[0] ??
  Object.keys(error?.keyValue ?? {})[0];

const mapBootstrapError = (error) => {
  if (error instanceof ApiError) {
    return error;
  }

  if (error?.code === 11000) {
    const key = getDuplicateKey(error);

    if (key === '_id') {
      return bootstrapAlreadyConsumedError();
    }

    if (key === 'email') {
      return emailInUseError();
    }
  }

  return error;
};

const endSessionSafely = async (session) => {
  try {
    await session.endSession();
  } catch {
    console.warn(
      'No se pudo cerrar la sesión de MongoDB del bootstrap.',
    );
  }
};

const createFirstAdmin = async ({
  name,
  email,
  password,
  bootstrapId = BOOTSTRAP_STATE_IDS.FIRST_ADMIN,
} = {}) => {
  const identity = validateBootstrapIdentity({ name, email });
  const normalizedBootstrapId = validateBootstrapId(bootstrapId);
  const passwordHash = await hashPassword(password);
  const session = await mongoose.startSession();

  let result;

  try {
    await session.withTransaction(async () => {
      const existingState = await BootstrapState.findById(
        normalizedBootstrapId,
      ).session(session);

      if (existingState) {
        throw bootstrapAlreadyConsumedError();
      }

      const startedAt = new Date();

      await BootstrapState.create(
        [
          {
            _id: normalizedBootstrapId,
            status: 'pending',
            startedAt,
          },
        ],
        { session },
      );

      const adminExists = await User.exists({ role: 'admin' }).session(
        session,
      );

      if (adminExists) {
        const completedAt = new Date();
        const updateResult = await BootstrapState.updateOne(
          { _id: normalizedBootstrapId, status: 'pending' },
          {
            $set: {
              status: 'completed',
              completedAt,
            },
          },
          { session },
        );

        if (updateResult.matchedCount !== 1) {
          throw bootstrapStateInvalidError();
        }

        result = {
          outcome: 'consumed',
          reason: 'existing-admin',
        };
        return;
      }

      const [admin] = await User.create(
        [
          {
            name: identity.name,
            email: identity.email,
            passwordHash,
            role: 'admin',
            active: true,
          },
        ],
        { session },
      );

      const completedAt = new Date();
      const updateResult = await BootstrapState.updateOne(
        { _id: normalizedBootstrapId, status: 'pending' },
        {
          $set: {
            status: 'completed',
            adminId: admin._id,
            completedAt,
          },
        },
        { session },
      );

      if (updateResult.matchedCount !== 1) {
        throw bootstrapStateInvalidError();
      }

      result = {
        outcome: 'created',
        admin: toPublicAdmin(admin),
      };
    });
  } catch (error) {
    throw mapBootstrapError(error);
  } finally {
    await endSessionSafely(session);
  }

  if (!result) {
    throw bootstrapStateInvalidError();
  }

  return result;
};

const consumeBootstrapForExistingAdmin = async ({
  bootstrapId = BOOTSTRAP_STATE_IDS.FIRST_ADMIN,
} = {}) => {
  const normalizedBootstrapId = validateBootstrapId(bootstrapId);
  const session = await mongoose.startSession();

  let result;

  try {
    await session.withTransaction(async () => {
      const existingState = await BootstrapState.findById(
        normalizedBootstrapId,
      ).session(session);

      if (existingState) {
        throw bootstrapAlreadyConsumedError();
      }

      const adminExists = await User.exists({ role: 'admin' }).session(
        session,
      );

      if (!adminExists) {
        throw bootstrapAdminRequiredError();
      }

      const now = new Date();

      await BootstrapState.create(
        [
          {
            _id: normalizedBootstrapId,
            status: 'completed',
            startedAt: now,
            completedAt: now,
          },
        ],
        { session },
      );

      result = {
        outcome: 'consumed',
        reason: 'existing-admin',
      };
    });
  } catch (error) {
    throw mapBootstrapError(error);
  } finally {
    await endSessionSafely(session);
  }

  if (!result) {
    throw bootstrapStateInvalidError();
  }

  return result;
};

export {
  consumeBootstrapForExistingAdmin,
  createFirstAdmin,
  validateBootstrapIdentity,
};
