# Flight analytics
The public game posts visit and flight events to a Cloudflare Worker. The report is private; the public page needs no credentials. Durations exclude pauses and hidden time. A visit ID is random and exists only for the lifetime of the loaded page. The Worker does not record IP addresses, cookies, or referrers in D1. Cloudflare receives ordinary network information while handling requests.

## Launch checklist
- Back the collector and private report with a fresh production D1 database, seeded with `schema.sql`. Keep preview data separate and keep the report password in a Worker secret, not in version control.
- Restrict the collector to the GitHub Pages origin. Keep the preview event submission route off the production deployment; keep request logs off.
- Verify the report denies unauthenticated access and the production database starts empty. Test successful event delivery before enabling the public connection. Verify gameplay also works with the endpoint unavailable.
- Roll back the public connection by disabling the collector origin or reverting the public sender. Either leaves gameplay available.
