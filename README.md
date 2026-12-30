# Rewind

Friends' posts, newest first. No ads, no ranking. A static site (GitHub Pages) with accounts, posts and photos in Supabase.

- `index.html`, `app.js`, `app.css`, `privacy.html`: the site
- `config.js`: the Supabase project address and **publishable** key. Never put a secret key in this repo.
- `supabase/schema.sql`: tables, privacy rules and photo storage. Run once on a new project.
- `test/`: privacy checks (`node test/rules.mjs`) and a multi-user browser run (`python3 test/ui.py`)

## Setup
1. Run `supabase/schema.sql` in a new Supabase project.
2. In Supabase, under Authentication, set the Site URL (and redirect URL) to the site's address, and the minimum password length to 8. Keep "Confirm email" on.
3. Put the project address and publishable key in `config.js`.
4. **Sign up first.** The first account becomes the owner: everyone's first friend, and the one who sees reports.
5. Before inviting anyone, add an email sender under Authentication > Emails > SMTP. Without it, Supabase only emails members of its own project team, so friends could not confirm accounts or reset passwords.
