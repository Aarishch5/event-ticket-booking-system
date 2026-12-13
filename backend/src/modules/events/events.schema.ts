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

export const eventParamsSchema = z.object({
  id: z.uuid('Invalid event ID'),
});

export const updateEventSchema = createEventSchema
  .omit({ total_seats: true })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one event field to update',
  });

export type UpdateEventInput = z.infer<typeof updateEventSchema>;

export const addSeatsSchema = z.object({
  seats: z.number()
    .int()
    .min(1)
    .max(2147483647),
});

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

const priceFilter = z.string()
  .trim()
  .min(1)
  .transform(Number)
  .pipe(createEventSchema.shape.ticket_price);

export const searchEventsSchema = listEventsSchema.extend({
  name: z.string().trim().min(1).max(200).optional(),

  venue: z.string().trim().min(1).max(255).optional(),

  category: z.string().trim().min(1).max(100).optional(),

  date_from: z.iso.date().optional(),

  date_to: z.iso.date().optional(),

  min_price: priceFilter.optional(),

  max_price: priceFilter.optional(),
})
  .refine((data) => {
    if (!data.date_from || !data.date_to) {
      return true;
    }

    return data.date_from <= data.date_to;
  }, {
    message: 'End date must be on or after start date',
    path: ['date_to'],
  })
  .refine((data) => {
    if (data.min_price === undefined || data.max_price === undefined) {
      return true;
    }

    return data.min_price <= data.max_price;
  }, {
    message: 'Maximum price must be greater than or equal to minimum price',
    path: ['max_price'],
  });

export type SearchEventsInput = z.infer<typeof searchEventsSchema>;
