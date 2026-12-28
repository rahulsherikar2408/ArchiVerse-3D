import mongoose from 'mongoose';
import { z } from 'zod';
import { ApiError } from '../middleware/auth.js';

export function assertObjectId(id, label = 'ID') {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, 'INVALID_ID', `Invalid ${label} format.`);
  }
  return id;
}

export const createProjectSchema = z.object({
  projectName: z.string().trim().min(2, 'Project name must be at least 2 characters.').max(120),
  description: z.string().trim().max(600).optional().default(''),
  referenceWidthMeters: z
    .union([z.number().min(2.5).max(100), z.null()])
    .optional()
    .default(null),
});

export const updateProjectSchema = z
  .object({
    projectName: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(600).optional(),
    referenceWidthMeters: z.union([z.number().min(2.5).max(100), z.null()]).optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, { message: 'Provide at least one field to update.' });
