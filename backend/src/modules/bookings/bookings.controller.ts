import type { Request, Response } from 'express';

import { eventParamsSchema } from '../events/events.schema.js';
import { bookEvent, getUserBookings, cancelBooking } from './bookings.service.js';
import { bookingParamsSchema } from './bookings.schema.js';

export async function list(req: Request, res: Response) {
  const bookings = await getUserBookings(req.user!.user_id);

  res.json({ bookings });
}

export async function book(req: Request, res: Response) {
  const { id } = eventParamsSchema.parse(req.params);

  const booking = await bookEvent(id, req.user!.user_id, req.body.tickets);

  res.status(201).json(booking);
}

export async function cancel(req: Request, res: Response) {
  const { id } = bookingParamsSchema.parse(req.params);

  const booking = await cancelBooking(id, req.user!.user_id);

  res.json(booking);
}
