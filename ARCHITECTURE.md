# How Answerfolio works

This guide explains what happens after a student uploads an answer, where each piece of the system lives, and why the first version uses its current tools. No programming background is needed.

## The parts of the system

| Part | In everyday terms | What it does here |
| --- | --- | --- |
| Frontend | The page the student sees | Sign-in, upload, show OCR text, let the student correct it, and show answer history. It is HTML, CSS, and browser JavaScript. |
| API | A way for two programs to ask each other to do something | The page asks Supabase to sign in, store a file, or read a record. It asks a Supabase Edge Function to run OCR or save a reviewed answer. |
| Supabase Auth | The sign-in desk | Checks who the student, evaluator, or admin is. |
| Supabase Storage | A private file cabinet | Stores the image or PDF. The database stores the file's path, not its contents. |
| PostgreSQL database | Organized tables of records | Stores profiles, answer details, OCR text, revisions, and evaluator review records. |
| Supabase Edge Functions | Small backend programs | Check the signed-in user, call Google Vision without exposing its key, and save trusted results. They are written in TypeScript and run on Deno. |
| Google Cloud Vision | A handwriting reader | Receives an image and returns text it can recognize. It does not decide whether an answer is good. |

## Upload and OCR flow

```mermaid
flowchart TD
    S[Student in browser] -->|1. Sign in| A[Supabase Auth]
    A -->|Signed-in session token| S
    S -->|2. Upload image or PDF with session token| F[Supabase private Storage]
    F -->|File path| S
    S -->|3. Create answer record| D[(PostgreSQL database)]
    S -->|4. Call process-answer with answer ID| E[Supabase Edge Function<br/>TypeScript on Deno]
    E -->|5. Check session and ownership| A
    E -->|6. Read private file using backend credentials| F
    E -->|7. Send image bytes + OCR request| G[Google Cloud Vision]
    G -->|Recognized text + confidence details| E
    E -->|8. Save OCR text + status + first revision| D
    E -->|9. Return recognized text| S
    S -->|10. Show editable text on review screen| S
```

### What an API call means

An API call is one program sending a request to another program and receiving a response. For example, when you press **Save answer**, the browser sends the selected file to Supabase Storage. Supabase replies with success or an error. The browser then creates a database record that points to the stored file.

In this project the browser uses the Supabase JavaScript library, which packages up the network requests. The calls still travel over the internet to the Supabase project.

### The calls in order

1. **Sign in:** the page sends email and password to Supabase Auth. Auth checks them and returns a session token. The token is proof that the current browser session belongs to a signed-in user.
2. **Upload the file:** the browser sends the image or PDF to the private `answer-files` bucket. The path starts with that student's user ID.
3. **Create the answer record:** the browser inserts a row into `answers` with the file path, name, question context, and upload status.
4. **Start OCR:** the browser calls the `process-answer` Edge Function with the answer ID and its session token.
5. **Check permission and fetch the image:** the function checks the token and confirms the answer belongs to the student. The backend then reads the private file.
6. **Ask Vision to read it:** the function sends the image to Google Cloud Vision's document text detection API. Google returns recognized text and OCR details.
7. **Save and show the result:** the function saves the extracted text and its first revision in PostgreSQL, then returns the text to the browser. The page shows it in an editor so the student can correct mistakes.

The Google Vision key is stored as a Supabase backend secret. It is never sent to the browser. The Supabase public/publishable key is expected to appear in browser code; it does not grant unrestricted access because database and storage rules still check the signed-in user. Supabase describes those database rules as [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).

## Student edit and evaluator flow

```mermaid
flowchart LR
    T[Student edits OCR text] -->|Save reviewed answer| X[save-answer-edit function]
    X -->|Compare with original OCR text| H{Large word changes?}
    H -->|No| R[Save revision; status ready]
    H -->|Yes| Q[(Evaluation review queue)]
    Q --> EV[Evaluator or admin]
    EV -->|Open original upload; save notes| Q
    EV -->|Complete review| D[(Answer status updated)]
```

The current rule compares the edited text with the original OCR text. It flags edits when it detects at least 3 word changes and the change is at least 8% of the original word count. Every saved edit is kept in `answer_revisions`.

This is a simple first-pass triage rule. It does not understand meaning: a short but important change could be missed, and harmless corrections could be flagged. A later version can replace it with a more deliberate review rule or a semantic change detector. Evaluator review notes are supported; automatic scoring and ideal answers are not built yet.

## How access is separated

- **Student:** can create an answer for their own account, see their own answers, and edit their OCR text through the backend function.
- **Evaluator:** can see the review queue and the original answer file, then add review notes and complete a review.
- **Admin:** currently has the evaluator queue access. An administrator assigns roles through the Supabase database; a role-management screen has not been added yet.

These checks are enforced by the database and private Storage policies, as well as by the backend functions. Hiding a button in the page would not be enough to protect private student work.

## Why plain JavaScript instead of React or Vue?

React and Vue are frontend frameworks. They help organize large interfaces into reusable pieces called components, and they are useful when a site has many screens, complex state, or a larger frontend team.

The first page is small: one upload flow, one text editor, a history view, and a staff queue. Plain browser JavaScript keeps the first version easier to inspect and avoids adding a build system and framework concepts while the workflow is still being shaped. This is a scope choice, not a claim that React or Vue are worse.

If the product grows to include dashboards, evaluation rubrics, question banks, detailed user management, or many reusable screens, React or Vue may make the frontend easier to maintain. The database and Edge Functions can stay the same if the frontend is later rewritten.

## Why PostgreSQL instead of MySQL?

MySQL is a capable relational database and could store this kind of information. PostgreSQL was chosen mainly because **Supabase is built around PostgreSQL**: its database, generated APIs, and row-access rules work together as one service. Using MySQL would mean choosing a different backend platform or building more of the API and access-control layer ourselves.

PostgreSQL also fits the shape of this data:

- **Relationships and consistency:** an answer belongs to a student; revisions and review records belong to an answer. Foreign keys and constraints help prevent orphaned or invalid records.
- **Database-enforced access rules:** PostgreSQL Row Level Security can filter records based on the signed-in user's identity and role. In this project, that helps enforce “students see their own answers; staff can see assigned work” at the data layer.
- **Room for structured results:** if later we keep Vision's block/paragraph data or structured evaluation results, PostgreSQL supports JSONB alongside normal typed columns. The first version currently saves extracted text and confidence as regular columns.
- **Fewer separate services:** Supabase provides the PostgreSQL database, Auth, Storage, and Edge Functions together, which reduces the amount of backend plumbing for this prototype.

These are practical benefits for this project, not proof that PostgreSQL is always better than MySQL. If an existing team already operated MySQL infrastructure or needed a MySQL-specific feature, MySQL could be the sensible choice. Here the strong reason is that Supabase's integrated database is PostgreSQL.

## Current boundaries

- Image OCR is connected in code; the Google Cloud project key and Supabase project still need to be configured before it can run.
- PDFs can be uploaded and stored, but PDF OCR is not enabled yet.
- Evaluators can record human notes. Automated answer scoring, diagram understanding, and model answers remain future features.
- The answer page is currently a simple frontend; no React or Vue build is required.
