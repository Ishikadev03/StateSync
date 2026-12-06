import mongoose from 'mongoose';

const docSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      default: 'Untitled Dashboard',
    },
    template: {
      type: String,
      enum: ['sales', 'analytics', 'blank'],
      default: 'blank',
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    isDemoShared: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

export const Doc = mongoose.model('Doc', docSchema);
