# Sign in as this user

A super administrator can open Amashuri **as another person of the same school**, to see
and test exactly what that person sees and can do, and then return to their own account.

- Where: Users → open a person → **Sign in as this user**.
- Who: holders of the capability `LOGIN_AS_USER` (migration 152). It is restricted,
  school-wide only and v2-only. The Platform Owner / legacy `SUPER_ADMIN` and School
  Owner roles hold it; anyone else needs a restricted grant in Access Studio.
- Way back: the blue bar on every page → **Return to my account**.

## How it works

| Step | What happens |
|---|---|
| Start `POST /auth/impersonation/start { userId, reason? }` | A row is written to `ImpersonationSession`. This browser gets an ordinary session of the chosen person (through the same `completeLogin` as every sign-in) with two extra claims: `act: { sub: <administrator id> }` and `imp: <session id>`. It lasts `LOGIN_AS_MAX_MINUTES` (default 60, 5–480). |
| Every request | `authenticate` asks `impersonationRefusal()` (cached 10 s): the row must be open, unexpired, for this person / administrator / browser session; the administrator must still be active, not signed out everywhere, and still hold the capability. Otherwise `401 IMPERSONATION_ENDED`. |
| Status `GET /auth/impersonation` | Who is acting as whom and the time left (the bar). |
| Return `POST /auth/impersonation/stop` | The row is closed and the administrator gets a fresh session of their own. Only the acting browser session can do this, never the copy of its token another app holds. |
| Sign out while acting | Ends the visit only. The person's sessions and token version are not touched. |

## The other apps

- Starting a visit **retires the administrator's own browser session** (`actor_sid`): its
  tokens, including the copies Task Mentor, Tendo and Tupo hold, are refused from then on
  (`401 SESSION_REPLACED`), and a back-channel logout with that `sid` is sent. The apps
  end the administrator's session on this device and sign in again through SSO, which
  now answers as the person being visited.
- A token an app receives through SSO during a visit carries the same `act` / `imp`
  claims and lives no longer than the visit. After the return it is refused, and a
  back-channel logout with the acting `sid` ends the acting sessions in the apps.
- The person's own sessions on their own devices have other `sid`s and are never ended.
  The administrator's other devices stay signed in.

## What is protected

- Never "up": you cannot sign in as yourself, a super administrator, another holder of
  the capability, or anyone with platform access. Inactive accounts and accounts without
  an e-mail (no sign-in) are refused too.
- One level only: no visit from inside a visit or a support session.
- A visit sees and does everything the person can. Only what would outlive the visit or
  lock the person out is refused with `403 IMPERSONATION_BLOCKED` (`blockedWhileActing`):
  changing the password, the database tool, the desktop hand-off, school switching, the
  platform console, adding or removing personal AI keys, integration tokens, and tying a
  Telegram / Google account / calendar feed to the person's account.
- The browser registering itself for push notifications is answered as done but not
  carried out (`skippedWhileActing`): it runs on every page by itself, and the
  administrator's device must not receive the person's reminders.
- The person is never asked to change their password by a visitor, and a visit is not
  counted as their sign-in or their usage.

## Audit

- `AccessAudit`: `login_as.start`, `login_as.end`, `login_as.refused` (with the reason typed).
- `ActivityLog`: `LOGIN_AS_START` / `LOGIN_AS_END` on the person and the administrator,
  `LOGIN_AS_RETURN`, and one `LOGIN_AS_ACTION` row for every change made while acting,
  with the administrator as the performer.
- `PlatformAudit`: `auth.login_as.start` / `auth.login_as.end`.

## Deploy

Deploys ship code only. After the deploy, apply `152_login_as_user.sql` to every school
database (`npm run tenant:migrate -- --file=152_login_as_user.sql`). Until then
everything else works as before; only starting a visit answers with an error.

## Tests

`backend/src/__tests__/loginAsUser.test.ts`, `frontend/src/components/users/__tests__/loginAs.test.tsx`.
