# Matomo privacy-focused settings

## Purpose and scope

This document records a proposed privacy-focused baseline for the international SAP Architecture Center website. It also provides a place to document which settings and practices we decide to apply and how we verify them.

The proposed baseline is **consent-gated, cookieless analytics with minimal collection, aggregate reporting, and short retention**. Its initial purpose is to understand content popularity and improve the website, not to identify people or inspect individual browsing histories.

These are conservative design choices, not settings that GDPR universally mandates or a guarantee of legal compliance. We must assess the applicable laws, lawful basis, and organisational obligations separately. We must not assume that France's CNIL consent exemption applies internationally.

**M01–M10 are reported configured and intended to be followed.** They are recorded as **Applied** based on the contributor's report, not an independent audit. The saved values, environment, and effective behaviour still need verification. For M04, the contributor has now reported applying the domain-only referrer setting documented in R01. Other entries remain proposals unless their application record states otherwise. An entry without an application record must not be interpreted as applied, verified, or absent from the existing configuration.

## Environment and responsibility

Complete these fields when assessing or applying the baseline. Keep local and production configurations distinct.

| Item | Recorded value |
| --- | --- |
| Matomo version | To record |
| Instance and website IDs | To record |
| Environment: local, staging, or production | To record |
| Hosting location and providers | To record |
| Configuration owner | To record |
| Privacy/legal reviewer | To record |
| Assessment date and next review | To record |

## Possible Matomo settings

Menu names and available controls can vary by Matomo version.

**Adoption:** M01–M10 have been reported applied in Matomo's settings, with the intent to follow these controls. M11 onwards have not been reported applied. The table retains the baseline values; see the application record for status and the separate R01 entry for the referrer preference.

| ID | Setting | Proposed value | Location / considerations |
| --- | --- | --- | --- |
| M01 | IP masking | Enabled; mask **3 bytes** | **Administration > Privacy > Anonymize data**. Reduces location precision and identifiability. Consider full masking if geography is unnecessary. |
| M02 | Use masked IP when enriching visits | **Yes** | Same screen. Avoid using the full IP for geolocation and the visit-hash calculation. |
| M03 | Force tracking without cookies | **On** | Same screen; requires Matomo 5 or newer. This setting affects **all websites in the instance**, not only this site. Essential consent/opt-out preference cookies are a separate consideration. |
| M04 | Referrer information | **Don't record the referrer URL but still detect the type of referrer** | Same screen, under **Anonymize referrer**. This remains the original privacy baseline; the separate temporary deviation R01 is reported applied instead, retaining only the referrer domain. Campaign information is not removed by this setting; also follow W02. |
| M05 | Raw visitor-data retention | Delete after **90 days**; purge **daily** | Same screen, under **Regularly delete old raw data**. A proposed starting period for troubleshooting and report processing, not a legal allowance. Shorten if unnecessary. |
| M06 | Aggregated report retention | **13 months** initially | Same screen, under **Delete old aggregated report data**. Supports roughly one year of comparisons. Review any "keep" exceptions so labelled reports do not remain indefinitely unintentionally. |
| M07 | Visits Log and Visitor Profiles | **Turn both off** | **Administration > Websites > Manage > Edit**, or globally under **System > General settings > Live**. Prefer audience reports over inspecting individuals. |
| M08 | Real-time reporting | **Off initially**, or aggregated counters only | Site/Live settings. Avoid the individual visitor stream. Record any decision to retain aggregate counters. |
| M09 | Site search tracking | **Disabled initially** | Website settings. Free-text searches may contain personal or confidential information. |
| M10 | Ecommerce | **Not an Ecommerce site** | Website settings. Unnecessary for the current content/documentation use case. |
| M11 | Excluded URL parameters | Exclude known personal, authentication, session, and advertising identifiers | Website settings. Inventory actual parameter names, such as email, user-ID, token, or session parameters. This is defence-in-depth, not a complete sanitisation solution; also follow W02. |
| M12 | Access permissions | No anonymous access; analysts receive **View** access | User management. Limit administration rights and API-token permissions to what is needed. Do not put authentication tokens in client-side tracking code. |
| M13 | Two-factor authentication | Enable for administrators; enforce for all users where supported | **Administration > Personal > Security** and the relevant enforcement controls. Protect recovery codes. |

