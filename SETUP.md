# Answerfolio setup

## Connected Supabase project

The website is configured for the Supabase project `GradeYourMains` in the Mumbai region. The database schema, row-level access rules, private `answer-files` Storage bucket, and Edge Functions are already deployed. The browser uses the project's publishable key from `config.js`; this key is designed for public browser use, while access is limited by database policies.

Supabase Auth stores login credentials securely in `auth.users`. The app's `public.profiles` table stores each user's display name and role; a database trigger creates a student profile when an account is registered. Passwords are never stored in `public.profiles`.

## Enable image OCR

OCR needs a Google Cloud Vision API key. Create the key in Google Cloud, enable the Vision API, and restrict the key to that API. Add it in the Supabase Dashboard under **Project Settings → Edge Functions → Secrets** using the name:

```text
GOOGLE_CLOUD_VISION_API_KEY
```

Keep this key in Supabase secrets. Never add it to `config.js`, the website, or GitHub. Once saved, the `process-answer` function can read it without being redeployed.

The current OCR flow processes image uploads. PDFs can be uploaded and stored privately, but PDF OCR has not been implemented yet.

## Run the website

From this folder, run `node serve.cjs` in a terminal and open `http://127.0.0.1:8000`. Keep the terminal open while using the site; press Ctrl+C to stop it. Opening `index.html` directly as a `file://` URL can block the sign-up script.

Students can create accounts. New accounts receive the `student` role. To promote a signed-up account to evaluator or admin, run this in the Supabase SQL Editor using that user's Auth UUID:

```sql
update public.profiles set role = 'evaluator' where id = 'AUTH_USER_UUID';
-- or
update public.profiles set role = 'admin' where id = 'AUTH_USER_UUID';
```

Once `Master@earth.com` has been registered and its email confirmed, promote it with this SQL:

```sql
update public.profiles p
set role = 'admin'
from auth.users u
where p.id = u.id and lower(u.email) = lower('Master@earth.com');
```

The Admin view then lists every upload and can open each private image. Use a long, unique password for an account with access to all student submissions; do not reuse the sample password in a public deployment.

## Current edit review rule

OCR text is saved as the initial student draft. The student can correct it on the next screen. Larger edits are sent to the human review queue when at least 3 words and 8% of the OCR word count change. This is a simple triage rule, not a semantic judgment. Each saved version is kept in revision history.

Automatic answer scoring, diagram analysis, ideal answers, and PDF OCR are future work. Before real student use, test OCR on representative handwriting, set up Auth email verification and redirect URLs, add rate limits and monitoring, and decide an approved privacy and retention policy for uploaded answers.


