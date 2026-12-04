# Rainier Spotlight

A Rainier Electric edition of Project Spotlight: a mobile-first, installable web app (PWA) that turns job
photos into branded marketing posts for [Rainier Electric](https://www.rainierelectricpa.com).

**Snap it, AI builds the post.** Take or pick one or more photos. AI looks at them, decides what they show
(an electrical hazard or code violation, a before & after, a finished job, work in progress, or a
photo/screenshot of a customer review) and writes everything on the graphic: headline, title, photo
tags, risks, fixes, call-out, caption and hashtags. The AI runs on the owner's **ChatGPT plan** via
Sign in with ChatGPT (or an OpenAI / Claude API key) through the Google script. Photos are never
altered; the design comes from the Rainier house templates.

### Rainier house templates

- **Hazard Spotlight**: up to three tagged photos (red ✕ label + caption), a red *The Risks* box, a
  green *The Solution* box and a yellow call-out.
- **Hazard: Watch Out**: "If you see this" layout with *Real photo* tags, *Potential risks* and a red call-out.
- **Project Spotlight**: big main photo with a framed inset, title, subtitle, description and sign-off.
- **Rainier Before & After** and **Customer Review**.

All share the blue-and-yellow frame: RAINIER/ELECTRIC wordmark with the R-bolt logo, the two-line italic
title, the *Quality Work Brighter Tomorrows* corner tag, the four footer promises and the
*Powering What Matters* script slogan (all editable on the Brand screen), at every output size.

## Features

- **Mobile-first UI** — bottom tab bar, sticky live preview, big tap targets, safe-area aware, works
  offline once installed, light and dark mode. Scales up to a two-column layout on desktop.
- **Brand** — set up your business once: name, trade, phone, website, license #, years in business,
  star rating, service area, logo, color theme, headline font, trust badges and hashtags. Rarely need a
  second brand (another business)? Add one from the Brand menu and a brand picker appears.
- **Color themes** — 15 named themes (Navy & Gold, Forest & Lime, Clean White & Red…) plus custom
  colors, independent of trade. The trade (13 presets) suggests job types, badges and hashtags.
- **Logo and QR code sizes** — Small to Extra large, set on the brand and overridable per post;
  layouts make room for bigger logos and QR codes.
- **7 templates** — Before & After, Diagonal, Spotlight, Showcase, Review, Offer and a Carousel
  (cover, before, after, up to 8 extra captioned job photos, and a details slide).
- **4 output sizes** — Square (1:1), Portrait (4:5), Story (9:16) and Landscape (1.91:1 for Facebook /
  Google Business). Every template adapts to every size.
- **Text that fits** — headlines and descriptions shrink to fit and truncate cleanly instead of overflowing.
- **Photo positioning** — drag a photo on the preview to reposition it, pinch (or scroll) to zoom.
- **Logo, trust badges, contact line and optional QR code** on the graphics.
- **Videos for Reels, Stories and TikTok** — three animated styles (wipe reveal, slider, quick cuts) in
  9:16, 4:5 or 1:1, ending on the branded graphic. Made on the phone as MP4 (H.264 via WebCodecs; real-time
  recording fallback), silent so music can be added in Instagram or TikTok.
- **Share sheet export** (multiple images for carousels), a generated caption with hashtags that is
  copied automatically, and JPG download.
- **Local storage in IndexedDB** — photos are downscaled on upload (max 2160px) so storage stays small.
  Data from earlier versions of the app is imported automatically.
- **Google Sync** — projects and clients in a Google Sheet, photos and logos in Google Drive, so the
  app works across all your devices. Runs on a free Apps Script in your own Google account; see
  [google/README.md](google/README.md) for the 5-minute setup. Finished graphics can be saved to Drive too.
- **AI builds the post** — from the photos (plus optional notes) AI picks the post type and layout,
  assigns photos to slots and writes every field. It uses the owner's ChatGPT plan (Sign in with
  ChatGPT, one-time setup in Settings → AI) or an OpenAI / Claude API key, all through the Google script
  so nothing secret is stored on the phone. One tap to undo; everything stays editable.
- **Location from photos or GPS** — GPS data in an uploaded photo, or the phone's current position,
  fills in "Town, ST" automatically (never a street address; coordinates are rounded to ~1 km).
- **Backup / restore** of everything to a single JSON file (Settings).

## Run locally

Serve the folder over HTTP (service workers and ES modules don't work from `file://`):

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`. There is no build step.

## Code layout

| Path | Purpose |
| --- | --- |
| `index.html`, `css/app.css` | App shell and styles |
| `js/app.js` | Hash router and start-up |
| `js/views/*.js` | Projects, project editor, brand editor, settings |
| `js/render.js` | Canvas rendering engine and templates |
| `js/presets.js` | Trades, badges, fonts, sizes and record defaults |
| `js/db.js`, `js/store.js` | IndexedDB storage and in-memory cache |
| `js/images.js` | Photo downscaling and decoded image cache |
| `js/migrate.js` | One-time import from the previous version |
| `js/sync.js` | Two-way Google Sheets/Drive sync (last write wins, deletions as tombstones) |
| `js/video.js` | Video maker: animation styles and MP4 encoding |
| `js/location.js` | Photo EXIF / GPS location and place-name lookup |
| `google/Code.gs` | Apps Script backend to paste into a Google Sheet (sync, AI + Sign in with ChatGPT, geocoding) |
| `js/ai.js` | Photo analysis request, mapping the AI result onto a post, and the browser half of Sign in with ChatGPT |
| `js/newpost.js` | "New post" flow: take or choose photos, then open the editor with AI running |
| `sw.js` | Offline cache (network-first for app code, cache-first for fonts/icons) |
| `fonts/`, `vendor/`, `js/icons-data.js` | Self-hosted fonts, QR code library (MIT), exifr EXIF reader (MIT), mp4-muxer (MIT), Lucide icons (ISC) |

## Data model

Projects and clients are plain records; photos and logos are stored as separate blobs referenced by
ID. Sync mirrors records to rows in the Google Sheet and blobs to files in Google Drive.

## GitHub Pages

The included workflow publishes the app through GitHub Pages. In repository settings, set
**Pages → Build and deployment → Source** to **GitHub Actions** if it is not already enabled.

## Ideas for later

More templates (seasonal, "we're hiring", team spotlight), scheduling posts, a finished-jobs map, and
AI-suggested template and photo crop.
