# Placeholders still to confirm

Some hospital facts and connections were not known when PeopleTrack was set up. Each one holds an
editable placeholder, so everything works now and the real value can be filled in later without
a code change.

**Where to see them:** **Administration → Settings → Hospital details to confirm** lists every item
below with its status, what it is set to now, and a link to where it is changed. The API is
`GET /api/v1/admin/placeholders` (permission `setting:read`).

| Status | Meaning |
| --- | --- |
| Placeholder | Still the example or default value |
| Not set | Nothing yet (the feature falls back, for example to a manual check) |
| Set | Filled in (checked automatically) |
| Confirmed | Can't be checked automatically, and an administrator pressed **Mark confirmed** |

Pay day, medical limits and outpatient pre-authorisation can't be told apart from real values
automatically. Once they are right, press **Mark confirmed** (permission `setting:manage`;
`POST`/`DELETE /api/v1/admin/placeholders/{code}/confirm`). The confirmation is recorded in
the audit log.

Values can be changed on screen, or in `config/site.json` (copy `config/site.example.json`; see
`config/README.md`). The file is applied when it changes, or with **Apply now**.

## The items

| Item | Placeholder now | Change it on screen | Or in `config/site.json` / `.env` |
| --- | --- | --- | --- |
| **Pay day** | `0`, the last working day of the month | Administration → Settings → `payroll.pay_day` | `payroll.pay_day` |
| **General ledger codes** for the payroll journal | Codes starting `TBD-` (for example `TBD-5100`) | Payroll → Setup → **Accounts** | `payroll.chart_of_accounts` |
| **Medical scheme categories and limits** | The example scheme `SMS` (inpatient KES 1,000,000, outpatient 100,000 …) | Medical → Setup | `medical` (dated by `effective_from`) |
| **Outpatient pre-authorisation** | Required (`pre_auth_required: true`) | Medical → Setup → edit the category → *Claims need an approved pre-authorisation* | `medical.schemes[].categories[].pre_auth_required` |
| **Procurement exit clearance endpoint** | Not connected: HR checks assets and petty cash by hand | Administration → Settings → `integrations.procurement_url` | `integrations.procurement_url`, or `PROCUREMENT_API_URL` in `.env`. The key is always `PROCUREMENT_API_KEY` in `.env` |
| **Where SynergyOne ID (Keycloak) is hosted** | Off, or the development Keycloak (`localhost` / `keycloak`) | Not on screen (it needs a restart and a client secret) | `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URIS`, `OIDC_POST_LOGOUT_REDIRECT_URI`, `KEYCLOAK_SYNC_CLIENT_*` in `.env`; see [SSO.md](SSO.md) |
| **Hospital logo** | None: the hospital name alone | Administration → Settings → `branding.hospital_logo` (upload) | `branding.hospital_logo_file` |
| **PeopleTrack logo** | The PeopleTrack icon from the SynergyOne brand sheet (`apps/web/public/brand/peopletrack-icon.png`) | Administration → Settings → `branding.product_logo` (upload; clear it to go back to the built-in icon) | `branding.product_logo_file` |
| **SynergyOne suite logo** | The suite icon from the brand sheet (`apps/web/public/brand/synergyone-icon.png`) | Administration → Settings → `branding.suite_logo` | `branding.suite_logo_file` |
| **Synergy Informatics logo** | The company logo from the brand sheet (`apps/web/public/brand/synergy-informatics-logo.png`) | Administration → Settings → `branding.company_logo` | `branding.company_logo_file` |

### Notes

- **Pay day.** Any other day is moved back to the previous working day when it falls on a
  weekend or public holiday.
- **General ledger codes.** Applying `site.json` warns about every account still starting `TBD`.
  The payroll journal export works with placeholders, but finance can't post it as is.
- **Medical limits.** New limits start on `effective_from`. Claims made earlier keep the limits
  that were in force when they were made, so correcting a placeholder doesn't rewrite history.
- **Outpatient pre-authorisation.** With it required, outpatient claims must settle an approved
  pre-authorisation, which the member or the billing desk requests. With it off, outpatient is
  claimed directly, and the billing desk can still **Hold an amount** while a visit is under way.
  It is set per cover category, so another scheme can choose differently.
- **Procurement.** PeopleTrack calls
  `GET {url}/api/v1/integration/hr/staff/{staff number}/exit-clearance` with header
  `x-api-key: PROCUREMENT_API_KEY` (a key with the `hr` scope). The setting overrides
  `PROCUREMENT_API_URL`. Leave both empty to keep the manual check.
- **SynergyOne ID.** The address is read at start-up, so it lives in `.env`, not on screen.
  Production placeholders are in `.env.example`. Until the issuer is a real host (not
  `localhost`, `keycloak` or an `.example` domain), this item shows as a placeholder. Staff keep
  signing in with PeopleTrack passwords until SSO is turned on.
- **Logos.** Use PNG or JPEG under 300 KB. The hospital logo is shown on sign-in, the careers
  site, payslips, P9 cards and generated letters. The PeopleTrack, SynergyOne and Synergy Informatics
  logos default to the artwork taken from the SynergyOne brand sheet; an upload replaces it in the
  sidebar, sign-in and the careers site (the PeopleTrack icon works best square), and **Use the
  built-in logo** goes back to the shipped artwork. For the hospital logo, **Remove** goes back to
  the hospital name alone.
