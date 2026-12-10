# Single sign-on across the SynergyOne Suite

Every suite app signs people in through one identity provider, **SynergyOne ID** (Keycloak, one realm per hospital). PeopleTrack is the source of truth for who works at the hospital: it pushes staff into the realm. It is a client of SynergyOne ID like any other app, and it does not issue sign-ins to the others.

```
PeopleTrack HR records ──staff sync──▶ SynergyOne ID (Keycloak) ◀──OIDC── PeopleTrack web, suite app A, suite app B …
                                              │
                                              └── optional: hands sign-in to Entra ID / Google (identity brokering)
```

## What PeopleTrack does

| Piece | How |
| --- | --- |
| Sign-in | OpenID Connect authorization code flow with PKCE (`/auth/oidc/start`, `/auth/oidc/callback`). The ID token's `sub` finds the PeopleTrack account, or the first time a verified email does. SSO never creates PeopleTrack accounts. |
| Its own session | After sign-in PeopleTrack issues its own short access token and rotating refresh token (httpOnly cookies), as for a password login. The identity provider's session id (`sid`) and ID token are kept with that login (`external_session`). |
| Sign-out here | **Sign out** revokes the PeopleTrack login, then sends the browser to the realm's end-session endpoint (`client_id`, `post_logout_redirect_uri`, `id_token_hint`). That ends the suite-wide session. |
| Sign-out elsewhere | Keycloak posts a signed logout token to `POST /api/v1/auth/oidc/backchannel-logout` (OpenID Connect Back-Channel Logout). The token is verified against the realm's keys, used once, and ends the PeopleTrack login with that `sid` (or every login of that `sub`). The next request with its access token is refused. |
| Staff sync | Every 5 minutes the worker sends joiners, movers and leavers to the realm through the Keycloak Admin API. Once a day it re-sends everyone, to repair edits made in Keycloak. See below. |
| Password sign-in | Setting `security.password_login`: `everyone` (default) or `admins_only`. With `admins_only` and SSO configured, only system administrators can use a password (break-glass). Everyone else uses **Sign in with SynergyOne ID**. |
| Machine access | Unchanged: integrations use PeopleTrack API clients (client credentials). |

### Staff sync in detail

- **Who:** every employee who is not exited, plus anyone sent before, so that leavers get disabled.
- **Enabled or not:** enabled while onboarding, on probation, active or on notice. Suspended, exited or deleted staff are disabled and their sessions are ended everywhere, through Keycloak and back-channel logout to each app. Someone who never had an account is not created only to be disabled.
- **Username:** the person's PeopleTrack username if they have a sign-in account, otherwise their staff number in lower case. It is never renamed afterwards.
- **Email:** the work email. Ward staff without one sign in with their staff number.
- **Attributes PeopleTrack owns:** `employee_number`, `peopletrack_employee_id`, `department_code`, `department`, `branch_code`, `position`. Other attributes on the user are left alone.
- **Existing users:** existing Keycloak users are matched by `employee_number`, then by username, and adopted rather than duplicated.
- **Linking:** a PeopleTrack sign-in account not yet linked to SSO is linked to the Keycloak user's id, so the first SSO sign-in needs no email match. If the realm is rebuilt, the next full pass (nightly, or **Send everyone**) re-creates the users and moves each link to the new user.
- **Changes only:** each pass compares a hash of what was last sent, so only changes go out.
- **Failures:** a person who cannot be sent (for example, an email another account already uses) is reported and retried on the next pass. Everyone else still goes through.
- **Where to see it:** **Administration → Settings**, the **Identity provider sync** card near the top, shows the last run, counts, failures, **Sync now** and **Send everyone**. The API is `GET /api/v1/admin/idp-sync` and `POST /api/v1/admin/idp-sync/run` (permission `user:manage`).

### Adding a single sign-on user

In **Administration → Users → New user**, choose **Sign-in: Single sign-on (SynergyOne ID)** (the default while SSO is on). The user gets no PeopleTrack password and needs an email. Through the API: `POST /api/v1/users` with `"sign_in": "sso"` and no `password`.

- **With the staff sync configured** (`KEYCLOAK_SYNC_CLIENT_*`), PeopleTrack adds them to SynergyOne ID straight away: an account with the same username, or else the same email, is adopted as it is; otherwise a new one is created and Keycloak emails them a link to choose their password (valid 3 days, the branded "account setup" email). The PeopleTrack user is linked to that account at once. The response's `sso_setup` says which happened (`account`: `created` or `existing`; `email`: `sent`, `failed` or `not_needed`), and the screen tells the admin. A failed email (no SMTP in the realm) keeps the account: fix the realm's email settings, then the person uses **Forgot password**.
- **Without the sync**, nothing is created at SynergyOne ID: the person needs an account there already, and the first sign-in links it by verified email.
- **An existing password user** can be moved with **Switch to single sign-on** in their user dialog (`PATCH /api/v1/users/{id}` with `"sign_in": "sso"`): the PeopleTrack password is removed and they are provisioned the same way. **Give a PeopleTrack password** turns password sign-in back on.
- The Users list has a **Sign-in** column (`sign_in` and `sso_linked` on the user in the API).

