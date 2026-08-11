# EstateHub

A real-estate listing platform built with React (Next.js), Node.js (Express), PostgreSQL, and TypeScript.

## Main features

- User authentication and role-based access
- Property listings, search, filters, pagination, and similar properties
- Image uploads and processing
- Lead inquiries with duplicate and rate-limit protection
- OpenAPI documentation

## Screenshots

### Homepage

![EstateHub homepage](./docs/screenshots/home%201.png)

![EstateHub homepage listings](./docs/screenshots/home%202.png)

### Browse listings

![All property listings](./docs/screenshots/All%20properties.png)

![Property filters](./docs/screenshots/Filters.png)

![Property details](./docs/screenshots/Property%20details.png)

### Authentication

![Login page](./docs/screenshots/Login.png)

![Sign up page](./docs/screenshots/Signup.png)

### Post a property

![Post property step one](./docs/screenshots/post%20property%201.png)

![Post property step two](./docs/screenshots/Post%20property%202.png)

![Post property step three](./docs/screenshots/post%20property%203.png)

### Dashboard

![User dashboard](./docs/screenshots/User%20dashboard.png)

![Inquiries](./docs/screenshots/Inquiries.png)

## Quick start

For detailed PostgreSQL setup and troubleshooting, see [SETUP.md](./SETUP.md).

```bash
docker compose up -d postgres
npm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
npm run db:migrate
npm run db:seed
npm run dev
```

Open:

- Web app: http://localhost:3000
- API: http://localhost:4000/api/v1
- Swagger: http://localhost:4000/api-docs
- Health: http://localhost:4000/health

Demo accounts use the password `Password123`:

- `demo@estatehub.dev`
- `buyer@estatehub.dev`

## Project structure

```text
apps/api  Express API, PostgreSQL, migrations, jobs, and tests
apps/web  Next.js frontend, routes, components, and API clients
```

The API is organized by feature. Each module follows:

```text
routes -> controller -> service -> repository
```

## Useful commands

```bash
npm run dev
npm run test
npm run lint
npm run verify:plans --workspace @estatehub/api
npm run verify:api --workspace @estatehub/api
```
