# Event Drop

Guests at an event scan a QR code, agree, take a selfie (about 20 minutes to their photos) or get a guest code instead (about 45 minutes), and get a link to their own photos by email or WhatsApp, their choice.
Editors drop finished photos on the event's drop page. AWS Rekognition matches faces (group shots go to everyone in them); guest code cards held up in a photo are read too, group shots included; blurry and eyes-closed shots are flagged; anything left over goes to **Needs a match** for a hand match. All messages to guests are fixed wording, nothing AI-written.

This copy of Jovita (`~/Documents/jovita-event-drop`) is where it was built. The original `~/Documents/jovita` is untouched.

## Where things are

| What | Where |
|---|---|
| Event list, event page, drop page (editors) | `src/pages/Events.jsx` → `/events`, `/events/<id>`, `/events/<id>/drop` |
| Guest sign-up and "my photos" page | `src/pages/EventGuest.jsx` → `/e/<event token>`, `/m/<guest token>` |
| Helpers (QR codes, posters, states) | `src/lib/eventDrop.js` |
| Styles | `src/eventdrop.css` |
| Database update | `supabase/RUN-UPDATE-40.sql` (same as `supabase/migrations/20261216010000_event_drop.sql`) |
| Server function (sign-up, selfie, matching, email, gallery copy, clean-up) | `supabase/functions/event-drop/index.ts` |
| Nav item | "Event Drop" in the sidebar, between Money and Galleries |

Reused from Jovita: photo storage (R2 through the `media` function, files under `<studio>/events/<event>/`), galleries (Turn into gallery copies the files into a normal gallery), email (Brevo, with Resend as backup), and the studio's own address for the QR links (`<studio>.getjovita.com/e/...`).

## What Tope needs to do (in this order)

### 1. AWS account (Rekognition)
1. Open an AWS account and sign in to the console.
2. **IAM › Users › Create user**, name it `jovita-event-drop`, no console access.
3. Give it this policy only (IAM › Policies › Create policy › JSON), then attach it to the user:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Action": ["rekognition:CreateCollection", "rekognition:DeleteCollection", "rekognition:IndexFaces",
                  "rekognition:SearchFaces", "rekognition:DeleteFaces", "rekognition:DetectText",
                  "rekognition:DetectFaces"],
       "Resource": "*"
     }]
   }
   ```
4. The user › **Security credentials › Create access key** (choose "Application running outside AWS"). Copy the Access key ID and Secret.
5. Optional but sensible: **Billing › Budgets**, set a small monthly budget alert (e.g. $10). A 200-photo event is a few hundred to about a thousand Rekognition calls, roughly $1–2 at list price.

### 2. Supabase secrets (Edge Functions › Secrets)
| Secret | Value |
|---|---|
| `AWS_ACCESS_KEY_ID` | from step 1 |
| `AWS_SECRET_ACCESS_KEY` | from step 1 |
| `AWS_REGION` | `eu-west-1` (Ireland). Leave it out to use that default. |
| `BLUR_BELOW` | Optional. Face sharpness (0–100) under which a photo is flagged "Blurry?". Default `20`. |

The three AWS values are already in this folder's `.env` (that file is only on your Mac; the server can't read it, so they must be copied into Supabase secrets). If your IAM user was made before 17 Dec, add `rekognition:DetectFaces` to its policy, or the blurry and eyes-closed checks are skipped (matching still works).

Already there for Jovita, nothing to do: `BREVO_API_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.

Without the AWS keys, Event Drop still works: guests get a guest code instead of a selfie, and every photo goes to **Needs a match**.

### 3. Database
Supabase › SQL Editor › New query › paste `supabase/RUN-UPDATE-40.sql` › Run. Safe to run twice.

### 4. Deploy the function
```bash
cd ~/Documents/jovita-event-drop
npx supabase functions deploy event-drop --no-verify-jwt --project-ref bdyjlmgjtrzqmohkklcg
```
`--no-verify-jwt` is needed because guests have no login; the function checks every editor action itself.

### 5. Optional: send links even when no drop page is open
The drop page sends due links every 30 seconds while it's open. To also send them when nobody has it open, enable `pg_cron` and `pg_net` (Database › Extensions) and run Part 7 at the bottom of `RUN-UPDATE-40.sql` (it's commented out).

### 6. Put it online (when you're happy)
This copy isn't connected to GitHub or Cloudflare. When it's ready, copy the changed files into the real Jovita folder (list below) and push as usual. Nothing was deployed or pushed.

