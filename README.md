# Event Ticket Booking System

An event booking backend using Node.js, Express, TypeScript and PostgreSQL.

## Setup

Use Node.js 24, npm and PostgreSQL. Create a database called `booking_system_backend`.

Create `backend/.env` and fill in your database password and a random JWT secret:

```env
PORT=3000
PGHOST=localhost
PGPORT=5432
PGDATABASE=booking_system_backend
PGUSER=postgres
PGPASSWORD=your_database_password
JWT_SECRET=replace_with_a_long_random_secret
```

Start the server:

```sh
cd backend
npm ci
npm run dev
```

The server creates the tables on startup. The API runs at `http://localhost:3000/api`.

## Flow

Users can register, log in, find events and book tickets. They can view their bookings and cancel before the event starts.

Use the login token as a Bearer Token in Postman for event and booking requests.

Admins can create, update and delete events, and add seats. To make your local account an admin, run this after registering, then log in again:

```sql
UPDATE users SET role = 'admin' WHERE email = 'your_email@example.com';
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Check the server |
| POST | `/api/auth/register` | Register |
| POST | `/api/auth/login` | Log in |
| GET | `/api/events` | List upcoming events |
| GET | `/api/events/search` | Search by name, venue, category, date or price |
| POST | `/api/events` | Create an event (admin) |
| PUT | `/api/events/:id` | Update event details (admin) |
| DELETE | `/api/events/:id` | Soft-delete an event (admin) |
| POST | `/api/events/:id/add-seats` | Add seats with `{"seats": 5}` (admin) |
| POST | `/api/events/:id/book` | Book with `{"tickets": 2}` |
| GET | `/api/bookings/me` | View your bookings |
| POST | `/api/bookings/:id/cancel` | Cancel your booking |

Booking prices stay the same if an event's price changes. Cancelling returns the seats. Events with confirmed bookings cannot be deleted.

## Checks

Run `npm test`, `npm run typecheck` and `npm run build` from `backend/`. Keep PostgreSQL running for the tests.
