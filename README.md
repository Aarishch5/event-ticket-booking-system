# Event Ticket Booking System

An app to find events and book tickets. Built with React, Vite and Tailwind, with an Express, TypeScript and PostgreSQL backend.

Signup, login, event search, booking and cancellation are ready. Admins can create, edit and delete upcoming events, and add seats.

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

Open http://localhost:5173. The backend runs on port 3000 and creates the database tables on startup.

To make a local user an admin, run this SQL and log in again:

```sql
UPDATE users SET role = 'admin' WHERE email = 'your_email@example.com';
```

## Tests and build

Run `npm test` and `npm run build` in both app folders. Backend tests need PostgreSQL.

47 frontend tests, 22 backend checks and both builds pass. Desktop and mobile browser checks pass with sample data. Deployment is next.
