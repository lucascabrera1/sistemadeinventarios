import User from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { isValidEmail, normalizeEmail } from '../utils/email.js';
import { verifyPassword } from './password.service.js';

const DUMMY_PASSWORD_HASH =
  '$2b$12$YuwJWQVn9Ki4o0nRChj7D.7mIUbTq7QepFN8QL3m5C6grTZnET8o2';

const invalidCredentialsError = () =>
  new ApiError(401, 'Credenciales inválidas', 'AUTH_INVALID_CREDENTIALS');

const validationError = (field, message) =>
  new ApiError(422, 'Datos inválidos', 'VALIDATION_ERROR', [
    {
      field,
      message,
    },
  ]);

const getNormalizedEmail = (email) => {
  const normalizedEmail = normalizeEmail(email);

  if (!isValidEmail(normalizedEmail)) {
    throw validationError('email', 'El email no es válido');
  }

  return normalizedEmail;
};

const assertPasswordInput = (password) => {
  if (typeof password !== 'string') {
    throw validationError(
      'password',
      'La contraseña debe ser una cadena de texto',
    );
  }
};

const findUserByEmail = (email) =>
  User.findOne({ email }).select('+passwordHash').lean();

const toPublicUser = (user) => ({
  id: String(user._id),
  name: user.name,
  email: user.email,
  role: user.role,
});

const authenticateCredentials = async ({ email, password } = {}) => {
  const normalizedEmail = getNormalizedEmail(email);

  assertPasswordInput(password);

  const user = await findUserByEmail(normalizedEmail);
  const passwordMatches = await verifyPassword(
    password,
    user?.passwordHash ?? DUMMY_PASSWORD_HASH,
  );

  if (!user || !passwordMatches || user.active !== true) {
    throw invalidCredentialsError();
  }

  return toPublicUser(user);
};

const getCurrentUser = async (userId) => {
  const user = await User.findById(userId)
    .select('_id name email role active')
    .lean();

  if (!user || user.active !== true) {
    return null;
  }

  return toPublicUser(user);
};

export { authenticateCredentials, getCurrentUser };
