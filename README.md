# Island Homes

Island Homes is a property and rental management application for Trinidad and Tobago. It brings rental discovery, tenant applications, leases, rent records, maintenance requests, and role-based dashboards into one responsive workspace.

## Project documentation

- [User stories and acceptance criteria](./docs/user-stories.md)
- [Initial product backlog](./docs/product-backlog.md)
- [Scrum process and sprint templates](./docs/scrum-guide.md)

## Continuous integration

The GitHub Actions workflow runs frontend lint/build and API tests/checks on pushes and pull requests to `main`, `staging`, and `feature` branches (including `feature/*`).

## Stack

- React, Vite, React Router, and Axios
- Node.js, Express, and Mongoose (`server/`)
- MongoDB Atlas
- Railway for hosting the frontend and API

## Run locally

Requirements: Node.js LTS and an Atlas connection string (or a local MongoDB instance).

1. Install frontend packages: `npm install`
2. Copy `.env.example` to `.env`; its `VITE_API_URL` defaults to `http://localhost:4000/api/v1` for the local API.
3. Copy `server/.env.example` to `server/.env` and set the database URI, JWT secret, and frontend origin.
4. Install API packages: `npm --prefix server install`
5. Start the API: `npm run dev:api`
6. In a second terminal, start the frontend: `npm run dev`

Run the API test suite with `npm run test:api`, and make a production frontend bundle with `npm run build`.

## MongoDB Atlas database

Create an Atlas cluster, then use this database name:

**Database:** `island_homes`

Mongoose creates these collections on the first write:

| Collection | Stores |
| --- | --- |
| `users` | Tenant, property manager, and admin accounts |
| `properties` | Managed property details and addresses |
| `units` | Rentable units and availability |
| `applications` | Tenant applications |
| `leases` | Lease terms and status |
| `payments` | Rent payments and void history |
| `maintenancerequests` | Maintenance requests, notes, and assignment |

You do not need to pre-create the collections or add documents; connecting the API and creating the first record will create them. An optional demo-data script is described below. In Atlas, create a database user and allow your development IP under **Network Access**. Copy the Atlas connection string and replace the username, password, and cluster host in `server/.env`; keep the database path as `/island_homes`. Avoid allowing all IP addresses in production unless required by your hosting network.

Example shape (replace the placeholders; do not commit real credentials):

```text
mongodb+srv://<username>:<password>@<cluster-host>/island_homes?retryWrites=true&w=majority
```

## Optional demo data

For development, set `MANAGER_EMAIL` to an existing active property manager and set `DEMO_TENANT_PASSWORD` in `server/.env` to a unique password of at least 12 characters. From the project root, run `npm run seed:demo`. This idempotently creates four clearly labeled demo properties, eight units (four vacant public listings), four synthetic tenant accounts (`demo.tenant1@example.test` through `demo.tenant4@example.test`), and four active demo leases. It does not run automatically; confirm `MONGODB_URI` points to the intended development database before running it. Do not use demo data or credentials in production.

## Railway and MongoDB Atlas

Create a Railway project with two services from this repository. The root `railway.json` configures the web service; `server/railway.json` configures the API service. Set each service's root directory as shown:

- **API service:** set the service root directory to `server`; its Railway config runs `npm start` and checks `/api/v1/health`. Add `NODE_ENV=production`, `MONGODB_URI`, a random `JWT_SECRET` of at least 32 characters, and `CLIENT_ORIGIN` as Railway variables. Set Atlas network access deliberately for Railway egress.
- **Web service:** use the repository root; its Railway config builds with `npm ci && npm run build` and starts the Vite preview server on Railway's `$PORT`. Set `VITE_API_URL` to the public API URL ending in `/api/v1` as a Railway build variable. Vite preview provides the SPA fallback to `index.html` for this capstone deployment.

Use the Railway-generated HTTPS domains in the API's `CLIENT_ORIGIN` and the frontend's `VITE_API_URL`. Keep the API's secure cookie settings enabled in production; use `COOKIE_SAME_SITE=none` only when the web app and API are on different sites. Never commit either `.env` file or put credentials in the repository. See `.env.example` and `server/.env.example` for variable names only.

## Product and accessibility notes

The public experience is designed for rental search; authenticated workspace pages adapt to the signed-in role. Forms provide labels, errors, focus states, and keyboard-accessible controls. Layouts support narrow mobile screens as well as desktop dashboards. Rent is displayed in Trinidad and Tobago dollars.

AI assistance was used to scaffold and implement parts of the application. Review and test the code, understand each feature before presenting it, and disclose this assistance in the capstone report as required by the course brief.
