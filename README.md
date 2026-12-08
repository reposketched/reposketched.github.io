# Sooryashankar Joy: personal site

A plain HTML/CSS/JS site with no build step, ready for GitHub Pages.

## Deploy to GitHub Pages

1. Create a new **public** repository named exactly **`reposketched.github.io`**.
2. Upload every file in this folder to the root of that repo (`index.html`, `playground.js`, `404.html`, `resume.pdf`, `.nojekyll`, `posts/`, `assets/`, `vendor/`).
   ```bash
   cd site
   git init && git add . && git commit -m "Initial site"
   git branch -M main
   git remote add origin https://github.com/reposketched/reposketched.github.io.git
   git push -u origin main
   ```
3. On GitHub, open **Settings → Pages** and set **Source: Deploy from a branch**, **Branch: `main` / root**.
4. After about a minute the site is live at **https://reposketched.github.io**.

## Editing

| What | Where |
|---|---|
| Text in any section | `index.html`; each section is marked `<!-- SECTION NAME -->` |
| Languages and flags | `LANGS` array near the bottom of `index.html` |
| Blog posts | Copy `posts/_template.html` to a new file and add an entry to the `POSTS` array in `index.html` |
| Resume | Replace `resume.pdf` (keep the same file name) |
| Project links | Each project's `github ↗` link points to your profile; change it to the repo URL |
| Playground widgets | `playground.js` (chess, oscilloscope, clock); chess engine lives in `vendor/` |
| Accent color | `--accent` in the `:root` and `[data-theme="dark"]` CSS blocks |

## Optional: free analytics (GoatCounter)

1. Sign up at https://www.goatcounter.com (free for personal sites, no cookies).
2. In `index.html`, find the commented `goatcounter` script in `<head>`, uncomment it, and replace `YOURCODE` with your code.

## Features

A playground with a playable chess game against Stockfish 10 ("GM Ryska, 3500") including an eval bar and move list, an oscilloscope toy with sound and X-Y mode, and a live local-time clock. Dark mode toggle (remembers your choice), site search (press `/` or `Ctrl/⌘+K`), an interactive particle name in the hero (hover, click to scatter, toggle gravity), and support for reduced-motion preferences.

## SEO

- Every page has a title, description, canonical URL, Open Graph/Twitter tags and JSON-LD structured data (Person, WebSite, ProfilePage, BlogPosting).
- `sitemap.xml`, `robots.txt`, `feed.xml` (RSS), `site.webmanifest` and `llms.txt` live in the root.
- Social preview images are in `assets/og/` (1200×630).
- **When you add a page or post:** add it to `sitemap.xml` (and to `feed.xml` for posts), give it its own `<title>`, description, canonical and `og:image`.
- **When you get a custom domain:** replace `https://reposketched.github.io` everywhere (`grep -rl reposketched.github.io .`) and add a `CNAME` file.
