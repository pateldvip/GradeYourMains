# GradeYourMains

A starter website for UPSC Mains answer practice. Students upload an answer image, review text extracted from it, and can correct OCR mistakes. Substantive edits enter a human evaluator queue.

## What is included

- Student sign-up and sign-in with Supabase Auth
- Private image/PDF upload storage
- Handwriting OCR for images with Google Cloud Vision
- Editable OCR text, answer history, and revision records
- Student, evaluator, and admin roles
- Evaluator queue with access to the original upload and review notes
- PostgreSQL schema and access policies

PDFs can be uploaded and stored, but PDF OCR is not enabled yet. Automatic answer scoring, diagram analysis, and ideal answers are future work.

## Get started

The website is connected to its Supabase project. Add the Google Cloud Vision key as a Supabase secret as described in [SETUP.md](SETUP.md), then serve this folder over HTTP and open the site. Do not open it directly as a `file://` page.

The Supabase public key belongs in the browser config. Never put the Supabase service-role key or Google Vision key in frontend files.

## Understand the architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for flow diagrams, API call explanations, and the reasons behind the current technology choices.

