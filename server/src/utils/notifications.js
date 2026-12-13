import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { ApiError } from './apiError.js';

const MAX_NOTIFICATIONS_PER_USER = 50;

export async function createNotification({ recipientId, type, title, message, destination, resourceId }) {
  if (!recipientId) throw new ApiError(500, 'Notification recipient is required');

  const notification = {
    _id: new mongoose.Types.ObjectId(),
    type,
    title,
    message,
    destination,
    resourceId,
    readAt: null,
    createdAt: new Date()
  };
  const result = await User.updateOne(
    { _id: recipientId },
    { $push: { notifications: { $each: [notification], $slice: -MAX_NOTIFICATIONS_PER_USER } } },
    { timestamps: false }
  );
  if (result.matchedCount !== 1) throw new ApiError(500, 'Notification recipient was not found');
  return notification;
}
