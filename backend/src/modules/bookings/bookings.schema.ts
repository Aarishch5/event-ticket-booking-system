import { z } from 'zod';

export const bookingParamsSchema = z.object({
  id: z.uuid('Invalid booking ID'),
});

export const bookEventSchema = z.object({
  tickets: z.number()
    .int()
    .min(1)
    .max(2147483647),
});
