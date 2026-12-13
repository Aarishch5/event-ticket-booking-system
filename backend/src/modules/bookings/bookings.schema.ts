import { z } from 'zod';

export const bookEventSchema = z.object({
  tickets: z.number()
    .int()
    .min(1)
    .max(2147483647),
});
