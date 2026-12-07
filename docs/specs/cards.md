# Spec: Cards (`CARD`)

- Status: Proposed
- Implements: ADR-0005 (Optimistic concurrency with an integer `version`), ADR-0006 (Soft delete and audit log),
  ADR-0007 (Idempotent creation with client-generated ids)
- Related: views (`docs/specs/views.md`), projects (`docs/specs/projects.md`), capture from Android and offline
  (`docs/specs/capture.md`)
- Contract: `docs/openapi.yaml` (ADR-0014) · Schema: `docs/db-schema.md`
- Tests: written in the implementation PRs, recorded in `docs/tests/cards.md`

The Libreta holds **cards**. A card is anything Joaquin writes down: an idea to refine later, a task, or a
reference to keep. Ideas live in the Inbox; once refined they become tasks (this week or the Pila) or references.
Cards are grouped by **projects** (projects spec); there are no tags.

UI words are in Spanish (ADR-0010, English for code, API and database; Spanish for the UI); this spec quotes them
in quotes, e.g. "Anotar".

## What a card has

| Field | Meaning | In the current artifact |
| --- | --- | --- |
| `text` | What it is, one line (required, 1–500 characters) | `texto` |
| `note` | Optional longer text: context, why, details (up to 5000 characters) | `nota` |
| `links` | List of links, each with a URL and an optional title | `url` + `links`, merged |
| `projectId` | The project it belongs to, or none (projects spec) | new |
| `state` | Where it is: see the table below | `estado` |
| `stateSince` | When the card entered its current state. For a done card, this is when it was done | new (replaces `hechoEn`) |
| `day` | Only for this week's cards: the date it is planned for, or none | `dia` + `diaFecha` |
| `time` | Only for this week's cards: the time it is planned for (`HH:MM`), or none | `hora` |
| `dueDate` | Optional due date | `vence` |
| `position` | Its place in a manually ordered section (CARD-21), or none | `orden` |
| `createdAt`, `updatedAt`, `version` | Bookkeeping (`version` guards against overwriting, ADR-0005) | `creado`, `actualizado` |

| State | UI name | Meaning | Shown in tab |
| --- | --- | --- | --- |
| `inbox` | Inbox | An idea not refined yet | Inbox |
| `week` | Esta semana | A task for this week, with or without a day | Hoy (today and overdue) or Esta semana |
| `backlog` | Pila | A pending task that is not for this week | Pila |
| `reference` | Referencia | Something to keep, not to do | Referencias |
| `done` | Hecho | A finished task | Archivo |
| `discarded` | Descartado | Dropped. Never deleted: it stays in Archivo and in the database | Archivo |

## Writing something down

| Id | Requirement |
| --- | --- |
| CARD-01 | The box at the top ("Anotá…" + "Anotar") creates a card where the open tab says: Inbox tab → Inbox; Hoy → this week with today as its day; Esta semana → this week with no day; Pila → Pila; Referencias → reference. In the **Proyectos** tab the same box creates a top-level project instead (PRJ-01). In Archivo it is disabled. A toast says where it went ("Anotado en la Pila"). |
| CARD-02 | If the text contains a link (`http://` or `https://`), the link goes to the card's links and is removed from the text. If the text was only a link, the text becomes the site's name (e.g. `youtube.com`). |
| CARD-03 | Empty text (or only spaces) creates nothing. |

## Moving a card