Passwords: the sync creates accounts without a password. Staff set one with **Forgot password** on the SynergyOne ID page (email needed), or IT sets a temporary one. Alternatively, sign-in is handed to the hospital's directory.

**Look and feel.** SynergyOne ID uses the `synergyone` theme in `docker/keycloak/themes/synergyone`: the suite sign-in layout (form on the left, SynergyOne panel on the right, "Developed by" Synergy Informatics), Suite Blue actions, Montserrat and Inter bundled with the theme, light and dark, and branded emails for password reset, account setup and email confirmation. The development realm selects it (`loginTheme` and `emailTheme`), and docker-compose mounts it into Keycloak. For a Keycloak that was set up before the theme existed: restart it with the new mount, then choose **synergyone** for Login theme and Email theme under Realm settings → Themes. On a production Keycloak, copy the folder to `/opt/keycloak/themes/synergyone` (or package it as a theme JAR) and choose it the same way. It extends Keycloak's own `keycloak.v2` theme, so check it after a Keycloak upgrade.

**Forgot password needs the realm's email settings.** Keycloak sends that email itself, not PeopleTrack. Without an SMTP server under Realm settings → Email it shows "Failed to send email, please try again later." The development realm sends to Mailpit (http://localhost:8026). Because `--import-realm` skips a realm that already exists, an older development Keycloak needs the setting added by hand, or `docker compose --profile sso up -d --force-recreate keycloak` to re-import it. In production, enter the hospital's mail server there, and use **Test connection** to check it.

## Configuration

Where SynergyOne ID will be hosted is still to confirm. Until `OIDC_ISSUER` points at a real host,
**Administration → Settings → Hospital details to confirm** shows it as a placeholder (see
[PLACEHOLDERS.md](PLACEHOLDERS.md)).

| Variable | Example | Purpose |
| --- | --- | --- |
| `OIDC_ISSUER` | `https://id.hospital.example/realms/synergyone` | The realm; turns SSO on |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | `peopletrack` / … | PeopleTrack's client in the realm |
| `OIDC_REDIRECT_URIS` | `https://hr.hospital.example/auth/oidc/callback` | Allowed callback(s) |
| `OIDC_POST_LOGOUT_REDIRECT_URI` | `https://hr.hospital.example/login` | Where SynergyOne ID returns the browser after sign-out |
| `OIDC_LABEL` | `Sign in with SynergyOne ID` | Button on the login page |
| `KEYCLOAK_SYNC_CLIENT_ID` / `KEYCLOAK_SYNC_CLIENT_SECRET` | `peopletrack-sync` / … | Service-account client for the staff sync; empty = sync off |
| `KEYCLOAK_URL` / `KEYCLOAK_REALM` | | Only when the Admin API is not at the issuer's host and realm |

## Setting up the realm

`docker/keycloak/synergyone-realm.json` is the development realm. Use it as the template for each hospital, with real secrets and URLs. It contains:

- Session policy: 8-hour maximum (a shift) and 30-minute idle timeout. Brute-force protection is on. Usernames are lower case, and duplicate emails are refused.
- User profile: the staff-record attributes above, editable only by admins and labelled "change these in PeopleTrack". Email is optional.
- Client `peopletrack`: confidential, PKCE S256, back-channel logout URL `…/api/v1/auth/oidc/backchannel-logout` with `sid` required, post-logout redirect to the login page, and mappers that put `employee_number`, `department_code` and `branch_code` in tokens.
- Client `peopletrack-sync`: service account only, with `realm-management` roles `manage-users`, `view-users` and `query-users`.

For production, use `start` instead of `start-dev`, HTTPS, a database, and MFA (OTP or WebAuthn) as a required action or a conditional flow. Back-channel logout needs Keycloak to reach the API's URL directly.

## Adding another suite app

1. Create a confidential OpenID Connect client in the realm: standard flow, PKCE S256, its redirect URI, its post-logout redirect URI, and its back-channel logout URL with `sid` required.
2. Add the same three user-attribute mappers (`employee_number`, `department_code`, `branch_code`) so the app can line people up with PeopleTrack.
3. In the app, sign in with the code flow and key people on `sub`. Keep the app's own session and permissions, end the session when a logout token arrives, and send the browser to the end-session endpoint on sign-out.
4. Optionally, give the client a role (for example `access`) and assign it to the people who may open the app. The app refuses sign-in without it.

## Not done yet (by design or pending a decision)

- Mapping identity-provider groups to PeopleTrack roles. HR assigns roles in PeopleTrack, and a mapping would override that.
- Accepting SynergyOne ID access tokens on the PeopleTrack API for service-to-service calls (audience `peopletrack-api`). API clients cover this today.
- MFA policy in the realm: the hospital's choice of OTP, WebAuthn or SMS.
