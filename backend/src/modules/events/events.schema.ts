import { z } from 'zod';

export const createEventSchema = z.object({
  event_code: z.string()
    .trim()
    .toUpperCase()
    .min(1, 'Event code is required')
    .max(50),

  name: z.string().trim().min(1, 'Name is required').max(200),

  venue: z.string().trim().min(1, 'Venue is required').max(255),

  category: z.string().trim().min(1, 'Category is required').max(100),

  starts_at: z.iso.datetime({ offset: true })
    .refine((date) => Date.parse(date) > Date.now(), {
      message: 'Event must start in the future',
    }),

  ticket_price: z.number()
    .min(0)
    .max(9999999999.99)
    .multipleOf(0.01, 'Price must have at most two decimal places'),

  total_seats: z.number().int().min(0).max(2147483647),
});

export type CreateEventInput = z.infer<typeof createEventSchema>;

export const listEventsSchema = z.object({
  page: z.coerce.number()
    .int()
    .min(1)
    .max(2147483647)
    .default(1),

  limit: z.coerce.number()
    .int()
    .min(1)
    .max(100)
    .default(10),
});
