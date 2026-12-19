# Spec: Cards (`CARD`)

- Status: Proposed
- Implements: ADR-0005 (Optimistic concurrency with an integer `version`), ADR-0006 (Soft delete and audit log),
  ADR-0007 (Idempotent creation with client-generated ids)
- Related: views (`docs/specs/views.md`), projects (`docs/specs/projects.md`), capture from Android and offline
  (`docs/specs/capture.md`), weekly report (`docs/specs/report.md`), ADR-0015 (Scheduled cards enter the week when read,
  not by a job), ADR-0016 (Recurring cards spawn the next occurrence when done)
- Changed 2026-12-18: CARD-05, CARD-11, CARD-15, CARD-16, CARD-19, CARD-26 (marked); new CARD-33 to CARD-44
- Changed 2026-12-19: CARD-42, CARD-44 (marked; details found while building the server, plan PR 20)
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
| `day` | The date it is planned for, or none. Within the next 7 days the card is in this week; later, it waits in the Pila as **scheduled** (CARD-33) | `dia` + `diaFecha` |
| `time` | Only for cards with a day: the time it is planned for (`HH:MM`), or none | `hora` |
| `dueDate` | Optional due date | `vence` |
| `position` | Its place in a manually ordered section (CARD-21), or none | `orden` |
| `repeat` | How it repeats (CARD-37), or none | new |
| `repeatOf` | For a repetition the server created: the card it was created from (CARD-41), or none | new |
| `createdAt`, `updatedAt`, `version` | Bookkeeping (`version` guards against overwriting, ADR-0005) | `creado`, `actualizado` |

| State | UI name | Meaning | Shown in tab |
| --- | --- | --- | --- |
| `inbox` | Inbox | An idea not refined yet | Inbox |
| `week` | Esta semana | A task for this week, with or without a day | Hoy (today and overdue) or Esta semana |
| `backlog` | Pila | A pending task that is not for this week, maybe scheduled for a later date | Pila |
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
| CARD-05 | A **this-week** card (in Hoy or Esta semana) has a checkbox, a day selector, "Volver a la Pila" (which also clears its day and time) and "Descartar". "Descartar" shows the toast "Descartado" with "Deshacer" for 6 seconds, which puts the card back exactly as it was (as CARD-08). The same buttons show on the card in a project's page (PRJ-11). *(changed 2026-12-18)* |
| CARD-06 | A **Pila** card has a checkbox, a day selector (choosing a day moves it to this week on that day), "Esta semana" (this week, no day) and "Descartar". |
| CARD-07 | A **reference** card has "A la Pila" and "Descartar". A **done or discarded** card (Archivo) has "A la Pila". |
| CARD-08 | Ticking the checkbox marks the card **done**: it leaves the list, and a toast "Hecho · pasó al Archivo" offers "Deshacer" for 6 seconds. "Deshacer" puts the card back exactly as it was: same state, day, time, place in its section and days in stage (CARD-12). |
| CARD-09 | **Nothing is ever deleted** (ADR-0006, Soft delete and audit log): there is no "Borrar". Dropping a card is "Descartar"; a discarded card stays in Archivo and can go back with "A la Pila". |
| CARD-10 | Every move shows a short toast saying where the card went ("Movido a la Pila", "Descartado"). |

## Day of a card

| Id | Requirement |
| --- | --- |
| CARD-11 | The day selector offers the next 7 days, today included, written as "Lunes 8 · hoy", "Martes 9 · mañana", "Miércoles 10"…, then "Otra fecha…" (a calendar for any later date, CARD-33) and "Sin día". Choosing one of the 7 days on an Inbox or Pila card moves it to this week. "Sin día" keeps a this-week card in this week, under "Cuando pueda". A day that has passed while the card is not done makes it **overdue** (see Hoy in the views spec). Dates follow Argentina time (`America/Argentina/Buenos_Aires`). *(changed 2026-12-18)* |

## Days in the current stage

| Id | Requirement |
| --- | --- |
| CARD-12 | Every Inbox, this-week and Pila card shows a small chip with the **whole days it has been in its current state**: "hoy" on the first day, then "1 d", "2 d"… (e.g. a card moved to the Pila on Monday shows "2 d" on Wednesday). Days are counted in Argentina time, from `stateSince`. Reference and Archivo cards do not show it. |
| CARD-13 | `stateSince` changes **only when the state changes** (e.g. Pila → this week). Editing the text, note, links, project, day, time or due date does not reset it, and neither does moving a this-week card to another day. "Deshacer" after marking done restores the previous `stateSince` (CARD-08). |
| CARD-14 | Cards imported from the current artifact start at "hoy" on import day (fresh start; agreed with Joaquin 2026-12-07). |

## Editing

