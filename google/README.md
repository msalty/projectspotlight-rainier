# Google Sync setup (about 5 minutes)

Google Sync keeps your projects and clients in a **Google Sheet** and your photos and logos in
**Google Drive**, so the app shows the same work on every phone and computer. It runs on a small
Google Apps Script that lives in your own Google account. No one else hosts or sees your data.

You only do this once. Every device then connects with the same **web app URL** and **secret key**.

## 1. Create the Sheet and add the script

1. Open [sheets.new](https://sheets.new) (signed in to the Google account you want to use) and name the
   spreadsheet **Project Spotlight**.
2. In the menu choose **Extensions → Apps Script**.
3. Delete everything in the `Code.gs` editor and paste in the entire contents of
   [`google/Code.gs`](./Code.gs) ([raw file](https://raw.githubusercontent.com/msalty/projectspotlight/main/google/Code.gs)).
4. Click the **Save** (disk) icon. Rename the project to "Project Spotlight Sync" if you like.

## 2. Run setup once

1. In the toolbar, pick **`setup`** from the function drop-down and click **Run**.
2. Google asks for permission:
   - **Review permissions** → choose your account.
   - You'll see "Google hasn't verified this app". That's expected, because it's your own script. Click
     **Advanced → Go to Project Spotlight Sync (unsafe)** → **Allow**.
   - The script needs access to Sheets (to store projects) and Drive (to store photos).
3. When it finishes, the **Execution log** shows **Your secret key**. Copy it and keep it somewhere
   safe, such as a password manager. If you lose it, you can find it again under **Project Settings (gear
   icon) → Script Properties → `TOKEN`**.

Setup adds the tabs **Projects**, **Clients** and **Files** to your Sheet, and creates a Drive
folder **Project Spotlight** with **Photos** and **Graphics** subfolders.

## 3. Deploy it as a web app

1. Click **Deploy → New deployment**.
2. Click the gear next to "Select type" and choose **Web app**.
3. Set:
   - **Execute as:** Me
   - **Who has access:** Anyone
4. Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.

"Anyone" lets the app reach the script without a Google sign-in on every device. Every request must
still include your secret key, and anything without it is rejected.

## 4. Connect the app

On each phone or computer:

1. Open Project Spotlight → **Settings → Google Sync**.
2. Paste the **Web app URL** and **Secret key**, then tap **Connect**.

The first sync uploads everything on that device. Other devices download it when they connect.
After that, changes sync automatically: a few seconds after you edit, when the app opens, and when
the device comes back online. The cloud button on the Projects screen syncs on demand.

## 5. Turn on AI (ChatGPT plan, or an API key)

AI looks at the photos you snap and builds the whole post: what kind of post it is (hazard / code
violation, before & after, found & fixed, finished job, work in progress, customer review, and service
promo or safety tips when you pick them), the layout, headline, title, photo tags, risks, fixes,
benefits or tips, call-out, caption and hashtags. The same connection powers the quick rewrites (*Shorter*, *Punchier*,
*Another angle*) and **Several posts from one job**. **It never edits your photos.**
The AI runs through your Google script, so tokens and keys stay in your Google account and never
reach the phone. Pick **one** of these.

### Option A: your ChatGPT plan (Sign in with ChatGPT)

Requests use the usage included in the owner's ChatGPT Plus / Pro plan. Nothing is billed by this app.

1. Make sure you ran **`setup`** after pasting this version of `Code.gs`, and allowed the
   permissions it asks for ("Connect to an external service" and "Run when you're not present",
   which is a weekly job that keeps the sign-in fresh).
2. In the app open **Settings → AI → Continue with ChatGPT**. This is easiest on a computer.
3. Sign in to ChatGPT and approve. Make sure **"Use ChatGPT plan"** is allowed.
4. The browser then lands on a page that **won't load**, with an address starting with
   `http://127.0.0.1:1455/auth/callback?code=…`. That is expected. Copy the whole address from the
   address bar, paste it into the app, and tap **Finish sign-in**.

Done. Every device connected to the same script now has AI. Settings → AI shows the account, lets you
pick the model, links to **Manage usage** in ChatGPT, and has **Sign out**, which revokes the sign-in.

Notes:
- ChatGPT plan usage covers text and image *understanding*. It does not generate images, so the graphics
  are drawn by the app's templates around your real photos.
- This uses OpenAI's self-serve [ChatGPT plan sharing for open-source and self-hosted apps](https://developers.openai.com/siwc/token-sharing-open-source),
  where the owner runs their own copy and signs in with their own account. To offer it to other people
  as a hosted product, [request an OAuth client](https://developers.openai.com/siwc/request-client-id) from OpenAI.

### Option B: an API key

In the Apps Script editor open **Project Settings** (gear icon) → **Script Properties** →
**Add script property**, then add one of:

| Property | Value | Billing |
| --- | --- | --- |
| `OPENAI_API_KEY` | an OpenAI API key (`sk-…`) from platform.openai.com | pay-as-you-go to OpenAI |
| `ANTHROPIC_API_KEY` | a Claude API key (`sk-ant-…`) from console.anthropic.com | pay-as-you-go to Anthropic |

Then pick **`testAi`** in the function drop-down and click **Run**. The execution log should show a
sample result.

### Which one is used, and models

The script uses the ChatGPT plan when signed in, then `OPENAI_API_KEY`, then `ANTHROPIC_API_KEY`.
To force one, add `AI_PROVIDER` = `chatgpt`, `openai` or `claude`. Optional model overrides:
`AI_MODEL_CHATGPT` (also settable in the app), `AI_MODEL_OPENAI` (default `gpt-5-mini`) and
`CLAUDE_MODEL` (default `claude-opus-5`).

### Marketing prompt

**Settings → Marketing prompt** in the app controls how the AI writes titles, descriptions and
captions: the voice, what to emphasize and the call to action. It starts with a sales-focused
default and is saved in the script (as `AI_MARKETING_PROMPT`), so it is the same on every device.
**Reset to default** goes back to the built-in prompt. The post layouts, length limits and the rule
against inventing facts, offers or prices are fixed and always win over the marketing prompt. The
AI only mentions offers named in the prompt's *What we offer* section or in your notes for a post.

**Location lookups** ("Here" button, or GPS data in a photo) use Google's geocoder through the same
script. Without Google Sync the app falls back to OpenStreetMap. Only the town and state are used.

## How it behaves

- **Last edit wins.** If the same project is edited on two devices, the most recent edit is kept.
- **Deletes sync too.** Deleted projects stay in the Sheet with `deleted` = TRUE so other devices
  remove them. Their photos stay in Drive, so you can clean those up by hand if you want.
- **Offline works.** Edits made offline sync the next time the device is online.
- **The Sheet is readable.** Title, client, category, location, description and photo links are
  filled in for browsing. The `json` column is what the app actually uses. Don't edit it, and expect
  the other columns to be overwritten on the next sync.
- **Save to Google Drive** in the Share tab puts finished graphics in the **Graphics** folder.

## Updating the script later

When a new version of `Code.gs` is released (for example, the one that added Sign in with ChatGPT):

1. Replace the code in the editor with the new `Code.gs` and save.
2. Run **`setup`** once more (safe to repeat: it keeps your key and data), and allow any new permissions.
3. **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy.**

This keeps the same URL, so the devices don't need changes. Until you deploy a new version, the old
code keeps running.

## Security

- Keep the URL and secret key private. Together they give access to your Rainier Spotlight data and AI.
- To change the key, run **`resetSecretKey`** in the Apps Script editor, then reconnect each device
  with the new key.
- To stop syncing entirely, delete the deployment (**Deploy → Manage deployments → Archive**).

## Troubleshooting

| Message in the app | Fix |
| --- | --- |
| *Wrong secret key* | Re-copy the key from the execution log or Script Properties → `TOKEN`. |
| *Unexpected reply from Google* | The deployment's access must be **Anyone**, and the URL must end in `/exec`, not `/dev`. |
| *Could not reach Google* | Check the URL and your connection. |
| Changes don't appear on another device | Tap the cloud button on the Projects screen, or **Sync now** in Settings. |
| *AI is off. Sign in with ChatGPT…* | Follow step 5, then deploy a new version if you just updated the code. |
| *That address is from a different sign-in attempt* | Tap **Continue with ChatGPT** again and paste the address from that newest sign-in. |
| *Signed in, but ChatGPT plan use wasn't allowed* | Continue with ChatGPT again and allow **Use ChatGPT plan**. |
| *Your ChatGPT sign-in has expired or was disconnected* | Sign in again from Settings → AI. This happens if the app was disconnected in ChatGPT settings, or the weekly refresh job wasn't allowed (run `setup` again). |
| *You have reached your ChatGPT usage limit for this app* | Wait for the limit to reset, or check **Manage usage**. |
| *Your Claude API key was rejected* | Re-copy the key from console.anthropic.com. Check your account has credit. |
| *Claude is busy right now* | Wait a minute and try again. |
