# Spec: Cards (`CARD`)

- Status: Proposed
- Implements: ADR-0005 (Optimistic concurrency with an integer `version`), ADR-0006 (Soft delete and audit log),
  ADR-0007 (Idempotent creation with client-generated ids)
- Related: views (`docs/specs/views.md`), projects (`docs/specs/projects.md`), capture from Android and offline
  (`docs/specs/capture.md`)
- Tests: written in the implementation PRs, recorded in `docs/tests/cards.md`

The Libreta holds **cards**. A card is anything Joaquin writes down: an idea to refine later, a task, or a
reference to keep. Ideas live in the Inbox; once refined they become tasks (this week or the Pila) or references.

UI words are in Spanish (ADR-0010, English for code, API and database; Spanish for the UI); this spec quotes them
in quotes, e.g. "Anotar".

## What a card has

| Field | Meaning | In the current artifact |
| --- | --- | --- |
| `text` | What it is, one line (required, 1–500 characters) | `texto` |
| `note` | Optional longer text: context, why, details (up to 5000 characters) | `nota` |
| `links` | List of links, each with a URL and an optional title | `url` + `links`, merged |
| `tags` | Free labels for cross-cutting topics (e.g. "Investigación") | `grupo` / `grupos` |
| `projectId` | The project it belongs to, or none (see the projects spec) | new |
| `state` | Where it is: see the table below | `estado` |
| `day` | Only for this week's cards: the date it is planned for, or none | `dia` + `diaFecha` |
| `stateSince` | When the card entered its current state | new |
| `doneAt` | The date it was marked done | `hechoEn` |
| `createdAt`, `updatedAt`, `version` | Bookkeeping (`version` guards against overwriting, ADR-0005) | `creado`, `actualizado` |

| State | UI name | Meaning | Shown in tab |
| --- | --- | --- | --- |
| `inbox` | Inbox | An idea not refined yet | Inbox |
| `week` | Esta semana | A task for this week, with or without a day | Hoy (today and overdue) or Esta semana |
| `backlog` | Pila | A pending task that is not for this week | Pila |
| `reference` | Referencia | Something to keep, not to do | Archivo |
| `done` | Hecho | A finished task | Archivo |
| `discarded` | Descartado | Dropped. Never deleted: it stays in Archivo and in the database | Archivo |

## Writing something down

| Id | Requirement |
| --- | --- |
| CARD-01 | The box at the top ("Anotá…" + "Anotar") creates a card where the open tab says: Inbox tab → Inbox; Esta semana → this week with no day; Pila → Pila; Hoy → this week with today as its day. In the Archivo and Proyectos tabs the box is disabled. A toast says where it went ("Anotado en la Pila"). |
| CARD-02 | If the text contains a link (`http://` or `https://`), the link goes to the card's links and is removed from the text. If the text was only a link, the text becomes the site's name (e.g. `youtube.com`). |
| CARD-03 | Empty text (or only spaces) creates nothing. |

## Moving a card

| Id | Requirement |
| --- | --- |
| CARD-04 | An **Inbox** card has the buttons "Semana", "Pila", "Referencia" and "Descartar". |
| CARD-05 | A **this-week** card (in Hoy or Esta semana) has a day selector and "Volver a la Pila" (which also clears its day). |
| CARD-06 | A **Pila** card has a day selector (choosing a day moves it to this week on that day), "Esta semana" (this week, no day) and "Descartar". |
| CARD-07 | An **Archivo** card (reference, done or discarded) has "A la Pila". |
| CARD-08 | This-week and Pila cards have a checkbox. Ticking it marks the card **done** (`doneAt` = today), it leaves the list, and a toast "Hecho · pasó al Archivo" offers "Deshacer" for 6 seconds. "Deshacer" puts the card back exactly as it was: same state, day and days in stage (CARD-12). |
| CARD-09 | **Nothing is ever deleted** (ADR-0006, Soft delete and audit log): there is no "Borrar". Dropping a card is "Descartar"; a discarded card stays in Archivo and can go back with "A la Pila". |
| CARD-10 | Every move shows a short toast saying where the card went ("Movido a la Pila", "Descartado"). |

## Day of a this-week card

| Id | Requirement |
| --- | --- |
| CARD-11 | The day selector offers the next 7 days, today included, written as "Lunes 8 · hoy", "Martes 9 · mañana", "Miércoles 10"…, plus "Sin día". Choosing a day on an Inbox or Pila card also moves it to this week. "Sin día" keeps the card in this week, under "Cuando pueda". A day that has passed while the card is not done makes it **overdue** (see Hoy in the views spec). Dates follow Argentina time (`America/Argentina/Buenos_Aires`). |

## Days in the current stage (new)

