# Event Ticket Booking System

Express, TypeScript and PostgreSQL backend with a Vite, React and Tailwind frontend.

## Setup

Use Node.js 24, npm and PostgreSQL. Create a database named `booking_system_backend` and add `backend/.env`:

```env
PORT=3000
PGHOST=localhost
PGPORT=5432
PGDATABASE=booking_system_backend
PGUSER=postgres
PGPASSWORD=your_database_password
JWT_SECRET=replace_with_a_long_random_secret
```

Run each app in a separate terminal:

```sh
cd backend
npm ci
npm run dev
```

```sh
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173. Vite forwards `/api` to the backend on port 3000. Database tables are created on backend startup.

Registration, login and event search work. Sessions last until expiry or the browser tab closes. Prices use INR; date filters use UTC. Bookings and admin pages are still placeholders. To change API settings, copy `frontend/.env.example` to `.env.local` inside `frontend/`. Never put secrets in `VITE_*` variables.

## API

Register and log in at `/api/auth/register` and `/api/auth/login`. Event and booking endpoints require a bearer token.

| Method | Path | Action |
| --- | --- | --- |
| GET | `/api/events` | List upcoming events |
| GET | `/api/events/search` | Filter by name, venue, category, date or price |
| POST | `/api/events` | Create event (admin) |
| PUT / DELETE | `/api/events/:id` | Update / delete event (admin) |
| POST | `/api/events/:id/add-seats` | Add seats (admin): `{"seats": 5}` |
| POST | `/api/events/:id/book` | Book tickets: `{"tickets": 2}` |
| GET | `/api/bookings/me` | View own bookings |
| POST | `/api/bookings/:id/cancel` | Cancel before the event starts |

To make a local user an admin, run this SQL and log in again:

```sql
UPDATE users SET role = 'admin' WHERE email = 'your_email@example.com';
```

## Checks

Run `npm test` and `npm run build` in each app directory. Backend tests need PostgreSQL. The frontend build goes to `frontend/dist/`.
