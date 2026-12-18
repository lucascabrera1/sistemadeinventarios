import mongoose from 'mongoose';
import { isValidEmail, normalizeEmail } from '../utils/email.js';

const USER_ROLES = Object.freeze(['admin', 'empleado']);

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'El nombre es obligatorio'],
      trim: true,
      minlength: [2, 'El nombre debe tener al menos 2 caracteres'],
      maxlength: [80, 'El nombre no puede superar los 80 caracteres'],
    },
    email: {
      type: String,
      required: [true, 'El email es obligatorio'],
      unique: true,
      set: normalizeEmail,
      maxlength: [254, 'El email no puede superar los 254 caracteres'],
      validate: {
        validator: isValidEmail,
        message: 'El email no es válido',
      },
    },
    passwordHash: {
      type: String,
      required: [true, 'El hash de contraseña es obligatorio'],
      select: false,
    },
    active: {
      type: Boolean,
      required: [true, 'El estado activo es obligatorio'],
      default: true,
    },
    role: {
      type: String,
      enum: {
        values: USER_ROLES,
        message: 'El rol debe ser admin o empleado',
      },
      default: 'empleado',
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

const removePasswordHash = (_document, returnedObject) => {
  delete returnedObject.passwordHash;
  return returnedObject;
};

userSchema.set('toJSON', { transform: removePasswordHash });
userSchema.set('toObject', { transform: removePasswordHash });

const User = mongoose.model('User', userSchema);

export { USER_ROLES };
export default User;