| Id | Requirement |
| --- | --- |
| CARD-12 | Every Inbox, this-week and Pila card shows a small chip with the **whole days it has been in its current state**: "hoy" on the first day, then "1 d", "2 d"… (e.g. a card moved to the Pila on Monday shows "2 d" on Wednesday). Days are counted in Argentina time, from `stateSince`. Archivo cards do not show it. |
| CARD-13 | `stateSince` changes **only when the state changes** (e.g. Pila → this week). Editing the text, note, links, tags, project or the day does not reset it, and neither does moving a this-week card to another day. "Deshacer" after marking done restores the previous `stateSince` (CARD-08). |
| CARD-14 | Cards imported from the current artifact start at "hoy" on import day (fresh start; agreed with Joaquin 2026-12-07). |

## Editing

| Id | Requirement |
| --- | --- |
| CARD-15 | Tapping the text of a card edits it in place: Enter or leaving the field saves, Escape cancels. The same for the note; a card without a note shows "+ agregar nota". |
| CARD-16 | "Editar" opens the full editor with: text, note, state, day, project (see the projects spec), tags (tick existing ones or type a new one) and links (add a URL with an optional title, or remove one). "Guardar" saves everything at once; "Cancelar" discards the changes. |
| CARD-17 | **No silent overwrite** (ADR-0005): if the card changed somewhere else since it was opened (e.g. Claude changed it through the connector), saving is refused, the app says "Esta tarjeta cambió en otro lado" and shows the current version. Nothing is overwritten. |

## Tags and links

| Id | Requirement |
| --- | --- |
| CARD-18 | Tags show as small grey chips on the card. The editor offers every tag that some card uses, alphabetically. A tag no card uses anymore disappears from that list. Colour is reserved for projects (see open decision D9). |
| CARD-19 | A card with one link shows that link (its title, or the site's name). A card with two or more shows "N links", which opens the list. Links open in a new tab. |

## Search and Claude

| Id | Requirement |
| --- | --- |
| CARD-20 | The search box looks through **all** cards, in any state, by text, note, tags, link titles and URLs, and project name, ignoring letter case and accents ("medico" finds "médico"). Results are grouped by state. Clearing the box returns to the open tab. |
| CARD-21 | "Trabajar con Claude" on a card opens a new chat in claude.ai with a prompt that names the card (its id, text, note and links) and asks Claude to use the Libreta connector to update it; the same prompt is copied to the clipboard. |

## Open decisions: features of the current Libreta

Joaquin decides each one in the review; this section is then replaced by the decisions. Usage counted on the 185
cards of the artifact on 2026-12-07.

| # | Feature today | What it looks like and does | Used on | Proposal |
| --- | --- | --- | --- | --- |
| D1 | **Manual order** | Each card has a vertical rail on its right (▲, a dotted handle, ▼). You drag the handle, or tap ▲▼, to move the card up or down inside its section; that order is saved. | 5 cards | **Drop.** Sections show oldest first. If you miss it, keep only ▲▼ (dragging is the hardest part to rebuild and test) |
| D2 | **Time for today** | In Hoy each card has a clock field ("¿A qué hora lo hacés hoy?"). Cards with a time go first, sorted by time, and the time shows as a blue chip. | 3 cards | **Drop** |
| D3 | **Due date** | "Fecha límite" in the editor. A card with a due date shows a chip "vence en 5 d" (red when 3 days or less). When it is 7 days away and has no day, a yellow box at the top says "Vence en los próximos 7 días · ubicalo en un día" with a day selector. The Pila has its own section "Con fecha límite". | 1 card | **Drop** for now; easy to add later if turnos and trámites need it |
| D4 | **Proposals from /refine-agenda** | /refine-agenda wrote a suggestion on Inbox cards: a blue box "Propuesta → Pila · Martes" with a reason, plus "Aceptar", and "Aceptar las N propuestas" for a whole group. | 0 cards (skill unused) | **Drop** |
| D5 | **Groups (lotes) in the Inbox** | The Inbox is split under headings such as "Pestañas del 15-10" or "Sueltos": cards that /dump loaded together. | 2 old groups from /dump | **Drop**: the Inbox is one list |
| D6 | **"Supuesto" mark** | A small "SUPUESTO" before a note means Claude guessed that note; editing it removes the mark. | 22 cards (old) | **Drop** |
| D7 | **Origin chip** | A dashed chip saying where the card was written: "celu", "web", "pestañas", "pc". | all | **Drop**: the audit log already records whether the app or Claude wrote it |
| D8 | **"Borrar"** | Deletes a card for good after a second tap. | — | **Drop**, replaced by "Descartar" (CARD-09). Already a rule of every system (ADR-0006) |
| D9 | **Tag colours** | "Vecino Tech", "Búsqueda laboral" and "Investigación" have fixed colours; other tags are grey. | 25 cards | **Grey tags**: colour now means project. On import, a tag with the same name as a project ("Blog", "Vecino Tech", "Búsqueda laboral") is removed from the card, since the project replaces it |
