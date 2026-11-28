# Geniotech learning platform

Bilingual (English / Arabic) STEM learning platform. Vite + vanilla JS + Supabase.
Roles: admin (owner), teacher, student, parent.

## 1. Run locally

```bash
npm install
cp .env.example .env        # then fill in the two values (Supabase > Project Settings > API)
npm run dev                 # http://localhost:5173
```

Use only the **anon public** key in `.env`. Never put the service-role key in this project.

## 2. Set up Supabase (once)

1. Create a project at supabase.com.
2. SQL Editor: run `supabase/schema.sql` (tables, security rules, private video bucket).
   Optional: run `supabase/seed.sql` for sample courses.
   (If you already ran an earlier schema, run all unapplied migrations in order, including `supabase/migrations/004_retryable_quiz_gating.sql` and `supabase/migrations/005_quiz_answer_and_timing.sql` for retryable questions, accurate answer feedback, and lesson completion gating.)
3. Authentication > Providers > Email: turn **on** "Confirm email". New accounts remain unable to sign in until the admin approves them.
4. Create the first admin:
   - Authentication > Users > Add user: email `admin@geniotech.app`, a strong password, tick "Auto confirm".
   - SQL Editor, using that user's UUID:
     `insert into public.profiles (id, username, full_name, role) values ('<UUID>','admin','Head Admin','admin');`
5. Apply `supabase/migrations/006_admin_approved_signup.sql` in the SQL Editor.
6. Configure Gmail sending for approval notifications:
   - Sign in to Google Apps Script as `geniotech2232@gmail.com`, create a project, and paste in `scripts/approval-mailer.gs`.
   - In Apps Script project settings, add a Script Property named `MAILER_SECRET` with a long random secret.
   - Run `authorizeMailer` once from the Apps Script editor and grant its Gmail permission.
   - Deploy the project as a Web app, executing as your account and allowing access to anyone. Copy the deployment URL. The script only sends to the fixed admin address and rejects calls without the shared secret.
   - In Supabase > Edge Functions > Secrets, set `APPROVAL_MAILER_URL` to that deployment URL, `APPROVAL_MAILER_SECRET` to the same random secret, and `SITE_URL` to the deployed site URL (for local testing, `http://localhost:5173`).
7. For the AI chat, apply `supabase/migrations/007_ai_chat_rate_limit.sql` in the SQL Editor, then add `GEMINI_API_KEY` under Supabase > Edge Functions > Secrets. Keep this key server-side; never add it to frontend environment variables or source control. The chat is not stored by Geniotech and each account is limited to 20 requests per hour.
8. Deploy the Edge Functions:
   ```bash
   npm i -g supabase            # or: npx supabase ...
   supabase login
   supabase link --project-ref <YOUR-PROJECT-REF>
   supabase functions deploy admin-users
   supabase functions deploy signup-requests
   supabase functions deploy ai-chat
   ```
9. Student, parent, and teacher users can now sign up from the site. Each request sends a one-time approval link to `geniotech2232@gmail.com`. The admin reviews and approves or rejects the request from that link; approved users sign in with their username and password. A parent signup must provide the username of an existing student.

## 3. Deploy

`npm run build` creates `dist/`. Upload it to Vercel or Netlify and set the same two `VITE_` variables there.
Then add the site URL in Supabase > Authentication > URL Configuration.

## Where things live

| File | What it does |
|---|---|
| `src/main.js` | start-up, login flow, every button and form |
| `src/views.js` | pages: landing, login, student / parent / admin / teacher dashboards, modals |
| `src/player.js` | video player, pop-up quizzes, XP, PDF certificate |
| `src/api.js` | all Supabase calls (the only file that talks to the database) |
| `src/i18n.js` | English and Arabic text (add a key to both) |
| `src/styles.css` | design tokens and styles (light and dark) |
| `supabase/schema.sql` | tables, Row Level Security, quiz and XP functions |
| `supabase/functions/admin-users` | server function that lets an admin delete users |
| `supabase/functions/signup-requests` | public signup requests and one-time admin approval links |
| `supabase/functions/ai-chat` | authenticated, rate-limited Gemini chat endpoint |

## Security model (short)

- Logins are Supabase Auth users (`username@geniotech.app`). Pending users are created unconfirmed and have no profile; an admin approval creates the profile and confirms the account.
- Signup approval links are random, one-time tokens that expire after 48 hours. Only their hashes are stored in the database.
- The Gmail account authorizes the Apps Script mailer. Keep the shared mailer secret only in Apps Script Script Properties and Supabase Edge Function Secrets; never add it to `.env`, frontend code, or source control. The submitted contact email is included in the admin approval notice but is not independently verified.
- Students cannot read quiz answers; they call `submit_quiz_answer`, and the server checks the answer.
- XP, lesson progress and certificates are written only by server functions, never directly by the browser.
- A parent sees only linked children. Videos are in a private bucket and played through short-lived signed links.

## Known limits / next ideas

- Teachers cannot preview lessons yet (lessons play from student accounts).
- No password reset screen yet (admin can reset in the Supabase dashboard).
- Course thumbnails are set in SQL (`thumb_path`); an upload field is a good next step.
- Lists load up to 1,000 rows per table; add paging when you grow past that.