## Try it locally first
```bash
cd ~/Documents/jovita-event-drop
npm run dev
```
Open http://localhost:5173 › **Event Drop** › New event. On the laptop the QR codes point at `localhost`, so phones can't open them: use the "Copy links" button and open the guest page in another browser tab instead.
For a real event, the guests' phones need this copy online (see step 6). The QR codes and the emailed/WhatsApp links always use the address the event page is open on.

Test run: sign up as a guest with your own email and a selfie, then drop a photo of yourself on the drop page. It should say Matched, and your link should arrive about 2 minutes later.

## Studio plan only
Event Drop is part of the **Studio** plan. It uses Jovita's own plan check (`my_plan`, the same one RAW uploads use) and `is_admin`.
- **Free or Pro:** no Event Drop in the sidebar. Opening an Event Drop link shows "Event Drop is part of the Studio plan" with an Upgrade button.
- **Leaving Studio:** no new events (the database refuses them too). An event already made stays open until it ends:
  the end of the day after its date, or 3 days after it was made if it has no date. Its date can't be moved and sign-ups can't be reopened while off Studio.
  Guests' photo links keep working until they expire. After the end, the event page shows the Studio page.
- **Invited editors:** on the event page, **Editors on this event › Copy editor invite link**. The editor signs in to Jovita (any plan, even Free),
  opens the link, and gets that one event's drop page (upload, match, send). They can't see the event page, other events, or the owner's studio.
  Their uploads go into the owner's storage. The owner can remove an editor. Editors lose access when the event can't be used any more.
- **You (Jovita admin):** always see Event Drop and can make events, whatever your own studio's plan.
All of this is in update 40, Part 5b and Part 8, and checked again by the event-drop function.

## Based on GitHub (17 Dec)
This folder was brought up to date with GitHub `topeadenola/jovita` (9 Dec: call sheets, updates 37 to 39) and Event Drop merged on top.
Event Drop's database update is now **update 40** (`supabase/RUN-UPDATE-40.sql`), because GitHub already has a different 37.
Run 37, 38 and 39 first if they aren't in Supabase yet. The state before the merge is kept in `_before-github-sync-2026-12-17/`.
Files Event Drop changes in the app: `src/App.jsx`, `src/components/Shell.jsx`, `src/components/Icon.jsx`, `src/components/GalleryEditor.jsx`,
`src/lib/links.js`, `src/lib/media.js` (`putSigned`), `public/_headers`, `package.json`.

## Logo on the photos (17 Dec)
Everything is on the event page: the **Your logo on the photos** card in the sidebar shows the current logo on a preview and opens the editor (a window over the event page, not a new page). Nothing is set in Settings.
- **What:** None, Logo or Text. Upload a logo for this event (PNG with a transparent background works best; PNG, JPG, WebP or SVG up to 5 MB), or use the studio logo if there is one.
- **Where:** drag the logo on the preview photo to exactly where it should sit (or tap the photo to put it there; arrow keys move it 1%, Shift+arrows 5%). Quick spots (corners, centre, repeat across) snap it back. Preview as a wide or tall photo, or try it on one of your own photos (only shown on that laptop, never uploaded).
- **How big:** size slider, in % of the photo's width (5 to 60%), and a strength slider. The spot is kept as a share of the photo, so it lands in the same place on every photo, wide or tall.
- Cancel discards changes (and any logo uploaded meanwhile); Save applies to photos dropped from then on. The drop page shows a note with a "Change it" link back to the editor (owner only).

How it works: the drop page puts the logo **into the photo file itself**, in the browser, just before the upload (owner and invited editors alike). So the photo guests see, download and share carries it, and so does the thumbnail.
- Only photos dropped after the logo is saved get it. Earlier photos stay as they were.
- If the logo can't be loaded, nothing in that batch uploads (so no photos go out without it).
- The file keeps its name and type (JPEG at 92% quality). Camera details (EXIF, including location) don't carry over. Photos over 8,000 px are scaled to 8,000 px.
- "Repeat across" covers faces too, so face matching may miss some guests. The editor says so.
- **Turn into gallery** copies the photos as they are, so the logo comes along into the gallery.
- No database update and no function change: the setting lives in `event_drops.settings.watermark` (`kind, text, logo_path, pos, x, y, size, opacity`; `pos: "custom"` uses x and y from 0 to 1). The event's logo is in the `studio-assets` bucket (`<studio>/event-logo-<event>-<time>.<ext>`, removed when replaced or when the event is deleted).
- Kept apart from the rest of Jovita: gallery watermarks, Settings and the studio record are not changed. The gallery's saved designs can be picked in the editor (read only); nothing is saved back to them.
Files: `src/lib/eventLogo.js` (new: placement, `loadMark`, `burnMark`), `src/pages/Events.jsx` (`LogoOnPhotos`, `LogoEditor`, `LogoStage`, drop page upload), `src/eventdrop.css` (styles added at the end). The state before this feature is in `_before-watermark-2026-12-17/`.

