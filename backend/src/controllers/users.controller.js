import {
  createUser as createUserService,
  getUserById,
  listUsers,
  updateUserById,
} from '../services/users.service.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

const parseUserId = (value) => {
  if (typeof value !== 'string' || !OBJECT_ID_PATTERN.test(value)) {
    throw new ApiError(400, 'ID de usuario inválido', 'BAD_REQUEST');
  }

  return value.toLowerCase();
};

const parseUpdateUserId = (value) => {
  if (typeof value !== 'string' || !OBJECT_ID_PATTERN.test(value)) {
    throw new ApiError(400, 'ID de usuario inválido', 'VALIDATION_ERROR', [
      {
        field: 'id',
        message: 'El ID de usuario no tiene un formato válido',
      },
    ]);
  }

  return value.toLowerCase();
};

const getUsers = asyncHandler(async (req, res) => {
  const { users, meta } = await listUsers({ query: req.query });

  res.status(200).json({
    data: users,
    meta,
  });
});

const createUser = asyncHandler(async (req, res) => {
  const user = await createUserService(req.body);

  res
    .location(`/api/users/${user._id}`)
    .status(201)
    .json({ data: user });
});

const getUserDetail = asyncHandler(async (req, res) => {
  const id = parseUserId(req.params?.id);
  const user = await getUserById(id);

  if (user === null) {
    throw new ApiError(404, 'Usuario no encontrado', 'NOT_FOUND');
  }

  res.status(200).json({ data: user });
});

const updateUser = asyncHandler(async (req, res) => {
  const id = parseUpdateUserId(req.params?.id);
  const user = await updateUserById(id, req.body);

  res.status(200).json({ data: user });
});

export { createUser, getUserDetail, getUsers, updateUser };