### Important limitations

- **IP masking is not a guarantee of anonymisation.** Other data may still allow a visitor to be singled out or linked to a person.
- **Cookieless does not mean untracked or necessarily consent-free.** Matomo can still group actions using a short-lived visit hash (`config_id`). We retain the consent requirement in W01.
- **Disabling Visits Logs and Visitor Profiles does not stop raw-data collection or storage.** M05 and collection controls remain necessary.
- **Retention requires working scheduled tasks and archiving.** Ensure reports have been processed before raw data is deleted. Deletion reduces the ability to reconstruct historical segments and some reports.
- **Global settings affect other websites.** Review the instance's other sites before enabling global controls.

## Features to restrict initially

Some of these restrictions are implemented in tracking code or integrations rather than through a single Matomo switch.

| ID | Feature / practice | Proposed baseline |
| --- | --- | --- |
| F01 | User ID tracking | Never send account IDs, email addresses, CRM identifiers, or hashed versions of those identifiers. Pseudonymisation is not the same as anonymisation. |
| F02 | Cross-domain and third-party-cookie tracking | Off. Do not correlate visitors across separate websites or devices. |
| F03 | Detailed behaviour features | Leave Heatmaps, Session Recordings, Form Analytics, and A/B Testing off. |
| F04 | External integrations | Leave advertising integrations, advertising conversion exports, CRM connectors, and data-warehouse connectors off. |
| F05 | Custom dimensions and events | Permit the narrowly scoped Draw.io download-click tracking proposed below. Leave other custom events and dimensions off until their purpose and non-personal values are approved. Avoid arbitrary page text, form contents, user identifiers, or free-text labels. |

The planned scope is page views, content popularity, and Draw.io download clicks. Any later event such as "diagram opened" should use a fixed event name and an approved public content identifier, rather than user information or arbitrary page contents.

## Planned additions and decisions

D01 remains a proposal in this record. The domain-only referrer configuration in R01 is now reported applied. Neither entry is independently verified.

### D01: Draw.io download clicks

Track clicks on our public `.drawio` download links to understand which architecture diagrams visitors want to reuse.

- **Consent:** record analytics only after opt-in; respect refusal and withdrawal. The file must remain downloadable regardless of consent or whether Matomo is available.
- **Additional metadata:** use only an approved public diagram identifier or clean public file URL. Do not send query parameters, authentication tokens, user identifiers, file contents, locally edited diagrams, or arbitrary filenames supplied by users. The usual Matomo visit metadata remains subject to the baseline controls.
- **Reporting:** aggregate click counts per diagram, not individual download histories. Apply the existing masking, retention, and access restrictions.
- **Metric:** call it **download clicks**, not completed downloads. A click does not establish that the browser successfully saved the file.
- **Implementation scope:** target the download link in `src/components/DrawioResources.jsx`. Do not enable every link/outbound-click interaction across the site just to measure these downloads.
- **Matomo mechanism:** consider targeted native download tracking with `trackLink(..., 'download')`, or a fixed event such as `drawio_download_click`. Choose one mechanism to avoid double counting. `.drawio` is not in Matomo's documented default download-extension list; automatic tracking would require explicit configuration.
- **Transparency:** ensure the privacy notice covers download interactions before rollout.

## Deviations from the initial privacy baseline

### R01: Temporarily retain referrer domains

**Decision:** we intentionally deviate from the initial referrer privacy baseline because we want to see which source websites bring visitors to our content for now. We need only the referrer **host/domain**, not its path or query parameters. This is a temporary preference, not a claim that collecting referrer domains is required or anonymous.

- **Original baseline (M04):** do not record the referrer URL; detect only the type of referrer.
- **Applied deviation (reported):** **Keep only the domain of a referrer URL** under **Administration > Privacy > Anonymize data > Anonymize referrer**. Retain the available hostname, including subdomains, without the path, query parameters, or fragment.
- **Implementation status:** **Applied**, based on the contributor's report on **2026-12-17**; not independently verified. W02 still applies, together with the safeguards below.
- **Review:** record an owner and review date. Revisit whether domain detail is still useful and return to M04 if it is no longer justified.