## Promote your studio (17 Dec)
An optional box at the bottom of the delivery email and the guest's photos page: **Buy prints** (a link and/or a price) and **Visit our website**. Each part shows only when it's filled in; with nothing filled in, guests see nothing extra.
- **Where it's set:** the **Promote your studio** card on the event page sidebar (under the logo card). Nothing in Settings.
- **Website** starts as the studio's Jovita site (its own domain once live, else `<link name>.getjovita.com`); the photographer can change it, or tap **Use my Jovita site** to put it back.
- **Links are https:// only.** A bare address (`mystudio.com`) gets `https://` added; `http://` or anything else is refused on the card, and the function checks again before it shows a link.
- **Use this for all my events** also saves it as the studio's promo (`studios.event_promo`, update 41). Events that have no promo of their own use it, including earlier events. **Remove from this event** hides the box on this event only.
- Saved per event in `event_drops.settings.promo` (`prints_url, prints_price, website`); `{}` means "show nothing here", even if the studio has one.
- Needs: `supabase/RUN-UPDATE-41.sql` (for the all-events copy only; per event works without it) and a redeploy of `event-drop` (the email and the guest page get the box from the function).
Files: `supabase/functions/event-drop/index.ts` (`cleanPromo`, `promoFor`, `promoEmail`; `mine` returns `promo`), `src/pages/Events.jsx` (`PromoCard`), `src/pages/EventGuest.jsx` (`Promo`), `src/eventdrop.css` (styles at the end), `supabase/RUN-UPDATE-41.sql` (new). The state before is in `_before-promo-2026-12-17/`.

## Print orders (17 Dec)
"Buy prints" is now **Order prints**: guests order prints of **their own** event photos.
- **Studio:** on the **Promote your studio** card, tick **Guests can order prints of their photos** (and add a price if you like). No shop link needed.
- **Guest:** on their photos page (or from **Order prints** in the delivery email, which opens `/m/<token>?prints=1`), they tap the photos they want, choose how many of each (1-20), add an optional note (sizes etc.) and tap **Send print order**. Nothing is paid online.
- **Studio gets:** an email (to the studio's reply address, else the owner's login email) with the photos, quantities, note and the guest's email or WhatsApp, and a **Print orders** card on the event page with **Mark done**.
- The function checks the photos are the guest's own, and allows 5 orders per guest per day. Orders go with the event, or when the guest taps **Delete my data**.
- Needs: `supabase/RUN-UPDATE-42.sql` (table `event_print_orders`) and a redeploy of `event-drop`. An older `prints_url` counts as "prints on".
Files: `supabase/functions/event-drop/index.ts` (`order_prints`, `orderEmail`, `studioEmail`), `src/pages/EventGuest.jsx` (`Promo`, `PrintOrder`), `src/pages/Events.jsx` (`PromoCard`, `PrintOrders`), `src/eventdrop.css`, `supabase/RUN-UPDATE-42.sql` (new). The state before is in `_before-print-orders-2026-12-17/`.

## Check before sending (17 Dec)
New events start with **Send emails automatically, without checking** off (Delivery settings). Nothing goes to a guest until the photographer presses **Check & send** (event page guest list, or Ready to send on the drop page).
- The window shows the guest's matched photos (with **Not <name>** to take a wrong match off; it goes back to Needs a match) and the exact email (from the function's `preview` action, the same HTML that gets sent) or the WhatsApp message. **Looks good: send email** / **open WhatsApp** sends it.
- Turning the setting on brings back automatic sending a few minutes after a guest's last photo. Events made before this keep their setting.
Files: `src/pages/Events.jsx` (`GuestPreview`), `src/lib/eventDrop.js` (`DEFAULTS.auto_send` false), `supabase/functions/event-drop/index.ts` (`messageFor`, `preview`), `src/eventdrop.css`. The state before is in `_before-preview-2026-12-17/`.

