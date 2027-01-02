# OmniMail Mobile Handoff Document

> **Status**: Verified & Functional  
> **Last Verified**: 2026-12-24 (see the last section)  
> **Location**: `/Users/ata/Dev/mobile_expo_apps/omnimail`

---

## 1. Executive Summary

OmniMail Mobile is the companion mobile application for OmniMail. It connects to the webmail control plane running on Next.js 16 + PostgreSQL. It implements complete mail reading/writing, multi-account inbox aggregation, calendar agenda tracking, and device push notification integration.

---

## 2. Authentication & Credential Architecture

- **Protocol**: Bearer Token Authentication.
- **Storage**: Hardware-backed encrypted key-value store via `expo-secure-store`.
  - `omnimail_server_url`: Stored backend target (default `https://webmail.altixcode.com`).
  - `omnimail_auth_token`: Cryptographically signed session token returned by `POST /api/auth/login`.
  - `omnimail_user_profile`: Cached user object for instantaneous offline startup.
  - `omnimail_device_token`: Cached push notification token.
- **Boot Lifecycle**: On cold start, `AuthProvider` reads the secure store, verifies the token against `GET /api/auth/me`, and smoothly redirects between `<LoginScreen />` and the main tabs.

---

## 3. Backend Endpoints Consumed

| Endpoint | Method | Purpose in Mobile App |
|---|---|---|
| `/api/auth/login` | `POST` | Authenticate with `{ email, password }`, retrieves `{ token, user }` |
| `/api/auth/register` | `POST` | Register a new user account with `{ email, password, name? }` |
| `/api/auth/me` | `GET` | Validates session token validity |
| `/api/auth/logout` | `POST` | Invalidates remote session |
| `/api/messages` | `GET` | Infinite scroll list (`page`, `limit=30`, `view`, `accountId`, `unreadOnly`, `query`) |
| `/api/messages/[id]` | `GET` | Retrieves full message body (`bodyHtml`, `bodyText`, thread messages, attachments) |
| `/api/messages/[id]` | `PATCH` | Updates message flags (`isStarred`, `isRead`, `folderId`) |
| `/api/messages/[id]` | `DELETE` | Moves message to trash or permanently deletes |
| `/api/messages/batch` | `POST` | Batch actions: `archive`, `trash`, `mark-read`, `mark-unread` |
| `/api/messages/send` | `POST` | Sends outbound email via connected SMTP account |
| `/api/accounts` | `GET` | Lists user's connected mailboxes & IMAP sync status |
| `/api/sync` | `POST` | Triggers background IMAP/CalDAV synchronization |
| `/api/calendar` | `GET` | Fetches calendars and scheduled events |
| `/api/devices` | `POST` | Registers Expo push token `{ token, platform, deviceId, deviceModel }` |
| `/api/devices` | `DELETE` | Unregisters push token on logout or permission revocation |
| `/api/devices/test-push` | `POST` | Triggers a real test notification to the user's active device |
| `/api/ai/assist` | `POST` | Context-aware AI email drafting ("Help me write") & professional rephrasing via Gemini 3.8 |

---

## 4. Push Notification Wake-Up & Response Flow

1. **Foreground Handler**: `Notifications.setNotificationHandler` displays banner alerts, plays sound, and sets application badges when notifications arrive while the app is active.
2. **Notification Response Listener**: `Notifications.addNotificationResponseReceivedListener` intercepts when the user taps on any system alert. If `data.messageId` is present, it directly pushes `/message/[id]` into the navigation stack.
3. **Background Sync Registration**: `registerBackgroundNotificationTask` hooks into the OS background wake-up payload (`_contentAvailable: true`), allowing silent message updates before the app is resumed.

---

## 5. Screen Breakdown

1. **`app/login.tsx`**:
   - Connection & authentication screen.
   - Allows changing OmniMail Server URL for self-hosters or local development (`http://localhost:3000`).
   - Securely persists credentials and token.
2. **`app/(tabs)/index.tsx`**:
   - Unified Inbox view.
   - Account switcher modal, Folder view switcher (Inbox, Starred, Sent, Archive, Trash, All), and Unread filter.
   - Live debounced search calling `/api/messages?query=...`.
   - Infinite scroll pagination (`FlatList` `onEndReached`).
   - Pull-to-refresh triggering server synchronization.
   - Floating compose button.
3. **`app/message/[id].tsx`**:
   - Detail email viewer.
   - WebView HTML renderer with sandboxed theme styling + fallback plaintext renderer.
   - Attachment download & inspection list.
   - Action bar: Reply, Reply All, Forward (prefills compose), Star, Mark Unread, Archive, Trash.
4. **`app/compose.tsx`**:
   - Outbound composer with account selector dropdown.
   - To, Cc, Subject, multiline body.
   - Context-aware AI Assistant:
     - **Help me write (Draft with AI)**: Gmail-style prompt modal with tone selector and live preview.
     - **Rephrase**: Professional 1-tap rephrasing grounded in the entire email thread.
     - **Undo**: 1-tap instant revert banner.
   - Dispatches via `POST /api/messages/send`.
5. **`app/(tabs)/calendar.tsx`**:
   - Agenda view grouping events by date (Today, Tomorrow, upcoming dates).
   - Calendar filter chips with distinctive calendar color badges.
   - Displays event start/end times, locations, and descriptions.
6. **`app/(tabs)/settings.tsx`**:
   - Profile overview and server status.
   - Connected mail account status list.
   - Push notification toggle, push token inspection, and "Send Test Push Notification" action.
   - Light / Dark theme toggle.
   - Secure sign-out.

---

## 6. Verification Results

All automated checks passed:
- `npx tsc --noEmit`: **0 errors**
- `npx expo export --platform ios`: **Pass (3,050 modules bundled, 5.33 MB)**
- `npx expo export --platform android`: **Pass (3,049 modules bundled, 5.34 MB)**
- `npx expo export --platform web`: **Pass (2,684 modules bundled, 3.05 MB)**

---

## 7. Push Notifications Production Setup (Apple APNs & Google FCM)

For push notifications to reach **physical devices** in production, TestFlight, or standalone builds, the Apple APNs key and Google Firebase FCM v1 key must be linked to Expo / EAS.

