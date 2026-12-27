// Current-user notification feed and mark-as-read operations.
import { Router } from 'express';
import { z } from 'zod';
import { User } from '../models/User.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';

const router = Router();
const idParams = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('notifications').lean();
  const notifications = (user?.notifications ?? []).sort((first, second) => (
    new Date(second.createdAt).getTime() - new Date(first.createdAt).getTime()
  ));
  res.json({
    data: notifications,
    unreadCount: notifications.filter(({ readAt }) => !readAt).length
  });
}));

router.patch('/read-all', asyncHandler(async (req, res) => {
  await User.updateOne(
    { _id: req.user._id },
    { $set: { 'notifications.$[].readAt': new Date() } },
    { timestamps: false }
  );
  res.json({ success: true });
}));

router.patch('/:id/read', validate(z.object({
  body: z.object({}),
  params: idParams,
  query: z.object({})
})), asyncHandler(async (req, res) => {
  const result = await User.updateOne(
    { _id: req.user._id, 'notifications._id': req.params.id },
    { $set: { 'notifications.$.readAt': new Date() } },
    { timestamps: false }
  );
  if (result.matchedCount !== 1) throw new ApiError(404, 'Notification not found');
  const user = await User.findOne({
    _id: req.user._id,
    'notifications._id': req.params.id
  }).select('notifications').lean();
  const notification = user?.notifications?.find(({ _id }) => String(_id) === req.params.id);
  if (!notification) throw new ApiError(404, 'Notification not found');
  res.json({ notification });
}));

export default router;
// Current-user notification feed and mark-as-read operations.