## Privacy, in short
- Selfie pictures are never stored. Rekognition keeps only the face data, in one collection per event.
- That face data is deleted as soon as the guest's link is sent, and in any case 24 hours after sign-up (the `tick` clean-up).
- Faces found in event photos are indexed only for the moment it takes to compare them with guests' selfies, then deleted straight away. People who didn't sign up are never kept.
- Guests can delete their details and link from their photos page ("Delete my data").
- Before a public launch: write the privacy notice the consent screen talks about, and check it against Nigeria's data protection law (NDPA) and UK GDPR. Face data is sensitive personal data in both.

## WhatsApp
Guests choose **Email** or **WhatsApp** when they sign up (country picker, Nigeria first). Email links go out on their own.
WhatsApp links are sent from the studio's own WhatsApp: on the drop page (Ready to send) or the event page, press **Send on WhatsApp**.
WhatsApp opens with the message already written; press send there. Jovita counts it as sent the moment WhatsApp opens (and deletes that guest's selfie data then),
so do press send. Sending automatically on WhatsApp would need a WhatsApp Business sender (Meta Business account plus a provider such as Twilio).

## Photo checks
Each dropped photo is checked for **Blurry?** (the sharpest main face is soft) and **Eyes closed?** (someone in front has their eyes closed).
Flags show on the tile in **All uploads** (filter: "Blurry or eyes closed") and in the batch list. They're a heads-up only: flagged photos still go to guests.
Open the photo and press **Looks fine, clear the flag**, or **Remove photo**. Tiny faces in the background are ignored.

## Known limits (first version)
- **Photos dropped after a guest's link has gone out** won't match by face, because the selfie data is deleted when the link is sent. They land in Needs a match; assign them, and the guest gets a "more photos" email. Raise "Minutes after a guest's last photo" in Delivery settings if editors deliver in waves.
- **Editors are the studio login.** Several laptops can use the same login at once; each names itself ("Laptop A") on the drop page so **My uploads** and **Whole team** work. Separate editor accounts aren't built yet.
- **Event photo storage doesn't count towards the plan's storage limit** yet (galleries made from an event do).
- Sign-up has no bot check yet (the app already has Turnstile, which could be added before a public launch).
- Selfie tries are capped at 6 per guest, and 3,000 guests per event, to keep AWS costs predictable.

## Files changed or added in this copy
Added: `src/pages/Events.jsx`, `src/pages/EventGuest.jsx`, `src/lib/eventDrop.js`, `src/eventdrop.css`, `supabase/RUN-UPDATE-40.sql`,
`supabase/migrations/20261216010000_event_drop.sql`, `supabase/functions/event-drop/index.ts`, `docs/EVENT-DROP.md`.
Changed (17 Dec): WhatsApp sign-up and sending, photo checks, code cards read in group shots, region eu-west-1, 2-line consent, route times on the guest screens.
Changed: `src/App.jsx` (routes), `src/components/Shell.jsx` (nav item), `src/components/Icon.jsx` (camera icon),
`src/components/GalleryEditor.jsx` (`makeThumb` exported), `public/_headers` (camera allowed on `/e/*`), `package.json` and `package-lock.json` (`qrcode`).

## Consent record (18 Dec)
Each guest who agrees to the selfie is saved with the time (`event_guests.consent_at`), the event (`drop_id`) and the
version of the wording they saw (`consent_version`, update 48). The version is set in `src/pages/EventGuest.jsx`
(`CONSENT_VERSION`); change it whenever the wording changes and add the new wording here.

- **selfie-2026-12-18**: "Find your photos with a selfie. We'll compare your selfie with this event's photos to find the
  ones you're in. This uses face recognition. Your selfie is deleted once we send your link, and always within 24 hours.
  We won't use it for anything else." Buttons: "Yes, use my selfie" / "No thanks, use a guest code". "Under 18? Ask a
  parent or guardian to do this with you." Link: getjovita.com/privacy/#event-drop.
- Guests before 18 Dec saw: "Before your selfie. Your selfie is used only to find you in today's photos. It's deleted
  once your photos link is sent (24 hours at the latest)." Button: "I agree, and I'm 18 or over" (no version saved).

The clean-up job (`jovita-event-drop-tick`, every minute, update 48) sends links that are due and deletes selfie face
data once a link is sent, and always within 24 hours, even when nobody has a drop page open.
