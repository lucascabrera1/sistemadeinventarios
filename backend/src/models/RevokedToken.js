import mongoose from 'mongoose';

const JTI_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

const revokedTokenSchema = new mongoose.Schema({
  jti: {
    type: String,
    required: [true, 'El jti es obligatorio'],
    unique: true,
    trim: true,
    match: [JTI_PATTERN, 'El jti no es válido'],
  },
  expiresAt: {
    type: Date,
    required: [true, 'La fecha de expiración es obligatoria'],
  },
});

revokedTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const RevokedToken = mongoose.model('RevokedToken', revokedTokenSchema);

export default RevokedToken;
