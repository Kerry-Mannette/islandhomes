# Island Homes API

Express 4 / Mongoose API. Run from this directory with Node.js 20+:

1. Copy `.env.example` to `.env`; configure a MongoDB Atlas or local `MONGODB_URI`, a random `JWT_SECRET` of at least 32 characters, and the browser app's exact origin(s) in `CLIENT_ORIGIN` (comma-separated).
2. Set `SEED_INITIAL_PASSWORD` privately in `.env` if any core account is missing; use at least 12 characters.
3. Run `npm install`, `npm run seed`, then `npm run dev`. The production entry point is `npm start`.

The service expects `MONGODB_URI`, `JWT_SECRET`, `CLIENT_ORIGIN`, and `PORT` at runtime. Railway can deploy this directory using `railway.json`; configure those variables in its environment, set `NODE_ENV=production`, and use an Atlas connection string with network access for Railway. `COOKIE_SECURE` defaults to true in production and false elsewhere. Set `COOKIE_SAME_SITE=none` only when the browser app is on a different site (and keep secure cookies enabled); same-site deployments should use `lax`. Never deploy `.env` or use the sample admin credentials.

## Core seed accounts

`npm run seed` idempotently creates the admin (`admin@islandhomes.com`) and two property managers (`manager1@islandhomes.com`, `manager2@islandhomes.com`). Manager phone numbers are set to `1868-123-4567`. The command does not delete application data or overwrite existing account passwords. If an account already exists with the expected role, it is left unchanged.

The three accounts use `SEED_INITIAL_PASSWORD` when set. Otherwise, `ADMIN_PASSWORD`, `MANAGER1_PASSWORD` (or legacy `MANAGER_PASSWORD`), and `MANAGER2_PASSWORD` (or legacy `MANAGER_PASSWORD`) are used. Set passwords privately and never commit `.env`. The same database is shared by development and production, so seeding that database makes these accounts available in both. Change any shared temporary password after signing in.

If Node.js fails with `querySrv ECONNREFUSED` while resolving Atlas, set `MONGODB_DNS_SERVERS` to a resolver reachable from your network (for example, `1.1.1.1`) in the environment running the seed command.

## API outline

All routes are prefixed with `/api/v1`; the previous unversioned `/api` prefix is not mounted. Auth is available via an httpOnly `token` cookie (credentials included for browser requests) or an Authorization bearer token.

| Area | Routes |
| --- | --- |
| Health | `GET /health` |
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` |
| Public search/details | `GET /listings?region=&city=&type=&minBedrooms=&minRent=&maxRent=&search=&page=&limit=`, `GET /listings/:unitId` |
| Properties/units | `GET/POST /properties`, `GET/PATCH/DELETE /properties/:id`; `GET/POST /properties/:propertyId/units`; `PATCH /units/:id` |
| Applications | `GET/POST /applications`, `PATCH /applications/:id/status`, `POST /applications/:id/withdraw` |
| Leases | `GET/POST /leases`, `GET /leases/:id`, `PATCH /leases/:id/status` |
| Payments | `GET /payments`, `POST /leases/:leaseId/payments`, `PATCH /payments/:id/paid`, `POST /payments/:id/void` |
| Maintenance | `GET/POST /maintenance`, `PATCH /maintenance/:id/status` |
| Dashboard/users | `GET /dashboard`; admin-only `GET/POST/PATCH /users`; `DELETE /users/:id` deletes tenants and linked records, or transfers a manager's properties and history to an active replacement manager before deleting the account |

Roles are `tenant`, `landlord`, and `admin`. New registrations are always tenants; an admin is bootstrapped with `npm run seed`. Property managers can manage only properties assigned to them; administrators can manage all properties and assign them to active property managers. Property records support up to four compressed JPEG gallery images in addition to the legacy main photo. Tenants can access their own applications, leases, payments, and maintenance requests. Mutating cookie-authenticated requests also require a configured `Origin`, providing CSRF defense alongside SameSite cookies and the CORS allow-list. Payments are never deleted; voiding preserves an audit record. List endpoints use `page`/`limit` pagination (maximum 100 records per page).

`GET /dashboard` returns role-specific data. Tenants receive `currentLease` (or `null`), `outstandingBalance`, `nextRentDue` (or `null`), pending-application/open-maintenance counts, and the latest 10 `paymentHistory` and `maintenanceHistory` records. Landlords and admins receive portfolio counts including `properties`, active inventory `units`, `availableUnits`, `occupiedUnits`, `occupancyRate` (percentage; excludes inactive properties/units), `activeLeases`, pending applications, open maintenance requests, and outstanding payment count. They also receive `rentCollected` (paid payments month-to-date in UTC), `rentDue` (unpaid amounts due before the next UTC month), `overdueCount` (unpaid monthly rent installments past their due date across active leases), and `endingLeases` (active leases ending within 30 days). Occupancy and financial totals are computed using MongoDB aggregation.

Rent is due on the first of each month. A lease starting after the first begins monthly rent the following month. The tenant dashboard shows the earliest unpaid rent period or next upcoming period; an unpaid amount is overdue after the due date has passed. The API checks overdue rent hourly and sends the responsible property manager an in-app notification once per unpaid month.

All tenant payments are recorded from the Payments section. The first recorded payment for each lease is classified as its security deposit and reserves that unit; later payments on that lease are classified as rent and require a rent period. Draft leases can receive the initial deposit, but monthly rent can only be recorded for active leases. Rent dashboards and overdue calculations exclude security deposits. The API migrates the previous property-scoped deposit index at startup, and payment history corrects older first payments to security deposits.

Administrators can permanently delete tenant accounts. This removes the tenant's applications, leases, payments, maintenance requests, favorites, and related notifications, and updates units released by deleted active leases. To delete a property manager, send an active `replacementManagerId`; properties and manager references in leases, applications, payments, and maintenance history transfer to that manager in the same transaction. Administrator accounts cannot be deleted through this endpoint.

Run `npm test` and `npm run check` for backend tests and syntax checks.
