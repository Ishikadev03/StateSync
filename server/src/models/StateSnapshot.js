import mongoose from 'mongoose';

const stateHeadSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
    },
    docId: {
      type: String,
      required: true,
    },
    currentVersion: {
      type: Number,
      required: true,
      default: 0,
    },
    latestSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
  },
  { timestamps: true }
);

stateHeadSchema.index({ userId: 1, docId: 1 }, { unique: true });

const stateHistorySchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
    },
    docId: {
      type: String,
      required: true,
    },
    version: {
      type: Number,
      required: true,
    },
    deviceId: {
      type: String,
      default: '',
    },
    deviceName: {
      type: String,
      default: '',
    },
    snapshot: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
  },
  { timestamps: true }
);

stateHistorySchema.index({ userId: 1, docId: 1, version: -1 });

export const StateHead = mongoose.model('StateHead', stateHeadSchema);
export const StateHistory = mongoose.model('StateHistory', stateHistorySchema);
