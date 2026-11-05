# Atlas with black accents

Accepted visual reference: [Atlas mobile concept](design/atlas-black-reference.png).

## Design system

- Light map canvas; warm off-white sheet `#faf8f5`, text and primary controls `#111111`.
- Orange `#f45a22` itinerary rail and numbered map markers; neutral grey avatars and secondary controls.
- Compact floating wordmark, destination selector and account circle. Account IDs and recognition administration remain inside their dedicated screens.
- Mobile: map above a rounded, scrollable daily plan; fixed labelled bottom navigation.
- Desktop: the plan sits in a 440px side panel, the map uses the remaining width. Other sections use a wider central panel.
- Existing Lucide line icons, strong sans-serif headings, 44px primary targets, visible keyboard focus, reduced-motion support.
- Plan, tickets, accommodation and people remain separate. The additional “Ещё” control keeps documents, addresses, creation, backup, imports and settings accessible.

## Behaviour and deliberate differences from the concept

The concept's geography is illustrative. Production shows real OpenStreetMap tiles and actual address-search results, not that image or fabricated airport coordinates. The trip opens on the current day in its timezone when it is in progress, otherwise on its first day. “Маршрут сегодня” changes to “Маршрут на день” for another date.

The destination name alone is searched when opening the map. Day addresses are searched only after “Места дня” → “Показать на карте”, which lists the transmitted addresses first. No passenger names, document contents or booking details are sent by map code. Ambiguous search results require a choice. Flight locations are excluded because the existing model records departure airports without a separate arrival location. Missing addresses remain absent instead of becoming invented markers.

The dotted line connects located itinerary places; it is not navigation along roads. Attribution and that distinction remain visible on the map. Source files and existing recognition, rooms, backups and account isolation retain their existing behaviour; this change does not introduce cloud trip synchronization or offline map downloads.

## Providers

- [Leaflet 1.9.4](https://leafletjs.com/reference-1.9.4.html), imported in a client effect for Next.js/static-export compatibility.
- [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/): visible attribution, browser caching/referrer, viewport-only tiles; no background or offline tile prefetch.
- [Photon public demo policy](https://github.com/komoot/photon#demo-server): moderate usage only, no availability guarantee. The lookup is bounded to 12 unique day addresses, serialized with 1100ms spacing, abortable, time-limited and cached within the mounted account/trip session. No autocomplete or retry loops. `NEXT_PUBLIC_ATLAS_GEOCODER_URL` can select another compatible endpoint.

No paid recognition calls are required to use the new interface. Map providers can be unavailable; the local plan and documents remain usable after sign-in verification.

## Verification

- Date regression: current day uses the trip's timezone, including local midnight and the date line; dates outside the trip open its first day.
- Map regression: valid coordinates, ongoing stays, deduplication, address limits, untrusted provider responses, caching, spacing, cancellation and failures.
- Browser checks use synthetic trips and mocked authentication/geocoding, never personal documents or live recognition jobs.

The approved map/sheet composition, black controls, orange route/rail, typography, avatars and navigation are compared with current browser screenshots during verification. The fifth menu item, desktop side panel and precise map geography are intentional functional adaptations.

### Verification evidence (5 November 2026)

- 319 tests in 32 files pass; TypeScript and changed-file formatting pass.
- Static GitHub Pages export builds with Leaflet loaded only in the browser.
- Playwright/Edge was used because the Browser plugin is not available. Synthetic account data and mocked authentication/geocoding were used; no recognition model or live Supabase mutation was invoked.
- Viewports: 320×740, 390×844, 940×1672 and 1440×1000. The reference is a raster phone concept, so its 940px width is not interpreted as a mobile CSS breakpoint; the 940px browser viewport deliberately uses the desktop adaptation.
- Verified creation/editing, day/trip switching, profile access, original document links, plan import, full backup/restore with original file bytes, room detail Escape handling, cached address lookup and failed-map fallback.

### Fidelity checks

| Point               | Reference                                         | Browser implementation / repair                                                                                                   |
| ------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Main composition    | Map above a warm rounded daily sheet              | Mobile retains that split; desktop has a side sheet and unobscured map                                                            |
| Colour and type     | Black controls, neutral surfaces, strong headings | Removed cobalt/green section accents, applied consistent black controls and warm-neutral tokens                                   |
| Map and route       | Orange numbered points and dashed line            | Real tiles and searched coordinates; labels flip/clamp at edges; route meaning is stated visibly                                  |
| Agenda density      | Three concise day events                          | Compact mode keeps time/title/actions; secondary details remain in event editing and full booking sections                        |
| People and controls | Floating initial avatars, compact header          | Account ID moved into profile; map search overlay temporarily hides avatars to keep its actions clickable                         |
| Navigation          | Separate map/tickets/accommodation/people         | Same four sections plus the necessary “Ещё” entry for existing document/settings/backup flows                                     |
| Overlay safety      | Readable controls and labels                      | Fixed hidden-label CSS, marker clipping, nested dialog cancellation, picker/menu interaction and desktop attribution/zoom overlap |

The accepted concept and fresh browser screenshots were both inspected with `view_image`. Actual tile geography, variable trip content and the necessary existing-app controls are deliberate differences; the generated concept is never used as an interactive background.
