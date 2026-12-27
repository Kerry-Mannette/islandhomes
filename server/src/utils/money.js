// Zod and Mongoose validation rules for Trinidad and Tobago dollar amounts.
import { z } from 'zod';

export function isPositiveTtdAmount(value) {
  return Number.isFinite(value) && value > 0 && Math.abs(value * 100 - Math.round(value * 100)) < 1e-8;
}

export const positiveTtdAmount = z.number().finite().refine(isPositiveTtdAmount, {
  message: 'Amount must be positive TTD with no more than two decimal places'
});
// Zod and Mongoose validation rules for Trinidad and Tobago dollar amounts.