| Id | Requirement |
| --- | --- |
| CARD-15 | Tapping the text of a card edits it in place: Enter or leaving the field saves, Escape cancels. The text is one line. The same for the note, which can have several lines: there **Ctrl+Enter** (and Shift+Enter) inserts a line break and Enter saves; on a touch screen without a keyboard (no Ctrl key), Enter inserts a line break and leaving the field saves. A card without a note shows "+ agregar nota". *(changed 2026-12-18)* |
| CARD-16 | "Editar" opens the full editor with: text, note, state, day (any date, CARD-33), time, due date, repeat (CARD-37), project (PRJ-06) and links (add a URL with an optional title, or remove one). A card also has "+ link", which opens the editor on the link field. "Guardar" saves everything at once; "Cancelar" discards the changes. In the editor's note, Enter inserts a line break and Ctrl+Enter saves. *(changed 2026-12-18)* |
| CARD-17 | **No silent overwrite** (ADR-0005): if the card changed somewhere else since it was opened (e.g. Claude changed it through the connector), saving is refused, the app says "Esta tarjeta cambió en otro lado" and shows the current version. Nothing is overwritten. |

## Links, search and Claude

| Id | Requirement |
| --- | --- |
| CARD-18 | A card with one link shows that link (its title, or the site's name). A card with two or more shows "N links", which opens the list. Links open in a new tab. |
| CARD-19 | The search box looks through **all** cards, in any state, by text, note, link titles and URLs, and project name, ignoring letter case and accents ("medico" finds "médico"). Results are grouped by state. Clearing the box returns to the open tab. In the **Proyectos** tab (and a project's page) the box searches projects instead (PRJ-33). *(changed 2026-12-18)* |
| CARD-20 | "Trabajar con Claude" on a card opens a new chat in claude.ai with a prompt that names the card (its id, text, note and links) and asks Claude to use the Libreta connector to update it; the same prompt is copied to the clipboard. |

## Manual order

| Id | Requirement |
| --- | --- |
| CARD-21 | In every section with two or more cards (except search results and Archivo's "Hecho y descartado"), each card has a rail on its right: ▲, a dotted handle and ▼. Dragging the handle (mouse or finger) moves the card inside its section, with a dashed gap showing where it will land; ▲ and ▼ move it one place (also the arrow keys on the focused handle). The new order is saved. A card that enters a section (new, moved or with a new day) goes to the end of it. ▲ is disabled on the first card and ▼ on the last. |

## Time for today

| Id | Requirement |
| --- | --- |
| CARD-22 | In **Hoy**, each of today's cards has a time field ("¿A qué hora lo hacés hoy?"). Cards with a time go first, sorted by time; the rest follow in their manual order (CARD-21). A card with a time shows it as a blue chip outside Hoy too, scheduled ones included ("para el 15 ene · 10:00"). Changing a card's day clears its time. The full editor also has "Hora". |

## Due date

| Id | Requirement |
| --- | --- |
| CARD-23 | The full editor has "Fecha límite". A card with a due date shows a chip: "vence hoy", "vence mañana", "vence lun 14 dic · 7 d" or "venció hace 2 d"; the chip is red when 3 days or less remain or the date has passed. |
| CARD-24 | When an Inbox, this-week or Pila card is due within the next 7 days (or overdue) and has **no day**, a yellow box at the top of the screen says "Vence en los próximos 7 días · ubicalo en un día" and lists those cards, nearest first, each with its due date and a day selector (choosing a day moves it to this week, as CARD-11). The box disappears when no card needs a day. |

## Dates beyond this week

| Id | Requirement |
| --- | --- |
| CARD-33 | "Otra fecha…" in the day selector (CARD-11) and the editor's "Día" accept **any date** from today on. A card whose day is more than 6 days ahead waits in the **Pila as scheduled**: it shows the chip "para el 15 ene" and is listed under "Programadas" (VIEW-09). Choosing one of the next 7 days moves it to this week, as any card. The due date (CARD-23) stays a separate thing: when it must be done by, not when it is planned. If the chosen day is after the due date, the app warns "Queda después de la fecha límite (vence 10 ene)" and still lets you save. |
| CARD-34 | A scheduled card **moves to this week by itself** when its day comes within the next 7 days: the next time the app opens it is in Esta semana on that day (VIEW-08), with "hoy" days in stage (CARD-12). Nobody has to move it (CARD-35). |
| CARD-35 | **Wherever the Libreta is read** (the app on any device, Claude through the connector), a Pila card whose day is within the next 7 days **is a this-week card** from 00:00 (Argentina time) of the first day it is within them, with its days in stage counted from that moment (CARD-12). This holds without anyone opening the app or moving the card, and it is the same for every reader. How the server achieves it is ADR-0015. |
| CARD-36 | "Volver a la Pila" on a this-week card clears its day (CARD-05), so it is not scheduled; to postpone a card to a later date, choose "Otra fecha…" instead. |

## Repeating cards

| Id | Requirement |
| --- | --- |
| CARD-37 | The full editor has "Repetir": "No se repite", "Cada N días", "Cada N semanas" (on one or more days of the week, e.g. lunes y jueves), "Cada N meses" (on day D of the month, e.g. "todos los 1°") and "Cada año" (on the day's date). N is 1 to 99, so "cada semana" is N = 1. A repeating card needs a day to count from. Choosing a repeat on a card without a day fills the editor's "Día" with the first date the rule gives from today on ("todos los lunes" chosen on a Thursday → next Monday; "todos los 1°" on 18 Dec → 1 Jan), which can be changed before "Guardar". |
| CARD-38 | A repeating card shows the chip "↻ todos los lunes", "↻ cada 2 semanas (lun, jue)", "↻ todos los 1°", "↻ cada 3 días" or "↻ todos los años". |
| CARD-39 | **Marking a repeating card done creates the next one** (ADR-0016, Recurring cards spawn the next occurrence when done): a new card with the same text, note, links, project and repeat, the same time, no due date, whose day is the first date the rule gives **after the done card's day and not before today** (so a late repetition does not pile up overdue copies). Example, "todos los 14": the card for 14 Jan done on 17 Jan → the next is 14 Feb; done on 20 Feb instead → 14 Mar. By CARD-26 it lands in this week or, scheduled, in the Pila. The toast says "Hecho · la próxima: lun 21 dic". |
| CARD-40 | Discarding a repeating card offers two buttons: "Saltear esta" (discards it and creates the next one, as CARD-39) and "Terminar repetición" (discards it and creates nothing). Removing the repeat in the editor stops it too, without discarding. |
| CARD-41 | "Deshacer" after marking a repeating card done (CARD-08) also takes back the next one: the card it created is discarded (never deleted, ADR-0006) unless it was already done or discarded. |

## Rules the server keeps for dates and repeats

| Id | Requirement |
| --- | --- |
| CARD-42 | A `repeat` is `{ every, unit, weekdays?, monthDay? }`: `every` an integer 1–99; `unit` one of `day`, `week`, `month`, `year`; `weekdays` (1 = Monday … 7 = Sunday, at least one, no repeats) only and always with `week`; `monthDay` (1–31) only and always with `month`; a month without that day uses its last day. A card with a repeat must have a day and be in the Inbox, this week or the Pila; anything else is refused. A card that is marked done or discarded no longer repeats (its `repeat` is cleared; the next card carries it, CARD-43), so "Deshacer" sends the repeat back with the rest (CARD-41). *(changed 2026-12-19)* |
| CARD-43 | **The next repetition is created by the server**, in the same transaction as the change that marks the card done or discards it while keeping its repeat (CARD-39, CARD-40), whoever writes (app, Claude or script): its id is derived from the done card's id and day, so a retry never creates two (ADR-0007), and its `repeatOf` is the done card's id. A discard that also clears the repeat creates none. Each created card has its own audit row (CARD-32). |
| CARD-44 | When a repeating card **leaves done or discarded** back to an open state (Deshacer, CARD-41; also after "Saltear esta", CARD-40), the server discards, in the same transaction, the open card whose `repeatOf` is that card's id (if any), with its own audit row. Marking it done again brings that same card back (its id is the same, CARD-43), never a second one. *(changed 2026-12-19)* |

## Rules the server keeps

These hold whoever writes: the app, Claude through the connector, or the import script, so the server enforces
them. The shape of the API (routes, fields, types, limits, status codes) is the contract in `docs/openapi.yaml`
(ADR-0014, API contract in OpenAPI; behaviour rules in the feature specs); these are the rules a schema cannot say.

| Id | Requirement |
| --- | --- |
| CARD-25 | A new card starts in the **Inbox** unless another state is given; it can be created in the Inbox, this week, the Pila or References, **never directly done or discarded**. It starts with version 1, no position, and its days in stage counted from its creation (`stateSince` = `createdAt`). Without an id, the server gives it one. |
| CARD-26 | **The day decides between this week and the Pila** (CARD-33): when a change or a creation leaves an Inbox, this-week or Pila card with a day, the card is in this week if the day is today or within the next 6 days (or has passed), and in the Pila (scheduled) if it is later. **A time needs a day**: a card can have a time only while it has a day, in this week or scheduled in the Pila; clearing the day clears the time. "Volver a la Pila" clears the day and the time (CARD-05). A reference, done or discarded card has no day; giving it one, or giving a time to a card without a day, is refused. *(changed 2026-12-18)* |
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
