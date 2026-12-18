import mongoose from 'mongoose';
import User from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { isValidEmail, normalizeEmail } from '../utils/email.js';
import { assertPassword, hashPassword } from './password.service.js';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const SEARCH_MAX_LENGTH = 254;
const NAME_MIN_LENGTH = 2;
const NAME_MAX_LENGTH = 80;
const CREATE_USER_FIELDS = Object.freeze(['name', 'email', 'password']);
const CREATE_USER_FIELD_SET = new Set(CREATE_USER_FIELDS);
const UPDATE_USER_FIELDS = Object.freeze(['name', 'email', 'active']);
const UPDATE_USER_FIELD_SET = new Set(UPDATE_USER_FIELDS);

const USER_LIST_PROJECTION = '_id name email role active';

const createValidationError = (field, message) =>
  new ApiError(400, 'Datos inválidos', 'VALIDATION_ERROR', [
    {
      field,
      message,
    },
  ]);

const emailAlreadyExistsError = () =>
  new ApiError(409, 'El email ya está registrado', 'EMAIL_ALREADY_EXISTS');

const userNotFoundError = () =>
  new ApiError(404, 'Usuario no encontrado', 'USER_NOT_FOUND');

const adminTargetForbiddenError = () =>
  new ApiError(
    403,
    'No se puede modificar un usuario administrador',
    'FORBIDDEN',
  );

const invalidQueryError = (field, message) =>
  new ApiError(400, 'Parámetros de consulta inválidos', 'INVALID_QUERY', [
    {
      field,
      message,
    },
  ]);

const getQueryValue = (query, field) => {
  if (query === null || query === undefined) {
    return undefined;
  }

  return Object.hasOwn(query, field) ? query[field] : undefined;
};

const readSimpleQueryString = (query, field) => {
  const value = getQueryValue(query, field);

  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== 'string') {
    throw invalidQueryError(
      field,
      `El parámetro ${field} debe ser un valor de texto simple`,
    );
  }

  return value;
};

const parsePaginationParameter = (
  query,
  field,
  { defaultValue, max } = {},
) => {
  const value = readSimpleQueryString(query, field);

  if (value === undefined) {
    return defaultValue;
  }

  if (value === '') {
    throw invalidQueryError(
      field,
      `El parámetro ${field} no puede estar vacío`,
    );
  }

  if (!/^\d+$/.test(value)) {
    throw invalidQueryError(
      field,
      `El parámetro ${field} debe ser un entero positivo`,
    );
  }

  const parsedValue = Number(value);

  if (!Number.isSafeInteger(parsedValue) || parsedValue < 1) {
    throw invalidQueryError(
      field,
      `El parámetro ${field} debe ser un entero positivo seguro`,
    );
  }

  if (max !== undefined && parsedValue > max) {
    throw invalidQueryError(
      field,
      `El parámetro ${field} no puede superar ${max}`,
    );
  }

  return parsedValue;
};

const parseSearch = (query) => {
  const value = readSimpleQueryString(query, 'search');

  if (value === undefined) {
    return '';
  }

  const normalizedSearch = value.trim();

  if (normalizedSearch.length > SEARCH_MAX_LENGTH) {
    throw invalidQueryError(
      'search',
      `El parámetro search no puede superar los ${SEARCH_MAX_LENGTH} caracteres`,
    );
  }

  return normalizedSearch;
};

const escapeRegex = (value) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildFilter = (search) => {
  if (search === '') {
    return {};
  }

  return {
    email: {
      $regex: escapeRegex(search),
      $options: 'i',
    },
  };
};

const toPublicUser = (user) => ({
  _id: String(user._id),
  name: user.name,
  email: user.email,
  role: user.role,
  active: user.active,
});

const toPublicUserDetail = (user) => {
  if (user === null || typeof user !== 'object') {
    throw new Error('El usuario recuperado no tiene un formato válido');
  }

  if (!(user._id instanceof mongoose.Types.ObjectId)) {
    throw new Error('El identificador del usuario no tiene un formato válido');
  }

  const fields = ['name', 'email', 'role'];

  for (const field of fields) {
    if (typeof user[field] !== 'string') {
      throw new Error(`El campo ${field} del usuario no tiene un formato válido`);
    }
  }

  if (typeof user.active !== 'boolean') {
    throw new Error('El campo active del usuario no tiene un formato válido');
  }

  return {
    _id: user._id.toHexString().toLowerCase(),
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
  };
};

const isPlainObjectBody = (body) =>
  typeof body === 'object' && body !== null && !Array.isArray(body);

const validateUserName = (name) => {
  if (typeof name !== 'string') {
    throw createValidationError(
      'name',
      'El nombre debe ser una cadena de texto',
    );
  }

  const normalizedName = name.trim();

  if (normalizedName.length < NAME_MIN_LENGTH) {
    throw createValidationError(
      'name',
      `El nombre debe tener al menos ${NAME_MIN_LENGTH} caracteres`,
    );
  }

  if (normalizedName.length > NAME_MAX_LENGTH) {
    throw createValidationError(
      'name',
      `El nombre no puede superar los ${NAME_MAX_LENGTH} caracteres`,
    );
  }

  return normalizedName;
};

const validateUserEmail = (email) => {
  if (typeof email !== 'string') {
    throw createValidationError(
      'email',
      'El email debe ser una cadena de texto',
    );
  }

  const normalizedEmail = normalizeEmail(email);

  if (!isValidEmail(normalizedEmail)) {
    throw createValidationError('email', 'El email no es válido');
  }

  return normalizedEmail;
};