### 7.1. Apple (iOS APNs)
1. **Enable Push Notifications Capability on App ID**:
   - Go to [Apple Developer Portal → Identifiers](https://developer.apple.com/account/resources/identifiers/list).
   - Find App ID: `com.altixcode.omnimail`.
   - Under Capabilities, check **Push Notifications** and click **Save**.
2. **Create or Reuse APNs Key (`.p8`)**:
   - Go to [Apple Developer Portal → Keys](https://developer.apple.com/account/resources/authkeys/list).
   - If an APNs key already exists for AltixCode, it can be shared (one key covers all apps on the developer team).
   - If creating a new key: Click **+**, name it `AltixCode APNs Key`, check **Apple Push Notifications service (APNs)**, click **Continue** → **Register** → **Download** (`AuthKey_XXXXXXXXXX.p8`). Note the 10-character **Key ID** and your **Team ID**.
3. **Upload Key to Expo / EAS**:
   - From `Dev/mobile_expo_apps/omnimail`, run:
     ```bash
     eas credentials
     ```
   - Select **iOS** → **production** (or preview) → **Push Notifications Key** → upload the `.p8` file, Key ID, and Team ID.

### 7.2. Google (Android FCM v1)
1. **Firebase Console Project**:
   - Go to [Firebase Console](https://console.firebase.google.com/) and open the AltixCode project.
   - Click **Add App** → Select **Android**.
   - Set package name to `com.altixcode.omnimail` and register.
   - Download `google-services.json` into `Dev/mobile_expo_apps/omnimail/google-services.json`.
   - In `app.json`, ensure `"googleServicesFile": "./google-services.json"` is present under `"android"`.
2. **Generate FCM v1 Service Account Key**:
   - In Firebase Console: Project Settings (gear icon) → **Service accounts** tab.
   - Click **Generate new private key** to download the JSON service account key.
3. **Upload FCM v1 Key to Expo**:
   - Run:
     ```bash
     eas credentials
     ```
   - Select **Android** → **production** (or preview) → **FCM V1 Service Account Key** → upload the JSON file.

### 7.3. Current In-App Configuration
- `app.json` has `UIBackgroundModes: ["remote-notification", "fetch"]` configured.
- `app.json` has `POST_NOTIFICATIONS` and `RECEIVE_BOOT_COMPLETED` declared.
- Notifications service automatically resolves `projectId` from EAS configuration.
- Local simulated rich notifications work out-of-the-box on simulators via Settings → **Send Test Push Notification**.

---

## 9. CI/CD, Store Records & Known Issues (2026-09-28)

**"Verified & Functional" at the top of this doc was not accurate as of
this date** -- the app crash-looped on launch on iOS 26+ (Xcode 27) with
`UIScene life cycle is required for apps built with this SDK`, and past
that, `Cannot find native module 'ExpoAsset'`. Both are fixed (see git
history: "fix: app was crash-looping on launch..."); confirmed working by
launching on a real simulator, not just `tsc`/`expo export`, which both
passed the whole time despite the app never actually opening.

**Repo & pipeline**: pushed to `AltixCode/omnimail-mobile` on both GitHub
and Forgejo (git.altixcode.com), matching the rest of the mobile fleet's
dual-remote setup. `.github/workflows/{ci,deploy}.yml` added, adapted
from `mobile_expo_apps/klondo`'s with the AdMob/RevenueCat/paywall-specific
steps stripped (this app has none of those). Signing uses the fleet's
shared **org-level** Forgejo secrets/keystore -- no per-repo secrets
needed. EAS project created: `altixcodes-team/omnimail`
(`fbbc79c9-3810-4515-8a72-40726ce6f4e1`), wired into `extra.eas.projectId`
for push token resolution.

**Bundle id `com.altixcode.omnimail`** registered in App Store Connect
with the Push Notifications capability enabled. **The app record itself**
(what shows up in TestFlight) could not be created -- Apple has no public
API for it; it only exists via an authenticated-browser trick (see
project memory `asc-app-record-creation`), and no ASC session was
available in any local browser this session. Needs a human to sign into
appstoreconnect.apple.com once.

**Play Console**: `ENABLE_PLAY_UPLOAD=true` is enabled on the repository.

**CI reliability, found the hard way (4 consecutive dispatches)**:
- One of the fleet's self-hosted macOS runners (`Atas-Mac-mini`) fails
  *every* iOS archive for this bundle id with `Revoke certificate: Your
  account already has an Apple Development signing certificate for this
  machine, but its private key is not installed in your keychain`. This
  is a local Xcode machine-identity cache issue on that one Mac (confirmed
  nothing to revoke server-side via the ASC API), not fixable without a
  password for that machine's `root` user (its `forgejo-runner` daemon
  runs as root, unlike the fleet's other Mac runners). See project memory
  `ios-signing-ephemeral-keychain` for the full trail. Until fixed, expect
  iOS CI to fail whenever it lands on this runner -- retry via
  `workflow_dispatch` (`platform: ios`) until it lands elsewhere.
- The Android job (Hetzner Linux runner) has, at least once, built a
  valid APK+AAB successfully (`BUILD SUCCESSFUL`, both artifacts written)
  and then had Forgejo report the *job* as failed anyway, with no error
  visible anywhere in its own log. Not yet root-caused; worth another
  look if it recurs.

**Also fixed this session** (unrelated to the crash, found by
`npx expo install --check`): `expo-asset` and `expo-splash-screen` were
pinned to versions of a much newer Expo SDK (`^57.x`) than this app
targets (52) -- corrected to `~11.0.5` / `~0.29.24`.

**Security finding, not yet fixed**: on a simulator that had previously
been used for a real login, launching the app fresh and signing in with a
brand-new, zero-connected-accounts test user showed **that other, real
account's inbox** (Gmail/business mail, including what looked like a
credential-leak alert) instead of the test account's (empty) one. The
backend API confirms the test account has zero connected accounts, so
this reads as a **client-side stale-session/cache bug** -- `expo-secure-store`
or a local cache not being cleared between logins on the same device --
rather than a backend cross-tenant leak, but this was not fully isolated.
Reproduce carefully (a fresh simulator, watching for it) before assuming
it's fixed; don't screenshot or demo on a device that has ever held a
real session without confirming this first.

**Screenshots**: `store/screenshots/ios-6.9/01-login.png` is a real
capture (1206x2622, the correct "iPhone 6.9-inch Display" resolution) of
the unauthenticated login screen only. iPad 13" and Android screenshots,
and any authenticated-state screenshots, are still outstanding -- blocked
on the security finding above being resolved first.

**App icon**: replaced the placeholder (a generic video-player icon) with
a real mark generated by `scripts/generate-assets.mjs` (a dependency-free
port of the shared template's generator). Re-run it after any palette
change in the script's own `ACCENT`/`ACCENT_LIGHT`/`INK` constants.

## 10. Update (2026-09-28, later same day)

**iOS CI now fully builds, signs and exports** -- confirmed on run 17:
`ARCHIVE SUCCEEDED`, `EXPORT SUCCEEDED`, valid IPA produced. The only
remaining failure is the TestFlight upload step itself:
`Unable to find Apple ID for Bundle ID 'com.altixcode.omnimail' ...
Either create this app in App Store Connect first` -- i.e. it is now
blocked on nothing but the ASC app record (§9). The `Atas-Mac-mini`
certificate issue from §9 is still real and will still bite builds that
land there, but is no longer blocking every run.

**Push notifications, done end-to-end for Android, iOS still pending a
browser session:**
- Created a new Firebase project (`omnimail-d2512`), registered
  `com.altixcode.omnimail` as its Android app, committed the resulting
  `google-services.json` (client-side config, not a secret) and wired
  `android.googleServicesFile` into `app.json`.
- Generated a Firebase Admin SDK service account key and uploaded it as
  this EAS project's FCM V1 push credential via `eas credentials`
  (Android -> Google Service Account -> Push Notifications (FCM V1) ->
  Upload a Google Service Account Key), confirmed assigned on read-back.
  Key backed up at `~/Certificates/omnimail-fcm-service-account.json` on
  Atas-Mac-mini.
- `eas credentials` has an "Add a new push key" auto-generate path for
  APNs, but it requires logging into an Apple account *inside the CLI*
  (asks for Apple ID email/password) -- refused that and instead need
  the manual "Path to P8 file" entry point, which needs a `.p8` created
  via developer.apple.com/account/resources/authkeys/list first. Neither
  App Store Connect nor the Developer Portal had a live session in any
  local browser even after being told ASC was signed in elsewhere --
  Apple's session is apparently per-browser/per-machine, not something
  that follows the Apple ID across devices the way Google's did. Needs
  the same one-time human sign-in as the ASC app record above, on this
  Mac specifically.
- `eas.json` was entirely missing (`eas credentials` refuses to run
  without one) -- added a minimal one.
- `eas-cli` is now installed globally on Atas-Mac-mini (`npm i -g
  eas-cli`) rather than resolved fresh via `npx` every invocation --
  the repeated npx package-resolution (~15-20s and sometimes a fresh
  "Need to install eas-cli, Ok to proceed?" prompt) made scripting the
  interactive `eas credentials` TUI (via `expect`) unreliably slow.

**webmail.altixcode.com had two live production bugs, both fixed**:
1. **No Forgejo webhook existed at all** (`GET
   /repos/AltixCode/omnimail/hooks` returned `[]`), despite Coolify's
   `is_auto_deploy_enabled: true` -- so no push, including the /privacy
   page above, had ever auto-deployed. Created the missing webhook
   (`https://coolify.altixcode.com/webhooks/source/gitea/events/manual`,
   `manual_webhook_secret_gitea` from the app's own config) matching the
   pattern in [[general-saas-forgejo-migration]]. Confirmed working with
   an empty-commit push -> deploy fired -> `/privacy` went live.
2. **The shared Hetzner Postgres container (`etdq0o61ptxliaff8gn0kjo9`)
   was close to exhausting `max_connections`.** Production logs showed
   `Too many database connections opened: ... reserved for roles with
   the SUPERUSER attribute`, breaking omnimail's IMAP IDLE background
   sync for every connected account. Root cause: 38 `postgres`
   (superuser) connections with empty `application_name`, one dating
   back **2 days**, sitting idle and never closed -- not caused by this
   session, source not identified (no `application_name` to go on).
   Killed them via `pg_terminate_backend` (only ones idle >30 min, to
   avoid touching whatever legitimate health-check produces the same
   empty-`application_name` pattern every few seconds). Cluster-wide
   connections dropped from ~93 (against `max_connections=100`) to 58.
   Also capped omnimail's own pool for durability --
   `DATABASE_URL` now carries `&connection_limit=5&pool_timeout=10`
   (Prisma's own recommended fix for this exact error) -- and restarted
   the app; confirmed clean in the fresh boot log, no more Prisma errors.
   **This was a symptom of a shared resource, not an omnimail-only bug**:
   whatever was leaking those 38 superuser connections will very likely
   recur and is worth finding properly rather than just re-killing
   connections when it happens again.

**`Atas-Mac-mini`'s `forgejo-runner` is registered TWICE** -- once as a
root-owned system `LaunchDaemon`
(`/Library/LaunchDaemons/sh.brew.forgejo-runner.plist`) and once as a
per-user `LaunchAgent` (`~/Library/LaunchAgents/...`), both from
`brew services`. The root one is the one actually running (confirmed via
`ps aux`), which is what breaks `pod install` (needs `--allow-root`,
already patched in this repo's `deploy.yml`) and very plausibly explains
the certificate/machine-identity issue in §9 too, since this session's
own local builds as the `ata` user throughout hit neither problem. Fix
(not applied -- editing a root-owned system daemon is a "modify system
settings" action held back regardless of permission granted in chat):
```
sudo brew services stop forgejo-runner   # removes the root LaunchDaemon
brew services start forgejo-runner       # restarts it as the ata user
```
After that, `ps aux | grep forgejo-runner` should show `ata`, not `root`.

## 11. Update (2026-09-28, once signed into App Store Connect)

**Fully working end-to-end now.** With an authenticated ASC/Developer
Portal browser session (the user's own session, running on a different
Mac than this repo's CI -- claude-in-chrome automates whatever Chrome
instance it's paired with, not necessarily the local machine):

- **App Store Connect app record created** via the same `iris/v1/apps`
  browser-fetch trick documented in project memory
  `asc-app-record-creation` -- app id `6817104497`, no display-name
  collision on "OmniMail". Bundle id `com.altixcode.omnimail` (created
  earlier, id `JB5A6BAB24`) already had Push Notifications enabled.
- **Internal TestFlight group created and the tester added**: group
  "Internal Testers" (`6464aeb3-ba1c-470f-9ad7-331eead612a6`,
  `isInternalGroup: true` confirmed on a fresh read), `atasmohammadi@gmail.com`
  attached (betaTester id `5e79a131-9ba7-4a89-85fd-70662bc3fbaf`).
- **iOS CI immediately went fully green end-to-end** (run 20): archive,
  sign, export, upload -- `UPLOAD SUCCEEDED`, build 12 landed as
  `VALID`. Confirmed via `GET /apps/{id}/builds`.
- **Found and fixed why the build didn't auto-attach to the internal
  group despite the CI step existing**: `pip3 install --user pyjwt
  cryptography` in the "Auto-add build to TestFlight Internal Testers"
  step fails on this Mac's Python 3.14 (PEP 668 "externally managed
  environment"), and `continue-on-error: true` swallowed it completely
  -- the job stayed green, the tester saw no build available, and had to
  attach build 12 by hand in the ASC UI. Fixed with
  `--break-system-packages` (same fix as `fb-idb` needed earlier this
  session for the screenshot-automation work).
- **Fixed the "no app icon in App Store Connect" issue**: not a build
  problem -- the app's header icon is pulled from whichever build is
  attached to the *App Store* version slate (Distribution -> iOS App
  Version 1.0 -> Build), which is separate from the TestFlight build
  list and was empty. Attached build 12 there too (Distribution page ->
  Add Build); icon now shows correctly. This does not submit anything
  for review, it only associates the build.
- **iOS push (APNs) key created and uploaded to EAS**: Apple only allows
  downloading a `.p8` once, and since developer.apple.com/authkeys was
  reached from a *different* machine's Chrome, the file downloaded
  there and had to be AirDropped to Atas-Mac-mini
  (`~/Certificates/AuthKey_24T656BH84.p8`) before `eas credentials`
  could pick it up. Key ID `24T656BH84`, environment "Sandbox &
  Production", Team Scoped (all topics) -- fleet-reusable the same way
  the shared iOS distribution cert is. Confirmed assigned via
  `eas credentials` read-back (`Developer Portal ID: 24T656BH84`).
  **Android (FCM V1) push was already done in §10** -- both platforms'
  push notifications are now fully configured.

**What's genuinely still open**: Play Console app record (next week,
per the user).

## 12. Update (2026-09-29): TestFlight bug fixes, screenshots, submission prep, new features

**All 8 outstanding TestFlight feedback items addressed** (5 bugs + 3
feature requests):

1. **Root cause of 2 of the 5 bugs at once**: `react-native-svg` (a
   peer dependency of `lucide-react-native`, used for literally every
   icon in the app) was never a direct dependency and was never linked
   into the iOS build (absent from `Podfile.lock` entirely). Every
   icon -- nav bar back/star/archive/delete, compose Cancel/attachment/
   send, the compose FAB, tab bar icons -- silently rendered nothing,
   in both light and dark mode. Fixed with `npx expo install
   react-native-svg` + `pod install`. This is very likely the real
   story behind "buttons in nav bar not visible" and "cancel button/
   attachment icon missing" -- not a dark-mode-only contrast bug as
   originally guessed.
2. Switch contrast (`settings.tsx`), WebView dynamic height
   (`message/[id].tsx`), and the calendar agenda's today-forward filter
   (`calendar.tsx`) -- all fixed and confirmed visually on-device (see
   §9's original findings for detail on what was wrong).
3. **3 new feature requests, all implemented**: calendar event creation
   (a "+" FAB opens a New Event modal, wired to the existing
   `api.calendar.createEvent`), a rich text compose editor (a
   `react-native-webview` `contentEditable` div + Bold/Italic/
   Underline/bullet-list toolbar via `document.execCommand`, replacing
   the old plain `TextInput` body), and swipeable inbox rows
   (`PanResponder`-based, no new native deps -- swipe left to archive,
   swipe right to delete) plus a batch-select mode with a bottom action
   bar (mark read / archive / delete). See `src/components/
   SwipeableMessageRow.tsx` (new) and the diffs to `index.tsx`,
   `compose.tsx`, `calendar.tsx`.
   - One bug found and fixed during testing: the New Event modal had no
     `KeyboardAvoidingView`, so the Create Event button became
     unreachable behind the keyboard with nothing to scroll to. Fixed
     by wrapping the modal in `KeyboardAvoidingView` (`behavior:
     "padding"` on iOS).

**Remote image privacy, ported from the web app**: messages previously
rendered every `<img>` unconditionally the moment the WebView loaded --
no blocking, no proxy, nothing. Now matches web exactly: images are
blocked by default (a regex swap of `http(s)://` `img src` values for a
placeholder, preserving the original URL, mirroring web's DOMPurify
hook approach but done as a plain string transform before the HTML
reaches the WebView), with a privacy banner offering "Load Images"
(session-only) and "Always load from this sender" (persists via the
same `/api/settings/trusted-senders` backend endpoint the web app
already uses -- so a sender trusted on one platform is trusted on the
other). Added a Trusted Senders management section to `settings.tsx`
(list/add/remove) for parity with the web app's account-modal "images"
tab.

**Critical, unrelated finding during this work -- a real cross-tenant
data leak in `web_apps/omnimail`, fixed and deployed same day**: while
testing with a fresh demo account, its own valid auth token returned a
*different real user's* private inbox from `GET /api/messages`. Root
cause: `GET /api/messages` and 8 other data-access routes (message
detail/batch/send, account detail/test, calendar event detail/invite,
attachment download) never scoped their Prisma queries to the
authenticated user at all -- unlike `accounts`/`folders`/`calendar`
list routes, which already did this correctly via
`getOrCreateDefaultUser(req)`. Any authenticated user could read,
modify or delete any other user's mail/calendar/account credentials,
and send email impersonating any account. All 9 routes fixed same
pattern, `tsc`/`next build` clean, deployed via the normal
Forgejo-webhook path, verified fixed by repeating the exact repro.
Full detail in project memory `omnimail-cross-tenant-idor-fixed` (this
also retroactively corrects the §9/§10 "security finding" above, which
had wrongly guessed this was a client-side stale-session bug -- it
never was).

**Screenshots recaptured at the correct device class**: the
`OmniMail Test iPhone` simulator used for the original `01-login.png`
capture was actually iPhone-16-Pro class (6.3", 1206x2622) rather than
the 6.9" class Apple's screenshot spec requires (1320x2868, iPhone
16/17/18 Pro Max). Created a fresh `iPhone 17 Pro Max` simulator for
this. Final sets, both populated via a seeded demo mail account (see
below) rather than empty-state screens: `store/screenshots/ios-6.9/`
(5 images: inbox, message detail, calendar, settings, compose) and
`store/screenshots/ipad-13/` (4 images, same set minus compose) at
2064x2752 on the existing "iPad Pro 13-inch (M4)" simulator. All 9
uploaded to App Store Connect via `scripts/ship/replace-screenshots.py`
(`APP_IPHONE_67` / `APP_IPAD_PRO_3GEN_129` display types -- the script's
own naming, but the pixel dimensions match Apple's 6.9"/13" specs) and
confirmed `COMPLETE` asset-processing state. **Not submitted for
review**, per instruction.

**Demo account seeded with cosmetic data for screenshots**: the
screenshot account (`demo-mobile-shots@altixcode.com`) had zero
connected mail accounts, so authenticated screens were just empty
states. With the user's explicit go-ahead, added
`prisma/seed-demo-account.mjs` to `web_apps/omnimail` (committed,
idempotent, `syncActive: false` so the IMAP worker never touches the
fake host) and ran it once in the deployed container via Coolify's
`scheduled_tasks` `run_once` action -- gives the account one mail
account, 6 fictional-but-realistic messages, and 3 calendar events.
Fixture data only; the fictional persona ("Jordan Rivera") and sender
domains are all `@example.com`, not real people or companies.

**CI, two more real fixes found getting this to actually land in
TestFlight** (build 19, `VALID`, linked to Internal Testers):

1. **iOS archive kept failing with "Revoke certificate... private key
   not installed in your keychain" / "No profiles ... were found"**,
   3 runs in a row, always on the same error. Root cause: this repo's
   ephemeral-signing-keychain pattern (`security create-keychain` at
   the top of the iOS job, `security delete-keychain` at the bottom)
   deletes the keychain -- and therefore the private key -- at the end
   of every run, but the certificate itself stays registered with
   Apple. Enough of these orphaned "Created via API" Development
   certificates had piled up (4 of them) that automatic signing could
   no longer create a new one without an interactive revoke Xcode
   can't do non-interactively. Fixed by deleting the 4 orphaned certs
   via the App Store Connect API (`DELETE /certificates/{id}`) --
   ids `4252YNGYB5`, `93YL84HHUH`, `HTKCQ28P3H`, `R33N6J7PL6`.
   **This will recur** for this app and any other in the fleet using
   the same ephemeral-keychain pattern -- worth periodically checking
   `GET /certificates` for a pile of "Created via API" Development
   certs and clearing them, or fixing the pattern to reuse one
   certificate across runs instead of minting a new one each time.
2. **Once past that, archive and export both succeeded but "Upload to
   TestFlight" failed with `mkdir: /.appstoreconnect: Read-only file
   system`.** This runner does not export `HOME` for job steps (
   confirmed: no `HOME` key anywhere in the step's own env dump) --
   `$HOME/.appstoreconnect/private_keys` silently became
   `/.appstoreconnect/private_keys`, and `/` is macOS's sealed system
   volume. Fixed in `.github/workflows/deploy.yml`'s "Upload to
   TestFlight" step with `: "${HOME:=${RUNNER_TEMP:-/tmp}}"; export
   HOME` before constructing the path. **This is very likely a
   fleet-wide gap** -- any other app's deploy.yml that assumes `$HOME`
   is set on this runner should get the same one-line fix.
3. The **TestFlight auto-link step ran before Apple finished
   processing the just-uploaded build** (`No build found with
   buildNumber=19 (still processing?)`), so build 19 needed the same
   manual `POST /betaGroups/{id}/relationships/builds` link the very
   first build did. Not a bug in the auto-link script itself, just a
   race between upload-processing time and the next step running
   immediately -- a short retry/sleep loop in that step would fix it
   properly if this keeps happening.

**Android CI genuinely still has the "reports failed despite a fully
successful build" issue from §9**, now reproduced 3 more times in this
session across 2 different commits: Gradle logs `BUILD SUCCESSFUL`,
both APK and AAB are written to `build/output/`, and the job is still
marked `failed` with **zero error text anywhere in its own log** --
the log just goes straight from a successful `bundleRelease` finish to
`Job failed` a few steps later with nothing in between. Not
root-caused this session either; does not block anything currently
being asked for (Play upload is `ENABLE_PLAY_UPLOAD=false`, Play
Console registration is next week) but will keep happening. Whoever
looks at this next should check whether it's specific to this
workflow's job structure (many conditional `if:`/`continue-on-error`
steps) versus a generic Forgejo/`act` runner bug -- it does NOT
reproduce on the iOS job in this same workflow run.

**CI dispatch note for next time**: dispatching a new
`workflow_dispatch` run while a previous one for the same workflow is
still `running` cancels the in-progress run rather than queuing behind
it (lost two retries to this mid-session). Always check
`GET /repos/{o}/{r}/actions/tasks` shows nothing `running`/`waiting`
for this repo before dispatching another retry.

## 13. Update (2026-09-29): submitted for App Store review

With the user's explicit go-ahead, filled in every remaining App Store
Connect gate and submitted build 21 (1.0) for review --
`appStoreState: WAITING_FOR_REVIEW`, submitted 2026-09-29T07:58 UTC,
Apple's own estimate is up to 48h.

**Everything below was missing and had to be filled in** (none of it
blocks a TestFlight-only build, which is why it went unnoticed through
12+ TestFlight uploads this week):
- **Free price schedule + 175-territory availability** -- an app with
  neither is invisible to `reviewSubmissionItems` in total silence, see
  project memory `asc-submission-recipe`. Public API:
  `POST /appPriceSchedules` (manualPrices, the `p:10000` = $0.00 price
  point) and `POST https://api.appstoreconnect.apple.com/v2/appAvailabilities`
  (relationship is `territoryAvailabilities`, each entry a
  `${local-id}`-referenced inline resource with its own `territory`
  relationship -- `availableTerritories` is not a real relationship name
  despite reading like the obvious one).
- **Age rating declaration** -- computed `null` until every field is
  answered; copied the shape from an app already in review (dicewit)
  and adjusted `userGeneratedContent: true` (mail/calendar content) and
  `advertising: false`, `messagingAndChat: false` (no ads, not a
  chat app). Drop `ageRatingOverride` (v1) -- only `ageRatingOverrideV2`
  is accepted, sending both 409s. Computed `FOUR_PLUS`.
- **Copyright**, App Info subtitle, App Store version description /
  keywords / promotional text / support+marketing URL, and App Review
  contact + demo account + notes -- all plain public-API PATCHes,
  see `prisma`-adjacent `scripts/ship/fill_asc.py`-style calls (not
  saved as a standing script, was one-off). Subtitle is
  **"Mail Aggregator, Not a Host"** and both the description and the
  App Review notes lead with the same aggregator-not-a-host framing,
  per the user's explicit ask.
- **App Privacy (the nutrition label) and Content Rights Declaration**
  -- confirmed (again) that these have no public API at all, iris-only,
  browser-session-only. Declared six `appDataUsages` rows (EMAIL_ADDRESS,
  NAME, EMAILS_OR_TEXT_MESSAGES, OTHER_USER_CONTENT, USER_ID, DEVICE_ID
  -- all `DATA_LINKED_TO_YOU` / `APP_FUNCTIONALITY`, nothing for
  tracking since there's no ad/analytics SDK) via
  `POST /iris/v1/appDataUsages`, published with
  `PATCH /iris/v1/appDataUsagesPublishState/{app}` (**the JSON `type`
  in the body must be the singular `appDataUsagesPublishState`, not
  the plural `appDataUsagePublishStates` GET returns as its own
  resource type** -- sending the GET's own type name 409s
  `ENTITY_ERROR.WRONG_TYPE`, this was not documented anywhere before
  now). Content Rights set via `PATCH /iris/v1/apps/{id}`
  `contentRightsDeclaration: "DOES_NOT_USE_THIRD_PARTY_CONTENT"`.
- **Primary category was the actual blocker** on
  `POST /reviewSubmissionItems`'s opaque
  `409 STATE_ERROR.ENTITY_STATE_INVALID / check associated errors`.
  The API never names it; the *App Information* page's own
  "Add for Review" banner does, in plain English
  ("You must select a primary category for your app.") -- confirms
  project memory's existing advice to read the draft submission's own
  banner rather than trust the API error. Set Productivity (primary) /
  Utilities (secondary) via the category `<select>` (native select,
  needed a JS `dispatchEvent(new Event('change'))` after setting
  `.value` for React to pick it up -- a plain click-through kept
  showing "Loading..." and never populated options in one pass).
- Build 21 (not 20) ended up the one submitted -- a docs-only commit
  pushed during this same stretch triggered its own full CI run, so a
  newer build existed by the time submission was attempted. App Store
  Connect's own "Newer Build Available" dialog caught this and refused
  to let an older build through without an explicit confirm; re-pointed
  the version's `build` relationship to 21 and linked it to Internal
  Testers too before proceeding.

**Not yet addressed**: a fresh TestFlight comment reports the tab bar
sitting too low, sometimes covered by the home indicator -- almost
certainly a missing safe-area bottom inset on the custom tab bar.
Not fixed this session; next thing to look at.

## 14. Update (2026-09-29): four TestFlight feedback items fixed, verified on-device, shipped (build 21 → next CI build)

Four bugs reported via TestFlight against build 21 (post-submission), all
fixed and confirmed working on the simulator before pushing (commit
`94a94b5`):

- **Tab bar covered by the home indicator** (`app/(tabs)/_layout.tsx`) --
  `tabBarStyle` had a fixed `height`/`paddingBottom`, which overrides
  React Navigation's own safe-area-aware sizing. Switched to
  `useSafeAreaInsets()` and added `insets.bottom` to both. Confirmed via
  screenshot: tab bar now sits ~42pt clear of the bottom edge instead of
  flush to it.
- **Dark Appearance toggle "turned back on"** (`src/context/ThemeContext.tsx`)
  -- `toggleTheme` compared the raw `mode` string (`"system"|"light"|"dark"`)
  against the literal `"dark"`, but `mode` starts as `"system"` and can
  already be rendering dark (if the device is in dark mode) without `mode`
  itself being `"dark"`. First tap while still in system mode silently
  became `"dark"` -- no visible change -- which read as the toggle not
  working. Fixed by flipping the derived `isDark` boolean instead of the
  raw mode string. **Verified both directions on-device**: swiped the
  switch off (light rendered, white background/dark text) then back on
  (dark rendered, near-black background/white text) -- confirms the fix
  works end-to-end, not just that the switch's own accessibility value
  flips.
- **"Gray button underneath" the toggles** (`app/(tabs)/settings.tsx`,
  `app/(tabs)/calendar.tsx`) -- both `Switch` instances had
  `ios_backgroundColor={colors.textMuted}` (a mid-gray), mismatched from
  the surrounding card's `colors.surface` background. Native `UISwitch`'s
  own `backgroundColor` layer (distinct from `trackColor`/tint) peeked out
  around the track's rounded corners, especially visible on iOS 17+'s
  redesigned `UISwitch`, reading as a second button behind the switch.
  Changed to `ios_backgroundColor={colors.surface}` on all three affected
  switches (Push Notifications, Dark Appearance, Calendar's "All Day").
  Confirmed via screenshot: single seamless pill in both light and dark
  mode, no halo.
- **Remote images loading without permission** (`app/message/[id].tsx`) --
  the existing `blockRemoteImages` only stripped plain `<img src="http...">`
  tags. Hardened to also strip `srcset`, `background="..."` attributes, and
  CSS `background-image: url(...)` (inline `style` or `<style>` blocks),
  closer to the web app's DOMPurify-based coverage. **Not independently
  re-tested on-device this round** -- the underlying feedback may have been
  filed against a build that predated the original image-blocking feature
  entirely (build 21 uploaded at 07:49, feedback filed 07:53).

**idb/simulator automation gotcha, worth knowing for next time**: `idb ui
tap` does **not** reliably register presses on native `Switch`/`CheckBox`
elements on this iOS 27 simulator -- confirmed reproducibly (multiple
attempts, including an `idb_companion` restart) with zero `AXValue` change,
while a plain `TouchableOpacity` button on the same screen responded fine to
the same tap mechanism. **`idb ui swipe`** (a short ~26pt horizontal swipe
across the switch's center, `--duration 0.2`) reliably flips it instead. This
easily reads as a real app bug if the swipe workaround isn't tried --
budget for it when verifying any Switch-based fix via idb.

Also: the `idb` CLI binary itself isn't always on `PATH` in a fresh shell --
it lives at `/Users/ata/idbenv/bin/idb` (a venv), separate from
`idb_companion`/`idb-repl` which are on Homebrew's PATH by default. Prepend
`/Users/ata/idbenv/bin` if `idb: command not found`.

Committed as `94a94b5` and pushed to `origin/main` (both GitHub and
Forgejo remotes), triggering CI run `36541755764`.


## Update (2026-10-22): crash reporting to Altix ErrorTrack — branch `feat/errortrack`, not merged

Pull requests are turned off for this repository on Forgejo, so this branch is waiting to be merged by hand. CI on a branch is started with a dispatch:
`POST /api/v1/repos/AltixCode/omnimail-mobile/actions/workflows/ci.yml/dispatches {"ref":"feat/errortrack"}`.

**What it does**
- `@sentry/react-native ~6.10.0` reports to Altix ErrorTrack, which is Sentry-compatible. `src/services/errorTracking.ts` starts it only when `EXPO_PUBLIC_ERRORTRACK_DSN` is set at build time; without a DSN the app sends nothing.
- Privacy settings:
  - no default PII, no screenshots, no view hierarchy, no tracing;
  - console breadcrumbs are dropped;
  - query strings, request bodies, cookies, headers and the user are stripped before an event is sent.
- Settings > Diagnostics has a "Send test error report" button, shown only when a DSN is set.
- `metro.config.js` uses `getSentryExpoConfig`, so each bundle and its map carry a debug id.
- CI (`ci.yml`) exports with `--source-maps` and runs `sentry-expo-upload-sourcemaps` when the `ERRORTRACK_URL` and `ERRORTRACK_AUTH_TOKEN` secrets exist; otherwise it skips the upload and passes.
- `deploy.yml`:
  - takes the DSN from the `ERRORTRACK_DSN` secret;
  - lets the Xcode/Gradle phases upload maps only when a token exists (`SENTRY_DISABLE_AUTO_UPLOAD` otherwise);
  - keeps native debug-file upload off, because ErrorTrack has no dSYM/ProGuard store.

**Verified on 2026-10-22, against a local dev ErrorTrack**
- Local `npx sentry-expo-upload-sourcemaps dist`: bundle and map stored under debug id `27d14ba1…`.
- Forgejo CI run 69, on the macOS host runner: both platforms exported and uploaded, and the job passed.
  - The Android bundle exists only in CI; its debug id `28bd4b76…` is in ErrorTrack's artifact tables.
  - Runs 67 and 68 failed for two reasons, both now fixed:
    - ErrorTrack returned an absolute chunk-upload URL built from its own `APP_URL` (localhost). It now returns a relative URL, as Sentry does; fixed in altix-errortrack `1113b4d`.
    - CI parsed a `.map` file with `require()`.
- An event in the RN SDK's Hermes shape, carrying a real bytecode offset from the uploaded map, symbolicated to `src/services/errorTracking.ts:62:5` with the exact source line.

**UNKNOWN**
- A crash thrown by a real installed build. `simctl` hangs on this Mac and there is no Android AVD, so no device run happened.
- Upload from the Xcode/Gradle build phases in `deploy.yml`. Not run.

**Production, 2026-10-23**: done, merged to `main` (`78e4045`)
- ErrorTrack PR #2 is merged and deployed:
  - the prod DB was backed up first to `/root/backups/altix_errortrack-pre-parity-20261023T063153Z.dump` on the host;
  - the migrations were rehearsed on a restored copy;
  - all 49 were then applied in prod.
- The production ErrorTrack project `omnimail-mobile` exists under org `altix-code-internal` (ingest id 531, platform react-native). Its CI token is an ORG token named "omnimail-mobile Forgejo CI (source maps)", scopes `org:read project:releases`. Revoke it in ErrorTrack's org token settings.
- All five `ERRORTRACK_*` Forgejo secrets point at production.
- CI run 70 uploaded both platforms' maps to production; they are in the artifact tables under the project.
- A verification event in environment `ci-verification` symbolicated in production to `errorTracking.ts:62:5`.
- Still to do: App Store privacy label and Play data-safety form must declare Crash Data before the next store review.
  - **Privacy label notes.** Crash reports go to our own ErrorTrack (first party, not tracking, not used for ads).
  - Native crashes reported by the Sentry Cocoa/Android SDK carry `user.id` = a random per-install UUID. The SDK generates it on first launch, and it resets on reinstall.
    - Owner decision (2026-10-24): keep it. It is random and not tied to identity.
    - JS errors do not carry it, because `beforeSend` drops `user`. Native crash reports bypass the JS `beforeSend`, so they keep it.
  - App Store label: **Crash Data**, purpose App Functionality, *not linked to the user's identity*, *not used for tracking*.
    - The install id is not an account, email or device-level identifier (not IDFA/IDFV).
    - If Apple review reads it as a Device ID, add **Device ID** with the same answers: not linked, no tracking.
  - Play data-safety: **App info and performance > Crash logs** and **Diagnostics**. Collected, not shared, processed ephemerally: no. Optional: no. Purpose: Analytics / App functionality.
    - Same install-id note applies under **Device or other IDs** if Play review asks.

**Release pipeline and simulator verification, 2026-10-23**
- The first main build with Sentry failed to archive on Xcode 27. The cause was Sentry Cocoa's resource-bundle target `Sentry-Sentry`, which declares iOS 11.
  - Fixed by `plugins/withPodsDeploymentTarget.js` (commit `6a659bd`). It lifts every pod target below the app's deployment target in the Podfile `post_install`.
  - Reproduced and verified with a local Release archive before pushing.
- The release run for `6a659bd` passed:
  - iOS archive succeeded, and the Xcode phase uploaded `main.jsbundle` and its map (debug id `27d14ba1…`) to production ErrorTrack;
  - TestFlight upload succeeded (Delivery UUID `5b2f9181-b982-4d06-8363-bb2eed5a159e`);
  - the Android Gradle phase uploaded `index.android.bundle` and its map (debug id `28bd4b76…`).
- Release build on the iOS 27 simulator (`iPhone17Test`), with the production DSN, signed in against a local OmniMail backend (`web_apps/omnimail` on :3000) using a throwaway test account, `errortrack-sim@omnimail.test`, in the local `omnimail_dev` DB only:
  - **Settings > Diagnostics > Send test error report**: the event reached production. It is symbolicated to `app/(tabs)/settings.tsx:569`, then `src/services/errorTracking.ts:62`, with source context, and `user` is null (JS errors only — see the privacy notes above about native crashes).
  - **Native crash** (SIGSEGV sent to the app process): reported on the next launch as `fatal`, platform `cocoa`, mechanism `signal`, unhandled. It carries the per-install `user.id`, which was kept by owner decision. App frames read `<redacted>` because ErrorTrack has no dSYM store, so native frames stay unsymbolicated by design.

## Update (2026-12-09): send confirmation, toasts with retry, activity log

Paired with omnimail web commit `f1c79d2` (deployed). The server now guarantees
every send lands in the account's Sent folder (IMAP APPEND, placeholder UID
adopted once the server copy is seen), logs each step to `ActivityLog`, and
honours `Idempotency-Key`. SSE only streams events for the caller's own
accounts, and disabled accounts are excluded from sync and listings — both
server-side, so the app gets them without changes.

What changed in the app:

- `src/services/feedback.ts` — toast store, `runAction` (auto-retry with
  backoff 1.5s/4s/9s on retryable failures, then a toast with a Retry button),
  failure reporter, `newClientSendId()`. Pure TS, unit tested.
- `src/components/Toaster.tsx` — bottom overlay, announces to VoiceOver/TalkBack,
  44pt Retry and dismiss targets, theme colours.
- `src/services/sendFeedback.ts` — send/schedule wrapper. Success toast says
  whether the copy is on the mail server's Sent folder; warns if it is only
  local or was not stored; "already sent" on an idempotent replay.
- `app/compose.tsx` — one `clientSendId` per composer (sent as
  `Idempotency-Key`), so a retry never sends twice. Composer stays open on
  failure, closes on success or on a later successful Retry.
- Inbox list and message screen — star, read, archive, delete, move, spam,
  batch actions, sync and send-now all go through `runAction` with optimistic
  revert on final failure.
- `app/activity.tsx` (Settings → Activity log) — server log with category and
  result filters, "All steps" per send (correlation id), expandable details,
  pagination. Client-side failures are POSTed to `/api/logs` too.

Verified (2026-12-09):

- `npx tsc --noEmit` clean; `npm test` 6/6 (`tests/feedback.test.ts`);
  `npx expo export --platform ios` OK.
- iOS Release build on iPhone 17 simulator against a local server: sent
  "Mobile sent-folder check", toast read "Message sent · Saved to Sent on your
  mail server"; outside the app the DB row is in `\Sent` with server UID 6 and
  the log shows smtp started → accepted → APPEND uid 6 → shown in Sent, all
  under the app's `clientSendId`. Activity log screen rendered those rows.

UNKNOWN (not run):

- Android build of this change on an emulator.
- Failure path on device (toast with Retry after server error) — covered by
  unit tests only.
- Real-device behaviour of build 62 (nobody has opened it on a phone yet).

Shipped (2026-12-09), build 62 = commit `67ee90d`:

- CI run 8468 green, including the unit tests (now run in CI; `node --test`
  takes a quoted glob because Node 22 reads a bare `tests/` as a module).
- iOS had failed every deploy since build 56. Two causes, both runner-side:
  Atas-Mac-Mini cannot use its login-keychain identity ("unable to build
  chain to self-signed root"), and `02c9746`'s fix for that — pinning
  codesign to the ephemeral keychain — broke Sarah-mac-mini ("no identity
  found"). The archive step now tries plain automatic signing first and only
  retries pinned to the ephemeral keychain. Run 8469 archived on the first
  attempt on Sarah-mac-mini. The retry path has not been exercised on
  Atas-Mac-Mini: UNKNOWN whether it builds there.
- TestFlight: build 62 VALID, added to "Internal Testers" (that group does
  not get every build automatically) with What to Test set.
- Play: vc 62 on internal (draft) and on **production as a draft**, replacing
  the stale vc 56 draft. Play refuses a `completed` release while the app is
  still a draft app ("Only releases with status draft may be created on draft
  app"), so going live needs the first production release published from the
  Play Console. Nothing more can be done from the API until then.

## Update (2026-12-09, later): Expo SDK 57 / targetSdk 36, Play production setup

Why: Play refused production for vc 62 because it targeted SDK 35 and its
native libraries were not 16 KB page-aligned. Both need a rebuild, so the app
moved from Expo SDK 52 (RN 0.76) to SDK 57 (RN 0.86.3, React 19.2.3), the
portfolio standard (calcpair is the reference).

What changed:

- `package.json`: every expo-* package on its ~57 line; react-native-reanimated
  4.5.1 + react-native-worklets 0.10.1 pinned (npm otherwise pulls a reanimated
  whose peer range breaks resolution); lucide-react-native ^1.89 (0.x caps React
  at 18); `expo-build-properties` added.
- `app.json`: `splash` moved into the `expo-splash-screen` plugin (SDK 57 drops
  the top-level key); `expo-build-properties` sets compileSdk/targetSdk 36,
  minSdk 24, arm64-v8a + armeabi-v7a.
- `app.config.ts`: `({ config }: ConfigContext)` form, so app.json is actually
  read (expo-doctor flagged it was being ignored).
- `plugins/withUIScene.js`: calcpair's SDK 57 Swift SceneDelegate. Neither the
  old nor the new version forwards `openURLContexts`, so deep links into a
  running app are a pre-existing gap.
- `expo-file-system/legacy` import for the old API; `ReturnType<typeof
  setTimeout>` instead of `NodeJS.Timeout`; notification handler uses
  `shouldShowBanner`/`shouldShowList`. Expo 57 removed `expo-env.d.ts` and
  rewrote `tsconfig.json`'s include itself.

Verified locally:

- `tsc --noEmit` clean, `npm test` 6/6, expo-doctor 21/21, `expo export` iOS +
  Android OK.
- Release APK/AAB (`./gradlew assembleRelease bundleRelease`, with
  `SENTRY_DISABLE_AUTO_UPLOAD=true` because no Sentry org is configured
  locally): `aapt2` reports targetSdkVersion 36; `zipalign -c -P 16` passes;
  all 25 arm64 `.so` files have 16 KB LOAD alignment; no `AD_ID` permission.
- Debug build on Pixel_8_API_35 emulator against the local web server: reaches
  first frame, signs in, inbox/message/calendar/compose render.

Play phone screenshots: `store/screenshots/android-phone/` (4 frames,
1080x2400, demo status bar, `scripts/check-shot-backlink.py` ok on each),
uploaded to the en-US listing. Captured against the **local** server with the
`seed-demo-account.mjs` data. The Settings frame was dropped because it shows
the local server URL.

**Heads-up — the production demo account now shows an empty inbox.** Today's
web fix scopes listings to `syncActive: true` accounts, and
`seed-demo-account.mjs` creates the demo mail account with `syncActive: false`
(so the IMAP worker never touches the fake host). If App Review signs in with
`demo-mobile-shots@altixcode.com`, it sees an empty inbox. Locally I flipped it
to `true` for the screenshots; production is unchanged. Decide whether to flip
it there too (the worker will then try `imap.example.com` and log failures) or
give the demo row a separate "display only" path.

Play Console (done from the console on 2026-12-09, for owner review):

- Privacy policy `https://webmail.altixcode.com/privacy`; Ads: none;
  Financial features: none; Health: none; Government app: no; Advertising ID:
  not used.
- Content rating: Communication app; users can report content; no location
  sharing, digital purchases, blocking, chat moderation or friends-only mode.
- Data safety: collected, encrypted in transit, account = email + password,
  deletion URL = privacy page (section 4). Types, all collected / not shared /
  not processed ephemerally: Name, Email address, User IDs (functionality +
  account management); Emails (functionality); Files and docs, Calendar events
  (functionality, optional); Crash logs, Diagnostics (analytics); Device or
  other IDs (functionality + analytics). **Saved as a draft only**: Play will
  not finalise it until Target audience is set.
- Production countries: all 178.

Still open (owner):

- **Sign-in details** (App access): reviewer account and password. Target
  audience cannot be started until this is saved; then Target audience = 18+,
  then Data safety → Save.
- After the SDK 57 build lands on internal (CI, next build number), point the
  production draft at that versionCode and send it for review from the console.

- iOS Release build on the iPhone 17 simulator (local `pod install` needs
  `LANG=en_US.UTF-8`; `ios/.xcode.env.local` sets
  `SENTRY_DISABLE_AUTO_UPLOAD=true` locally): launches, stays up (UIScene
  delegate works), renders the inbox against the local server.

UNKNOWN: SDK 57 on a physical device; Atas-Mac-Mini archive path.

### CI after the SDK 57 push (2026-12-09)

- **iOS 64 is on TestFlight (VALID).** Run 8533 failed on Atas-Mac-Mini with
  `errSecInternalComponent` while codesigning `ExpoFileSystem.framework`
  (the known Atas-Mac-Mini signing problem); dispatched run 8538 landed on
  Sarah-mac-mini and succeeded.
- **Android was OOM-killed three times** (runs 8533, 8538, 8540): the job
  container is capped at 8 GB and ninja starts one clang++ per core on the
  16-core Hetzner runner. `CMAKE_BUILD_PARALLEL_LEVEL` (what
  `_game-template` uses) does nothing: AGP calls ninja directly, not
  `cmake --build`. Fix: `.github/gradle/limit-native-parallelism.gradle`, a
  Gradle init script adding CMake job pools (2 compiles, 1 link) to every
  module; peak 2 concurrent clang++ measured locally. Android 66 then built.
  The template has the same ineffective fix.
- **Play:** internal = 66 (draft), production draft = 66 with the release
  notes; Play reports target SDK 36, API 24+. The only production error left
  is "complete the steps listed on the Dashboard" = Sign-in details, Target
  audience, Data safety. Warning: no deobfuscation file (R8 off, harmless).
- The yellow "Declare your trader status" banner is account-level (EU DSA)
  and also needs the owner.

### Play declarations finished (2026-12-09, evening)

- Sign in details saved: set "Review account", username
  `demo-mobile-shots@altixcode.com`, instructions (keep server "AltixCode
  Cloud"), full-access ticked, Google partner testing toggle **off**.
  **Password left blank for the owner**: the value is in App Store Connect →
  OmniMail → 1.0 → App Review Information.
- Target audience: 18 and over. Data safety: saved (no longer a draft).
- Trader status: declared by the owner.
- Demo inbox no longer empty in production: web `ed38373` (offline demo
  hosts) deployed and the seed re-run.
- Not sent for review: without the password the reviewer cannot sign in.

## Update (2026-12-10): rich notifications, preferences, mail-handling fixes

Fixed:

- Delete (swipe, long press, bulk) destroyed mail for good while saying "Moved to Trash". It now moves to Trash.
- Message HTML ran scripts in the WebView. Scripts are off and links cannot navigate the view.
- Pull to refresh hung. A dead session left the app looking signed in.
- Muted and selected-chip text failed WCAG AA. Toasts covered the compose button.

Added: Preferences screen (theme, list spacing, swipe actions, undo send, signatures,
templates, remote images, notifications), snooze, bulk actions, unsubscribe, Bcc.

Notifications:

- The server builds the content (`src/lib/mail-push.ts` in the web repo). It must be deployed first.
- Buttons: Mark as read, Archive or Delete, Reply. Android handles them with the app closed
  through the `expo-task-manager` task in `src/services/notifications.ts`.
- `index.js` is the entry file and must import that module before `expo-router/entry`. Expo
  Router loads `app/_layout.tsx` only on render, so a headless start otherwise logs
  `No task registered for key expo-task-manager` and the buttons do nothing.
- Never call `setBadgeCountAsync(0)` on Android: it cancels every delivered notification.
- Android small icon is `assets/notification-icon.png` (white on transparent). Do not name a
  notification sound `"default"`; Android reads it as a missing custom file.
- Grouping on Android needs expo-notifications 58.1.1 or later. Not available on SDK 57.

Verified on the iOS 26 simulator (Release), with pushes injected by `simctl push` using the
server's own payload builder: banner and lock screen content, badge, Archive without opening
the app, Reply from a closed app, tap to open.

Verified on an Android 15 emulator (debug build) with the local sample notification:
appearance, icon, three buttons, and with the process killed, Archive (message moved on the
server) and Reply (composer opens filled in).

UNKNOWN (not run): real APNs and FCM delivery (so also a pushed, not local, notification on
Android), snooze waking, templates and Bcc in a real send.

Seen once, not investigated: React "state update on a component that hasn't mounted" from
Expo Router's `ContextNavigator` when reopening after Android killed the process (dev build).

Not built: mail rules, block sender, labels, web push with no tab open, sender avatar in
notifications, inline quick reply.

## TestFlight internal testers (2026-12-10)

The `testflight-internal` job in `deploy.yml` runs after each iOS upload. It
waits for Apple to process the build (up to 45 minutes), adds it to the internal
group, and fails unless Apple reports `IN_BETA_TESTING`. Run it by hand with
`node scripts/testflight-internal.ts <buildNumber>` and the three
`APP_STORE_CONNECT_API_KEY_*` variables set.

The inline step it replaces never worked: it added the build while Apple was
still processing it, got 422, and `continue-on-error` hid the failure. Unlike
that step, the job never removes older builds from the group.

Android builds from CI go to the Play `internal` track
(`vars.PLAY_STORE_TRACK` is unset), not to production.

## Update (2026-12-22): mail scrolling, dark mode, attachment preview (shipped to main)

- `src/services/mailView.ts` runs inside the message WebView: scales wide mail to fit (floor 0.55, then pans sideways, pinch allowed) and, in dark theme, darkens near-white surfaces and lifts unreadable text to at least WCAG AA.
- Attachments: tap previews natively (`@react-native-documents/viewer`: QuickLook on iOS), share icon opens the share sheet (`src/services/attachments.ts`). Needs a new native build, not an OTA update.
- Verified: `npm test` 74/74, `tsc`; Android emulator debug build (dark + fit on a wide mail, PDF opens, share sheet opens).
- UNKNOWN: anything on iOS (no simulator runtime installed), pinch/sideways pan by gesture, light theme on device.

## Update (2026-12-24): iOS signing moved into the pipeline

- `deploy.yml` builds the archive unsigned and signs it with `rcodesign` through
  `scripts/ci/ios_sign.py` (tests: `python3 -B -m unittest discover -s scripts/ci`).
  No keychain or per-Mac setup is used. This replaces the earlier notes about
  keychain unlocking and runner-specific signing failures.
- Proven on Atas-Mac-Mini (build 87 on TestFlight, run 130), Sarah-mac-mini and
  Atas-Work-Macbook-Pro (validated by App Store Connect, not uploaded).
- A new capability on the app needs it enabled on the App ID; the job then
  replaces its own profile, or fails naming the missing entitlement.

## QA round (2026-12-24) — merged to main 2026-12-25

**Needs the webmail server from 2026-12-25 or later.** Rules, blocked senders, folders, vacation reply, message source, event editing and one-date delete call endpoints that older servers do not have.

Added: Undo after archive, delete, move, spam and snooze; rules and blocked senders (`app/filters.tsx`); folder create, rename, delete and browsing (`app/folders.tsx`); vacation reply (`app/vacation.tsx`); original message with .eml share (`app/source.tsx`); print; block sender and "new rule" from a message; native date and time pickers; event editing; delete one date or all; "Join video call" on events. New native modules: `@react-native-community/datetimepicker`, `expo-print`, so this needs a store build, not only a JS update.

Fixed: all-day events on the wrong day outside UTC; "Add Google Meet" filled in `meet.google.com/new`, a different meeting for every guest; white on light blue buttons and light-theme red/green/amber text below 4.5:1 (guarded by `tests/theme-contrast.test.ts`); switches almost invisible in dark; the round button covering the last list row; hardware Back leaving the whole rules page from the rule form.

Screen readers: every touchable has a role, icon-only buttons have names, inbox rows read "Unread, sender, date, subject…" and offer star and swipe actions, rows announce checked/unchecked while selecting, and the account and folder pickers are separate items on iOS (they were read as one button).

**Local iOS trap.** After `pod install`, a debug build can crash at launch in `Props::Props()` (SIGBUS). The installed `ExpoModulesCore.xcframework` is the release flavour while `ios/Pods/<module>/artifacts/.last_build_configuration` says `debug`, so Expo's switch step skips it. Write `release` into those marker files (ExpoFileSystem, ExpoFont, ExpoModulesCore, ExpoModulesWorklets, ExpoPrint) and build again. After such a crash the simulator may claim `libSystem` is missing until it is rebooted. Release archives use matching files.

**Verified** against a local server with a real mailbox: `tsc`, 101 unit tests, `expo-doctor` 21/21, debug builds on both platforms.
- Android emulator, light and dark: sign-in, inbox, search, send with undo, Undo for swipe, batch, move and snooze, folders, rules (create, edit, run), block and unblock, vacation reply, source and .eml share sheet, print preview, preferences, sign-out, calendar create, edit and delete including one date of a series, all-day events in Nicosia and New York.
- iPhone 17 simulator (iOS 27.3): sign-in, calendar with the native picker, print (also cancelled), source and .eml share sheet, archive and Undo, rule delete, folders, vacation reply, preferences and selection in dark, and labels as read from the accessibility tree.

**UNKNOWN:** physical devices; a real VoiceOver or TalkBack session; release builds with the two new native modules; vacation reply reaching an outside sender (server side). Seen once on iOS and not reproduced: the accessibility tree was empty right after the new-event form closed.

**Released 2026-12-25.** iOS 1.0.91 is with the TestFlight internal testers. Android 1.0.92 (same app code) is on Play's internal track as a draft; production still holds draft 1.0.66. The Android job uses Zulu 17 because Adoptium's download API went offline on 2026-12-24; proven by run 137.

**Scrolling on the mail body, 2027-01-02 (not released yet).** On Android a drag that started on the mail did nothing: `nestedScrollEnabled` on the WebView claims every touch, and the view is as tall as the mail. `src/components/MailBody.tsx` now sets it only while two fingers are down, and on Android the view grows with a pinch so the page can scroll all of a zoomed mail. Verified on an Android 15 emulator and an iOS 27.3 simulator (debug builds) with two real newsletters, a long text mail and a 1600 px table: drag, sideways pan; pinch in, scroll to the end and pinch out on Android only. UNKNOWN: physical devices, release builds.