| Id | Requirement |
| --- | --- |
| CARD-04 | An **Inbox** card has a checkbox to mark it done (CARD-08) and the buttons "Semana", "Pila", "Referencia" and "Descartar". |
| CARD-05 | A **this-week** card (in Hoy or Esta semana) has a checkbox, a day selector and "Volver a la Pila" (which also clears its day and time). |
| CARD-06 | A **Pila** card has a checkbox, a day selector (choosing a day moves it to this week on that day), "Esta semana" (this week, no day) and "Descartar". |
| CARD-07 | A **reference** card has "A la Pila" and "Descartar". A **done or discarded** card (Archivo) has "A la Pila". |
| CARD-08 | Ticking the checkbox marks the card **done**: it leaves the list, and a toast "Hecho · pasó al Archivo" offers "Deshacer" for 6 seconds. "Deshacer" puts the card back exactly as it was: same state, day, time, place in its section and days in stage (CARD-12). |
| CARD-09 | **Nothing is ever deleted** (ADR-0006, Soft delete and audit log): there is no "Borrar". Dropping a card is "Descartar"; a discarded card stays in Archivo and can go back with "A la Pila". |
| CARD-10 | Every move shows a short toast saying where the card went ("Movido a la Pila", "Descartado"). |

## Day of a this-week card

| Id | Requirement |
| --- | --- |
| CARD-11 | The day selector offers the next 7 days, today included, written as "Lunes 8 · hoy", "Martes 9 · mañana", "Miércoles 10"…, plus "Sin día". Choosing a day on an Inbox or Pila card also moves it to this week. "Sin día" keeps the card in this week, under "Cuando pueda". A day that has passed while the card is not done makes it **overdue** (see Hoy in the views spec). Dates follow Argentina time (`America/Argentina/Buenos_Aires`). |

## Days in the current stage

| Id | Requirement |
| --- | --- |
| CARD-12 | Every Inbox, this-week and Pila card shows a small chip with the **whole days it has been in its current state**: "hoy" on the first day, then "1 d", "2 d"… (e.g. a card moved to the Pila on Monday shows "2 d" on Wednesday). Days are counted in Argentina time, from `stateSince`. Reference and Archivo cards do not show it. |
| CARD-13 | `stateSince` changes **only when the state changes** (e.g. Pila → this week). Editing the text, note, links, project, day, time or due date does not reset it, and neither does moving a this-week card to another day. "Deshacer" after marking done restores the previous `stateSince` (CARD-08). |
| CARD-14 | Cards imported from the current artifact start at "hoy" on import day (fresh start; agreed with Joaquin 2026-12-07). |

## Editing

| Id | Requirement |
| --- | --- |
| CARD-15 | Tapping the text of a card edits it in place: Enter or leaving the field saves, Escape cancels. The same for the note; a card without a note shows "+ agregar nota". |
| CARD-16 | "Editar" opens the full editor with: text, note, state, day, time, due date, project (PRJ-06) and links (add a URL with an optional title, or remove one). A card also has "+ link", which opens the editor on the link field. "Guardar" saves everything at once; "Cancelar" discards the changes. |
| CARD-17 | **No silent overwrite** (ADR-0005): if the card changed somewhere else since it was opened (e.g. Claude changed it through the connector), saving is refused, the app says "Esta tarjeta cambió en otro lado" and shows the current version. Nothing is overwritten. |

## Links, search and Claude

