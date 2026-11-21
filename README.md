# SmartSchool Backend (Node.js + Express + Supabase PostgreSQL)

REST API for the SmartSchool frontend. Login tokens (JWT), server-side role checks, validated input (zod), parameterised SQL, hashed passwords (bcrypt).

## 1. Get your Supabase connection string
1. Open your project in the Supabase dashboard and click **Connect** (top of the page).
2. Choose **Session pooler** and copy the URI. (The direct connection often fails on home networks and Termux because it is IPv6 only.)
3. It looks like:
   `postgresql://postgres.abcdxyz:[YOUR-PASSWORD]@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`
4. Replace `[YOUR-PASSWORD]` with your database password and **remove the square brackets**.
   If the password has characters like `@ # /`, reset it in *Project Settings -> Database* to a simpler one.

## 2. Set up the backend
```bash
npm install
cp .env.example .env        # then edit .env
```
In `.env` set:
- `DATABASE_URL` to the string from step 1
- `JWT_SECRET` to a long random value:
  `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
- `CORS_ORIGIN` to your frontend address, e.g. `http://localhost:8080`

SSL is switched on automatically for Supabase.

## 3. Create the tables and demo data
```bash
npm run db:check    # tests the connection
npm run db:setup    # creates tables, then loads demo data
npm run dev         # starts the API (use "npm start" in production)
```
Open http://localhost:3000/api/health. You should see `{"ok":true,...}`.

`npm run migrate` only creates/updates tables. `npm run seed` **wipes all data** and reloads the demo data, so do not run it once you have real records.

Demo logins: `admin@smartschool.test` / `admin123` and `teacher1@smartschool.test` (to `teacher15`) / `teacher123`. Change them before real use.

## Security note about Supabase
Supabase also exposes your tables through its own public API. `sql/schema.sql` turns on Row Level Security for every table with no policies, so that public API cannot read anything. This backend connects as the `postgres` role, which is not affected. Never put your database password or the Supabase service key in the frontend.

## Project layout
```
sql/schema.sql          tables and security rules
src/config.js           reads and checks .env
src/db.js               connection pool, query helpers, transactions
src/middleware/         login check, role check, error handling
src/routes/             one file per feature
src/utils/              grading, filters, access rules, activity log
src/scripts/            migrate, seed, check
```

## Endpoints (all start with /api, JSON)
| Area | Routes | Who |
|---|---|---|
| Auth | POST /auth/login, GET /auth/me, POST /auth/logout, POST /auth/change-password | all |
| Dashboard | GET /dashboard | all (scoped to the user) |
| Students | GET /, GET /:id | admin, teacher (own classes) |
| | POST /, PUT /:id, DELETE /:id, POST /import | admin |
| Teachers | GET /, GET /:id, POST /, PUT /:id, PATCH /:id/status, POST /:id/reset-password, DELETE /:id | admin |
| Assignments | GET /mine | teacher |
| | GET /, POST /, PATCH /:id, DELETE /:id | admin |
| Classes | GET /, GET /:id | admin, teacher (own classes) |
| | POST /, PUT /:id, PUT /:id/subjects, DELETE /:id | admin |
| Subjects | GET /, GET /:id/classes | all |
| | POST /, PUT /:id, DELETE /:id | admin |
| Assessments | GET /, GET /sheet, PUT /bulk | admin, teacher (assigned class and subject only) |
| Reports | GET /class/:classId, GET /student/:id (query: year, term) | admin, teacher (own classes) |
| Activity | GET / (append only) | admin all, teacher own |
| Settings | GET /, PUT / | all, admin |
| Admin | POST /admin/reset-demo (needs ALLOW_DEMO_RESET=true) | admin |

Errors look like `{ "error": "message", "details": [...] }` with status 400, 401, 403, 404 or 409.

## Troubleshooting
- **Connection failed**: run `npm run db:check`; use the Session pooler string; remove the brackets around the password.
- **Browser says network/CORS error**: add the frontend address to `CORS_ORIGIN` and restart the server.
- **Too many login attempts**: the login route allows 20 tries per 15 minutes per address.


## General and elective subjects

Class subject setup now stores a type for each offered subject: `general` or `elective`. Every active student in a class is eligible for its general subjects; a student is eligible for an elective only when `students.elective_subject_id` matches that subject. When a class offers electives, student creation/editing requires exactly one elective selection. Score sheets and result submission validate this eligibility on the server, and report calculations use only subjects enrolled by that student.

For an existing database, apply `sql/migrations/20261029_general_elective_subjects.sql` (or run the project's schema migration). Do not run the demo seed script against production data. Existing class subjects default to `general`; review class subject types and assign electives to existing students before entering elective scores. Student Excel imports now accept `ElectiveSubjectCode`, which must match the code of an elective offered by that student's class.

## Per-level report card layout settings (2026-10-30)

Administrators can now choose which report-card sections appear for Nursery, Primary, JSS and SSS independently. Open **Reports → Report card settings → Report card sections by education level**, select the sections for a level, and save that level's layout. The settings affect generated report-card PDFs for both class and individual students. Existing installations default to showing every section.

Apply the updated database schema with `npm run migrate` from the backend directory before using this feature. This command runs `sql/schema.sql`; it does not seed or reset school data. Do not run `npm run seed` or `npm run db:setup` against a production database.


## Security hardening (2026-11-21)

- Logout and password changes revoke existing JWT sessions by incrementing `users.token_version`.
- Apply `sql/migrations/20261121_add_token_version.sql` to the intended database before deploying this code. This migration only adds a defaulted integer column; it does not delete or rewrite school records.
- Teacher creation requires an explicit initial password, unless `DEFAULT_TEACHER_PASSWORD` is configured as a private random secret of at least 16 characters. The insecure built-in `teacher123` fallback has been removed.
- Student-list and assessment-list endpoints are explicitly limited to administrators and teachers. Teacher class/subject scoping remains in place.
- Run regression tests with `npm test`.