const validateCreateUserPassword = (password) => {
  try {
    return assertPassword(password);
  } catch (error) {
    if (error instanceof ApiError && error.code === 'PASSWORD_INVALID') {
      throw createValidationError('password', error.message);
    }

    throw error;
  }
};

const validateCreateUserBody = (body) => {
  if (!isPlainObjectBody(body)) {
    throw createValidationError(
      'body',
      'El cuerpo de la solicitud debe ser un objeto válido',
    );
  }

  for (const field of CREATE_USER_FIELDS) {
    if (!Object.hasOwn(body, field) || body[field] === undefined) {
      throw createValidationError(
        field,
        `El campo ${field} es obligatorio`,
      );
    }
  }

  const additionalField = Object.keys(body).find(
    (field) => !CREATE_USER_FIELD_SET.has(field),
  );

  if (additionalField !== undefined) {
    throw createValidationError(
      additionalField,
      `El campo ${additionalField} no está permitido`,
    );
  }

  return {
    name: validateUserName(body.name),
    email: validateUserEmail(body.email),
    password: validateCreateUserPassword(body.password),
  };
};

const validateUpdateUserActive = (active) => {
  if (typeof active !== 'boolean') {
    throw createValidationError(
      'active',
      'El estado activo debe ser un valor booleano',
    );
  }

  return active;
};

const validateUpdateUserBody = (body) => {
  if (!isPlainObjectBody(body)) {
    throw createValidationError(
      'body',
      'El cuerpo de la solicitud debe ser un objeto válido',
    );
  }

  const fields = Object.keys(body);

  if (fields.length === 0) {
    throw createValidationError(
      'body',
      'Debe indicar al menos un campo para actualizar',
    );
  }

  const additionalField = fields.find(
    (field) => !UPDATE_USER_FIELD_SET.has(field),
  );

  if (additionalField !== undefined) {
    throw createValidationError(
      additionalField,
      `El campo ${additionalField} no está permitido`,
    );
  }

  const updates = {};

  if (Object.hasOwn(body, 'name')) {
    updates.name = validateUserName(body.name);
  }

  if (Object.hasOwn(body, 'email')) {
    updates.email = validateUserEmail(body.email);
  }

  if (Object.hasOwn(body, 'active')) {
    updates.active = validateUpdateUserActive(body.active);
  }

  return updates;
};

const createUser = async (body) => {
  const input = validateCreateUserBody(body);
  const existingUser = await User.exists({ email: input.email });

  if (existingUser) {
    throw emailAlreadyExistsError();
  }

  const passwordHash = await hashPassword(input.password);

  let user;

  try {
    user = await User.create({
      name: input.name,
      email: input.email,
      passwordHash,
      role: 'empleado',
      active: true,
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw emailAlreadyExistsError();
    }

    throw error;
  }

  return toPublicUserDetail(user);
};

const getUserById = async (id) => {
  const user = await User.findById(id)
    .select(USER_LIST_PROJECTION)
    .lean();

  if (user === null) {
    return null;
  }

  return toPublicUserDetail(user);
};

const updateUserById = async (id, body) => {
  const input = validateUpdateUserBody(body);
  const user = await User.findById(id)
    .select(USER_LIST_PROJECTION)
    .lean();

  if (user === null) {
    throw userNotFoundError();
  }

  if (user.role === 'admin') {
    throw adminTargetForbiddenError();
  }

  const currentUser = toPublicUserDetail(user);
  const changes = {};

  if (Object.hasOwn(input, 'name') && input.name !== currentUser.name) {
    changes.name = input.name;
  }

  if (Object.hasOwn(input, 'email') && input.email !== currentUser.email) {
    changes.email = input.email;
  }

  if (Object.hasOwn(input, 'active') && input.active !== currentUser.active) {
    changes.active = input.active;
  }

  if (Object.keys(changes).length === 0) {
    return currentUser;
  }

  if (Object.hasOwn(changes, 'email')) {
    const existingUser = await User.exists({
      _id: { $ne: user._id },
      email: changes.email,
    });

    if (existingUser) {
      throw emailAlreadyExistsError();
    }
  }

  let updatedUser;

  try {
    updatedUser = await User.findOneAndUpdate(
      { _id: user._id, role: 'empleado' },
      { $set: changes },
      { new: true, runValidators: true },
    )
      .select(USER_LIST_PROJECTION)
      .lean();
  } catch (error) {
    if (error?.code === 11000) {
      throw emailAlreadyExistsError();
    }

    throw error;
  }

  if (updatedUser === null) {
    const currentUser = await User.findById(user._id)
      .select(USER_LIST_PROJECTION)
      .lean();

    if (currentUser === null) {
      throw userNotFoundError();
    }

    if (currentUser.role === 'admin') {
      throw adminTargetForbiddenError();
    }

    throw userNotFoundError();
  }

  return toPublicUserDetail(updatedUser);
};

const listUsers = async ({ query } = {}) => {
  const page = parsePaginationParameter(query, 'page', {
    defaultValue: DEFAULT_PAGE,
  });
  const limit = parsePaginationParameter(query, 'limit', {
    defaultValue: DEFAULT_LIMIT,
    max: MAX_LIMIT,
  });
  const search = parseSearch(query);

  const skip = (page - 1) * limit;

  if (!Number.isSafeInteger(skip)) {
    throw invalidQueryError(
      'page',
      'La combinación de page y limit produce un desplazamiento no seguro',
    );
  }

  const filter = buildFilter(search);

  const [total, users] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .select(USER_LIST_PROJECTION)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  return {
    users: users.map(toPublicUser),
    meta: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    },
  };
};

export { createUser, getUserById, listUsers, updateUserById };