Example:

| Incoming referrer | Retained referrer |
| --- | --- |
| `https://source.example/public-article?campaign=123#section` | `https://source.example/` |

The earlier R01 proposal would also have retained `/public-article`. That proposal is superseded: the current decision is **domain only**.

Safeguards and limitations:

- Any future collection of referrer paths or query parameters needs a separate, justified decision.
- Domain-only retention is less detailed than the earlier domain-and-path proposal, but still more detailed than the original type-only baseline. A hostname or subdomain can itself contain personal information; review known sensitive hosts rather than treating domain-only data as inherently anonymous.
- The Matomo setting controls retained referrer data; it does not prove that full URLs were never transmitted or captured in infrastructure logs. Minimise referrers before transmission where possible, as described in W02. Continue consent-gating, restricted access, and the proposed retention periods. Ensure the privacy notice describes this collection.
- Browser and source-site `Referrer-Policy` settings may provide only an origin or no referrer at all. Accept missing referrers and do not weaken referrer privacy protections merely to obtain richer analytics.
- Verify external entry referrers and internal single-page-app navigation separately. Do not confuse a previous internal page with the external source of a visit.

## Website controls that Matomo settings alone cannot provide

| ID | Control | Proposed baseline |
| --- | --- | --- |
| W01 | Consent before analytics | For a straightforward international policy, do not send analytics until the visitor explicitly opts in. Use `requireConsent` before tracking calls, or prevent tracker activation until consent. Do not rely only on `requireCookieConsent`: it still permits analytics requests before consent. |
| W02 | Sanitisation before transmission | Send canonical public page URLs. Drop query parameters unless specifically approved, and remove personal/authentication/session/ad identifiers. Review titles, referrers, and event labels for personal information. For R01, minimise referrers to domain only before transmission where possible, removing paths, queries, and fragments and reviewing sensitive hostnames. Filtering before transmission also reduces exposure in server/proxy logs. |
| W03 | Browser feature detection | Call `disableBrowserFeatureDetection` before tracking. Avoid collecting browser resolution and plugin capabilities unnecessarily, and do not replace cookies with a custom persistent fingerprint. |
| W04 | Visitor choices | Provide straightforward acceptance and refusal, with no preselected analytics consent. Offer accessible withdrawal, remember the choice appropriately, and stop tracking after withdrawal, including across navigation and reloads. |

At the time this proposal was written, the local integration in `src/clientModules/matomo.ts` and `src/analytics/matomoTracker.ts` was restricted to localhost hosts and retained most URL query parameters. Review consent and payload handling before enabling it on deployed hosts; local testing does not establish production compliance.

## Hosting and GDPR operating practices

| ID | Practice | Proposed baseline |
| --- | --- | --- |
| O01 | Transport and server security | Use HTTPS in production. Keep Matomo, plugins, PHP, database, web server, and operating system patched. Restrict database access and use dedicated credentials. |
| O02 | Hosting and processors | Prefer controlled EU/EEA hosting for simplicity; this is not a universal GDPR hosting requirement. Assess hosting/support providers, processor agreements where applicable, remote access, and international transfers. |
| O03 | Infrastructure logs and backups | Define separate minimisation, access, and expiry policies for web-server/proxy logs and backups. Matomo's masking and deletion settings do not automatically govern these copies. Account for deleted data when restoring backups. |
| O04 | Documentation and individual rights | Document the analytics purpose, lawful basis, actual data collected, retention, recipients, visitor controls, and applicable rights. Keep the privacy notice accurate and maintain a process for handling rights requests. |
| O05 | Archiving and deletion jobs | Ensure automatic archiving and retention jobs run successfully. Verify the deletion cutoff and review failures rather than assuming that saving the settings is sufficient. |
| O06 | Periodic review | Assign an owner and review the baseline when tracking, plugins, hosting, or purposes change, and on a documented recurring schedule. Record justified exceptions. |

## Possible alternative: first-party visitor cookie after consent

If accurate returning-visitor statistics become important enough to justify a persistent identifier, we can consider replacing M03 with first-party visitor cookies **only after consent**.

Proposed conditions:

