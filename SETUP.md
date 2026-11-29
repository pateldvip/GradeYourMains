# Answerfolio backend setup

This project uses Supabase Auth, Postgres, and a private Storage bucket. Google Cloud Vision handles first-pass OCR for image files. Uploaded PDFs are retained privately, but PDF OCR is not enabled in this first implementation.

## 1. Create and link Supabase

1. Create a Supabase project and install the Supabase CLI.
2. From this folder, run `supabase login` and `supabase link --project-ref YOUR_PROJECT_REF`.
3. Run `supabase db push` to create the tables, access policies, and private `answer-files` bucket.
4. Copy `config.example.js` to `config.js` and fill in the Project URL and publishable (or legacy anon) key from the Supabase API settings. The browser key is intended to be public; table and storage access are restricted by RLS.

## 2. Configure OCR and deploy functions

Enable the Google Cloud Vision API in a Google Cloud project, create an API key, and restrict it to the Vision API. Then set the function secret and deploy:

```sh
supabase secrets set GOOGLE_CLOUD_VISION_API_KEY=YOUR_RESTRICTED_KEY
supabase functions deploy process-answer
supabase functions deploy save-answer-edit
```

Supabase injects its project URL, anon key, and service role key into Edge Functions. The service role key is used only inside the functions and must never be added to `config.js` or browser code.

## 3. Run the site

Serve this folder over HTTP (for example, `python -m http.server 8000`) and open `http://localhost:8000`. Direct `file://` pages may block browser module loading.

Students can create their own accounts. New accounts receive the `student` role. To add an evaluator or admin, use the Supabase SQL editor as the project owner:

```sql
update public.profiles set role = 'evaluator' where id = 'AUTH_USER_UUID';
-- or
update public.profiles set role = 'admin' where id = 'AUTH_USER_UUID';
```

## Current edit review rule

OCR text is saved as the initial student draft. The student can edit it on the next screen. The first-pass queue flag compares normalized word counts and flags larger changes (at least 3 word changes and 8% of the OCR word count). This is triage for human review, not a semantic judgment about whether the answer's meaning changed. Each saved edit is kept in revision history. Staff can see flagged answers and record review notes.

## Before real student use

OCR quality should be measured on representative handwriting and scan quality. Add rate limits and production monitoring, configure Auth email verification and allowed redirect URLs, and consider an institution-approved privacy/retention policy for answer images. Evaluation scores and model answers are not implemented yet.
