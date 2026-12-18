import bcrypt from 'bcryptjs';
import { ApiError } from '../utils/ApiError.js';

const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_BYTES = 72;
const BCRYPT_ROUNDS = 12;

const assertPassword = (password) => {
  if (typeof password !== 'string') {
    throw new ApiError(
      422,
      'La contraseña debe ser una cadena de texto',
      'PASSWORD_INVALID',
    );
  }

  if ([...password].length < PASSWORD_MIN_LENGTH) {
    throw new ApiError(
      422,
      `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`,
      'PASSWORD_INVALID',
    );
  }

  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    throw new ApiError(
      422,
      `La contraseña no puede superar los ${PASSWORD_MAX_BYTES} bytes UTF-8`,
      'PASSWORD_INVALID',
    );
  }

  return password;
};

const hashPassword = async (password) => {
  assertPassword(password);

  return bcrypt.hash(password, BCRYPT_ROUNDS);
};

const verifyPassword = async (password, passwordHash) => {
  if (
    typeof password !== 'string' ||
    typeof passwordHash !== 'string' ||
    passwordHash.length === 0
  ) {
    return false;
  }

  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return false;
  }

  try {
    return await bcrypt.compare(password, passwordHash);
  } catch {
    return false;
  }
};

export {
  assertPassword,
  BCRYPT_ROUNDS,
  hashPassword,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  verifyPassword,
};