- Start with a **90-day visitor-cookie lifetime**, configured in the tracker. This is a proposed policy, not a GDPR rule.
- Keep the identifier limited to the measured site; no cross-domain tracking or account/CRM linkage.
- Keep IP masking, collection limits, aggregate reporting, retention, and withdrawal controls.
- Update the privacy/cookie notice and record the decision, scope, actual lifetime, and verification evidence.

Do not enable this alternative without revisiting the cookieless setting and recording the tradeoff. The cookieless baseline sacrifices precise returning-visitor counts; consent-gating also means the reports do not represent all website traffic.

## Application and verification record

Use the IDs above to record what we actually apply and follow. Include the environment and site/instance scope; a local setting must not be treated as verified in production.

Suggested statuses:

- **Proposed:** awaiting a decision or application.
- **Applied:** configured or implemented according to a contributor report or implementation record, but not yet independently verified.
- **Verified:** checked in the recorded environment, with evidence.
- **Deferred:** postponed, with a reason and review date.
- **Not applicable:** not relevant to the recorded scope, with a reason.

M01–M10 are recorded as **Applied** following the contributor's report that they were configured in Matomo's settings. The intent is to follow these controls, subject to documented deviations. No entry is independently **Verified** yet. The report date below is not confirmation of the original configuration date. Add or update rows with exact saved values, scope, and evidence as these are checked; do not include credentials, visitor identifiers, or unredacted personal data in evidence.

| ID | Status | Actual value / practice | Environment and scope | Date / owner | Verification evidence or notes | Next review |
| --- | --- | --- | --- | --- | --- | --- |
| M01 | Applied | Reported configured against the masking proposal; saved value to confirm | Instance/environment to confirm | Reported 2026-12-16; owner to record | Contributor report; intended to follow M01. Verify masking level and stored data. | To record |
| M02 | Applied | Reported configured against the masked-IP enrichment proposal; saved value to confirm | Instance/environment to confirm | Reported 2026-12-16; owner to record | Contributor report; intended to follow M02. Verify use of the masked IP for enrichment. | To record |
| M03 | Applied | Reported configured against the cookieless proposal; saved value to confirm | Instance/environment to confirm; setting is instance-wide | Reported 2026-12-16; owner to record | Contributor report; intended to follow M03. Verify the setting and absence of analytics identification cookies. | To record |
| M04 | Applied | Keep only the domain of a referrer URL (reported; R01 overrides the original baseline) | Instance/environment to confirm | Updated report 2026-12-17; owner to record | Contributor reports changing the setting to domain only. Verify the retained data; frontend sanitisation and infrastructure logs remain separate checks. | To record |
| M05 | Applied | Raw-data retention reported configured; saved period/schedule to confirm | Instance/environment to confirm | Reported 2026-12-16; owner to record | Contributor report; intended to follow M05. Verify the 90-day proposal, daily purge schedule, and successful execution. | To record |
| M06 | Applied | Aggregated-report retention reported configured; saved period/exceptions to confirm | Instance/environment to confirm | Reported 2026-12-16; owner to record | Contributor report; intended to follow M06. Verify the 13-month proposal and any retention exceptions. | To record |
| M07 | Applied | Visits Log/Visitor Profile settings reported configured; saved options to confirm | Instance/environment and global/site scope to confirm | Reported 2026-12-16; owner to record | Contributor report; intended to follow M07. Verify restrictions through the interface and relevant APIs. | To record |
| M08 | Applied | Real-time reporting reported configured; off versus aggregated counters only to confirm | Instance/environment and global/site scope to confirm | Reported 2026-12-16; owner to record | Contributor report; intended to follow M08. Verify the saved reporting option and absence of the individual visitor stream. This does not stop underlying collection. | To record |
| M09 | Applied | Site search tracking disabled (reported) | Website/environment to confirm | Reported 2026-12-16; owner to record | Contributor report; intended to follow M09. Verify the saved site-search option; frontend omission of search terms must be checked separately. | To record |
| M10 | Applied | Not an Ecommerce site (reported) | Website/environment to confirm | Reported 2026-12-16; owner to record | Contributor report; intended to follow M10. Verify the saved ecommerce option; frontend omission of ecommerce calls must be checked separately. | To record |
| D01 | Proposed | Not recorded | To record | To record | Planned: targeted, consent-gated `.drawio` download clicks. Not implemented or verified. | To record |
| R01 | Applied | Keep only the domain of a referrer URL (reported) | Instance/environment to confirm | Reported 2026-12-17; owner to record | Temporary deviation from M04: retain the available host/domain, not paths, queries, or fragments. Contributor reports the setting applied; independent verification and frontend sanitisation are still pending. | To record |