| Id | Requirement |
| --- | --- |
| CARD-18 | A card with one link shows that link (its title, or the site's name). A card with two or more shows "N links", which opens the list. Links open in a new tab. |
| CARD-19 | The search box looks through **all** cards, in any state, by text, note, link titles and URLs, and project name, ignoring letter case and accents ("medico" finds "médico"). Results are grouped by state. Clearing the box returns to the open tab. |
| CARD-20 | "Trabajar con Claude" on a card opens a new chat in claude.ai with a prompt that names the card (its id, text, note and links) and asks Claude to use the Libreta connector to update it; the same prompt is copied to the clipboard. |

## Manual order

| Id | Requirement |
| --- | --- |
| CARD-21 | In every section with two or more cards (except search results and Archivo's "Hecho y descartado"), each card has a rail on its right: ▲, a dotted handle and ▼. Dragging the handle (mouse or finger) moves the card inside its section, with a dashed gap showing where it will land; ▲ and ▼ move it one place (also the arrow keys on the focused handle). The new order is saved. A card that enters a section (new, moved or with a new day) goes to the end of it. ▲ is disabled on the first card and ▼ on the last. |

## Time for today

| Id | Requirement |
| --- | --- |
| CARD-22 | In **Hoy**, each of today's cards has a time field ("¿A qué hora lo hacés hoy?"). Cards with a time go first, sorted by time; the rest follow in their manual order (CARD-21). A this-week card with a time shows it as a blue chip outside Hoy too. Changing a card's day clears its time. The full editor also has "Hora". |

## Due date

| Id | Requirement |
| --- | --- |
| CARD-23 | The full editor has "Fecha límite". A card with a due date shows a chip: "vence hoy", "vence mañana", "vence lun 14 dic · 7 d" or "venció hace 2 d"; the chip is red when 3 days or less remain or the date has passed. |
| CARD-24 | When an Inbox, this-week or Pila card is due within the next 7 days (or overdue) and has **no day**, a yellow box at the top of the screen says "Vence en los próximos 7 días · ubicalo en un día" and lists those cards, nearest first, each with its due date and a day selector (choosing a day moves it to this week, as CARD-11). The box disappears when no card needs a day. |

## Rules the server keeps

These hold whoever writes: the app, Claude through the connector, or the import script, so the server enforces
them. The shape of the API (routes, fields, types, limits, status codes) is the contract in `docs/openapi.yaml`
(ADR-0014, API contract in OpenAPI; behaviour rules in the feature specs); these are the rules a schema cannot say.

| Id | Requirement |
| --- | --- |
| CARD-25 | A new card starts in the **Inbox** unless another state is given; it can be created in the Inbox, this week, the Pila or References, **never directly done or discarded**. It starts with version 1, no position, and its days in stage counted from its creation (`stateSince` = `createdAt`). Without an id, the server gives it one. |
| CARD-26 | **Only this week's cards have a day and a time.** Moving a card out of this week clears both ("Volver a la Pila", CARD-05); giving a day or a time to a card that will not be in this week is refused. |
| CARD-27 | **Links in the text** (CARD-02), whoever writes it: every `http://` or `https://` link in the text is taken out of it and added to the links (after the links sent), and extra spaces are collapsed. If nothing is left of the text, it becomes the first link's site name without `www.` (e.g. `youtube.com`). |
| CARD-28 | **A retry never duplicates** (ADR-0007, Idempotent creation with client-generated ids): creating again with the same id and the same text (as stored, after CARD-27) returns the existing card and creates nothing; the same id with a different text is refused, with the existing card. |
| CARD-29 | **Changes carry the version read** (ADR-0005, Optimistic concurrency with an integer `version`): a change touches only the fields sent and adds 1 to the version; a change made with an old version is refused with the current card and changes nothing (CARD-17). |
| CARD-30 | **Days in stage** (CARD-13): changing the state sets `stateSince` to now; any other change keeps it. A change may send `stateSince` itself (a past or present time, never the future), which wins: "Deshacer" uses it to put a card back exactly as it was (CARD-08). |
| CARD-31 | Changing the day clears the time (CARD-22) unless the same change sends a time. Changing the state or the day sends the card to the end of its new section (no position, CARD-21) unless the same change sends a position. |
| CARD-32 | **Every write is audited** (ADR-0006, Soft delete and audit log): each creation or change adds one row to `audit_log` with who wrote (`pwa`, `mcp` or `script`), the operation, the card id and the whole card before (none on creation) and after, committed together with the write (if the audit row fails, the write is undone). A refused write or a repeated creation adds none. |

## Features of the current artifact that are dropped

Decided by Joaquin on 2026-12-07 (kept for the record and for the import):

- Proposals written by /refine-agenda on Inbox cards ("Propuesta → …", "Aceptar", "Aceptar las N propuestas").
- Groups ("lotes") in the Inbox: the Inbox is one list.
- The "supuesto" mark on notes.
- The origin chip ("celu", "web", "pestañas", "pc"): the audit log already records whether the app or Claude wrote.
- "Borrar": replaced by "Descartar" (CARD-09).
- Tags: projects replace them; each current card's project was given by Joaquin.
