# Admin list ⇄ Google Sheet

The list of admins is kept in sync, both ways, with a Google Sheet.

| You do this                                       | What happens                                               |
| ------------------------------------------------- | ---------------------------------------------------------- |
| Add an email in column A of the sheet             | That person becomes an admin (or gets an admin invite)     |
| Delete an email's row from the sheet              | That person becomes an instructor (they keep their access) |
| Make someone an admin in the app (Settings)       | Their email is added to the sheet                          |
| Make an admin an instructor, or cancel the invite | Their row is removed from the sheet                        |

Columns B and C are filled in by the sync (name, and whether the person has signed in yet). Rows whose column A is not a valid email are left in place and marked so you can fix them.

## When it runs

```mermaid
flowchart LR
  S[Settings screen opened] --> F["/api/admin-sync (Vercel)"]
  B[“סנכרון עכשיו” button] --> F
  R[Role / invite changed in the app] --> F
  C[Vercel Cron, once a day] --> F
  G[Edit in the sheet, optional Apps Script] --> F
  F <--> FS[(Firestore: users, invites)]
  F <--> GS[(Google Sheet)]
```

- Changes made **in the app** reach the sheet within a couple of seconds.
- Changes made **in the sheet** are picked up the next time an admin opens Settings, presses “סנכרון עכשיו”, or at the daily run (03:17 UTC). Add the Apps Script below to have them picked up right away.

## How conflicts are resolved

Every sync compares three lists: the sheet now, the app now, and the list as it was after the previous sync (stored in Firestore at `adminSync/state`). That last one tells the sync _which side changed_:

- on the sheet but not in the last list → added in the sheet → make admin in the app
- in the last list but gone from the sheet → removed in the sheet → demote in the app
- and the same the other way round.

If both sides changed, all changes are kept. If one side removed someone, the removal wins. The very first sync has no previous list, so it only adds: everyone listed on either side ends up an admin.

Safety rules:

- A sync that would leave **no admin who has signed in** is refused and changes nothing.
- If the sheet is **completely empty**, it is refilled from the app instead of demoting everyone. This protects against an accidentally cleared sheet or a wrong tab.
- Two syncs never run at the same time; the second one waits or is skipped.

## Setup (once)

The function runs on Vercel and uses a Firebase service account both for Firestore and for the sheet.

1. **Service account key.** Firebase console → ⚙️ Project settings → Service accounts → _Generate new private key_. This downloads a JSON file. Keep it out of git. You can reuse the key from the `add-user` step if you still have it.
2. **Turn on the Sheets API** for the project: open
   https://console.cloud.google.com/apis/library/sheets.googleapis.com?project=nochechut-262b4 and click _Enable_.
3. **Share the sheet with the service account.** Open the JSON key and copy `client_email` (it looks like `firebase-adminsdk-xxxxx@nochechut-262b4.iam.gserviceaccount.com`). In the sheet: _Share_ → paste that address → _Editor_ → untick _Notify_ → _Share_.
4. **Vercel environment variables.** Vercel → the project → Settings → Environment Variables. Add these for _Production_ and _Preview_:

   | Name                       | Value                                                                               |
   | -------------------------- | ----------------------------------------------------------------------------------- |
   | `FIREBASE_SERVICE_ACCOUNT` | The whole content of the JSON key file                                              |
   | `ADMIN_SHEET_ID`           | The sheet's link (or just its id)                                                   |
   | `CRON_SECRET`              | Any long random string. Vercel Cron sends it, and so does the optional Apps Script. |
   | `ADMIN_SHEET_TAB`          | _Optional._ The tab to use. Default: the first tab.                                 |

5. **Redeploy** (Deployments → ⋯ → Redeploy), then open **Settings** in the app as an admin. The panel “סנכרון מנהלים עם Google Sheets” runs the first sync and shows what changed. If something is missing it shows the reason, for example a sheet that isn't shared with the service account.

Until `FIREBASE_SERVICE_ACCOUNT` and `ADMIN_SHEET_ID` are set, the panel is hidden and nothing else changes.

## Optional: sync as soon as the sheet is edited

In the sheet: _Extensions → Apps Script_, paste:

```js
function syncAdmins() {
  const p = PropertiesService.getScriptProperties();
  UrlFetchApp.fetch(p.getProperty('SYNC_URL'), {
    method: 'post',
    headers: { Authorization: 'Bearer ' + p.getProperty('SYNC_SECRET') },
    muteHttpExceptions: true,
  });
}
```

- ⚙️ _Project Settings_ → _Script properties_: `SYNC_URL` = `https://nochechut-beta.vercel.app/api/admin-sync`, `SYNC_SECRET` = the same value as `CRON_SECRET`.
- ⏰ _Triggers_ → _Add trigger_ → function `syncAdmins`, event source _From spreadsheet_, event type _On edit_ → Save, and allow access.

The sync's own writes to the sheet don't fire this trigger, so it cannot loop.

## Files

| File                    | What                                                            |
| ----------------------- | --------------------------------------------------------------- |
| `api/admin-sync.ts`     | The Vercel function. Checks who's calling, runs the sync        |
| `api/_lib/sync.ts`      | Reads and writes Firestore and the sheet; locking; safety rules |
| `api/_lib/merge.ts`     | The three-way merge (pure, unit-tested in `merge.test.ts`)      |
| `src/data/adminSync.ts` | The app side: calls the function, debounces after changes       |
| `vercel.json`           | Daily cron; `/api/*` excluded from the SPA rewrite              |

## All the data, read-only (tabs after the admins tab)

`/api/data-export` copies everything into tabs of the same spreadsheet: **חוגים, תלמידים, שיבוצים, מפגשים, נוכחות, מדריכים**. This is one way only (app → sheet). Each copy replaces the tabs' contents, so edits made there are lost; the tabs carry a "warning only" protection that says so. The admins tab (the first one) is untouched by it and keeps its two-way sync.

It runs:

- about 15 seconds after a change in the app, but at most once every 10 minutes for these automatic runs (each copy reads every document, about 760 reads, and Firebase's free plan allows 50,000 a day). A change made while the 10-minute gap is running is copied when the gap ends, as long as the app stays open; otherwise by the next run below;
- when an admin opens Settings (same 10-minute rule), and on “סנכרון עכשיו” (always);
- once a day by Vercel Cron (03:37 UTC).

Any signed-in staff member may trigger it; it needs no extra setup beyond the admin sync above.