### Verification checklist

These checks have **not** been performed as part of writing this document.

- [ ] No Matomo tracking requests (`matomo.php`) are sent before consent or after refusal.
- [ ] Accepted analytics produces the intended page views without duplicate tracking.
- [ ] Each intended `.drawio` download click produces one tracking action after consent, without duplicate event/download tracking.
- [ ] Downloads still work without analytics consent or Matomo, and do not send tracking requests after refusal or withdrawal.
- [ ] Download metadata contains only approved public diagram identifiers or clean file URLs; reports describe clicks rather than completed downloads.
- [ ] No analytics identification cookies are created under the cookieless baseline.
- [ ] Withdrawal stops tracking and remains effective across navigation and reloads.
- [ ] Tracking payloads and stored data do not contain prohibited query parameters, identifiers, sensitive search text, or personal titles/event labels.
- [ ] Referrer reporting under R01 retains only available source hostnames, including subdomains, removes paths/queries/fragments, and applies the agreed sensitive-host handling.
- [ ] External entry referrers and internal navigation have been checked separately; missing paths due to browser policies are not reconstructed.
- [ ] IP masking and use of the masked IP for visit enrichment are configured and checked.
- [ ] Visits Logs and Visitor Profiles are unavailable through both the interface and relevant APIs.
- [ ] Archiving and retention jobs run successfully, and the intended cutoff is effective.
- [ ] Hosting, infrastructure logs, backups, permissions, and 2FA have been reviewed separately.
- [ ] The privacy notice describes the actual configuration and controls.
- [ ] Production domain, endpoint, tracking scope, and consent behaviour are verified independently of localhost testing.

## Sources

- [Matomo: Configure Privacy Settings](https://matomo.org/faq/general/configure-privacy-settings-in-matomo/)
- [Matomo: Enforce tracking without cookies](https://matomo.org/faq/how-to/how-do-i-enforce-tracking-without-cookies/)
- [Matomo: Anonymise referrer information](https://matomo.org/faq/how-to/how-do-i-anonymize-the-referrer-information/)
- [Matomo: Configure Data Retention](https://matomo.org/faq/general/configure-data-retention/)
- [Matomo: Delete historical data and understand archiving impacts](https://matomo.org/faq/troubleshooting/faq_42/)
- [Matomo: Disable Visits Logs and Visitor Profiles](https://matomo.org/faq/how-to/how-do-i-disable-the-visits-log-or-the-visitor-profile-feature/)
- [Matomo: Tracking and cookie consent](https://developer.matomo.org/guides/tracking-consent)
- [Matomo: Download and outlink tracking](https://developer.matomo.org/guides/tracking-javascript-guide#download-and-outlink-tracking)
- [Matomo: Disable browser feature detection](https://matomo.org/faq/how-to/how-do-i-disable-browser-feature-detection-completely/)
- [Matomo: Visit hash (`config_id`)](https://matomo.org/faq/general/how-is-the-visitor-config_id-processed/)
- [Matomo: Configure server security](https://matomo.org/faq/on-premise/how-to-configure-matomo-for-security/)
- [Matomo: ePrivacy and national approaches to analytics](https://matomo.org/faq/general/eprivacy-directive-national-implementations-and-website-analytics/)
- [Matomo: GDPR resources](https://matomo.org/gdpr-analytics/)
- [Matomo: Configure CNIL consent exemption (France-specific)](https://matomo.org/faq/how-to/how-do-i-configure-matomo-without-tracking-consent-for-french-visitors-cnil-exemption/)
- [CNIL: Audience-measurement consent exemption](https://www.cnil.fr/fr/cookies-solutions-pour-les-outils-de-mesure-daudience)
- [MDN: Referrer-Policy and available referrer information](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy)
