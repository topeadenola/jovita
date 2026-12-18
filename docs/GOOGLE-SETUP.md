# Let every studio connect Google Calendar

Why it doesn't work today: Jovita's Google sign-in app is in **Testing** mode. In Testing, only the email addresses on
its test-user list can connect, and every connection stops working after **7 days** (that's the "Google sign-in expired"
error). Fixing it is done in Google Cloud Console. Nothing here goes in code or chat.

Your Google Cloud project is the one with OAuth client `969526510451-otii746…apps.googleusercontent.com`.

## 1. Branding (Google Auth Platform › Branding)
- App name: **Jovita** · User support email: hello@getjovita.com · Logo: the Jovita mark (120×120 PNG)
- App home page: `https://getjovita.com`
- Privacy policy: `https://getjovita.com/privacy`
- Terms of service: `https://getjovita.com/terms` (add a terms page first if there isn't one)
- Authorized domains: `getjovita.com`

## 2. Prove you own getjovita.com
Google Search Console › add property `getjovita.com` (Domain) › add the TXT record it gives you in Cloudflare DNS › Verify.
Use the same Google account that owns the Cloud project.

## 3. The address Google sends people back to (Clients › your Web client)
Under **Authorized redirect URIs**, keep the existing one and **add**:
`https://app.getjovita.com/oauth/google`

Then in Supabase › project jovita › Edge Functions › Secrets, add:
`GOOGLE_REDIRECT_URI` = `https://app.getjovita.com/oauth/google`

(Jovita's app passes that address straight on to the google-calendar function. Google's review needs the address to be
on your own verified domain, not supabase.co.)

## 4. Data access (Google Auth Platform › Data access)
Scopes Jovita uses, and nothing else:
- `https://www.googleapis.com/auth/calendar.events` (sensitive): "Jovita adds the studio's bookings to their Google
  Calendar and reads their busy times so they're never double-booked."
- `openid`, `userinfo.email` (to show which Google account is connected)

## 5. Publish (Google Auth Platform › Audience)
- Publishing status: **Testing → Publish app → In production**.
- From now on connections no longer expire after 7 days. Anyone can connect, but until Google approves the app they see
  "Google hasn't verified this app" (they tap Advanced › Go to Jovita), and it's capped at 100 users.

## 6. Ask Google to verify (Google Auth Platform › Verification Center)
Submit for verification of the `calendar.events` scope. Google asks for:
- a short **demo video** (YouTube, unlisted): sign in to Jovita › Settings › Connections › Connect Google Calendar ›
  the Google screen with the app name and the calendar permission › a booking made in Jovita appearing in Google
  Calendar › a Google event showing as busy in Jovita › Disconnect.
- why you need the scope (use the sentence in step 4).
Google usually replies within a few days to a few weeks. When approved, the warning disappears and the 100-user cap goes.

## After publishing
Anyone whose connection had expired (like horploadworks@gmail.com today) taps **Reconnect Google Calendar** in Settings ›
Connections once. Jovita then syncs every 15 minutes on its own and emails the owner if Google ever ends access again.

## Gmail (not needed now)
Email replies already go out from Jovita in the studio's name and client answers come back into the Inbox, so Gmail
isn't connected. Connecting Gmail itself would need Google's *restricted* scope review: a paid yearly security
assessment (CASA) and weeks of review.
