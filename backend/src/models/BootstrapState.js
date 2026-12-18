import mongoose from 'mongoose';

const BOOTSTRAP_STATE_IDS = Object.freeze({
  FIRST_ADMIN: 'first-admin',
});

const BOOTSTRAP_STATE_STATUSES = Object.freeze(['pending', 'completed']);

const bootstrapStateSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      default: BOOTSTRAP_STATE_IDS.FIRST_ADMIN,
    },
    status: {
      type: String,
      enum: {
        values: BOOTSTRAP_STATE_STATUSES,
        message: 'El estado debe ser pending o completed',
      },
      required: [true, 'El estado del bootstrap es obligatorio'],
      default: 'pending',
    },
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    startedAt: {
      type: Date,
      required: [true, 'La fecha de inicio es obligatoria'],
    },
    completedAt: {
      type: Date,
      required: [
        function completedAtRequired() {
          return this.status === 'completed';
        },
        'Un bootstrap completed requiere completedAt',
      ],
      validate: {
        validator(value) {
          return this.status !== 'pending' || value == null;
        },
        message: 'Un bootstrap pending no puede tener completedAt',
      },
    },
  },
  {
    versionKey: false,
    collection: 'bootstrap_states',
  },
);

const BootstrapState = mongoose.model('BootstrapState', bootstrapStateSchema);

export { BOOTSTRAP_STATE_IDS, BOOTSTRAP_STATE_STATUSES };
export default BootstrapState;
