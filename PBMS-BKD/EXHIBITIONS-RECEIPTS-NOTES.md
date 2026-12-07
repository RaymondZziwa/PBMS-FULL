# Receipt numbers and the new Exhibitions module (December 2026)

## Deploy

1. Backend (PBMS-BKD):
   ```bash
   git pull
   npx prisma migrate deploy      # runs 20261207090000_receipts_exhibitions
   npx prisma generate
   npm run build && pm2 restart <app>
   ```
   The migration numbers every existing sale too (per year, oldest first), so old
   receipts can be looked up. It needs MySQL 8+ or MariaDB 10.2+ (ROW_NUMBER).
2. Frontend (PBMS-NEW-FTD) and Monk Club app (MONK-CLUB): build and deploy as usual.

## Receipt numbers

Every sale gets a unique number, taken in the same database transaction as the sale
(table `receipt_sequences`, one counter per series and year), so two tills can never
get the same number and a failed sale gives its number back.

| Series | Where | Column |
| --- | --- | --- |
| `RCP-2026-000123` | Shop POS | `sales.receiptNumber` |
| `MSG-2026-000123` | Massage / services POS | `massage_sales.receiptNumber` |
| `EXR-2026-000123` | Exhibition POS | `exhibition_sales.receiptNumber` |
| `MCR-2026-000123` | Monk Shop (Monk Club orders) | `club_orders.receiptNumber` |

- Printed at the top of every receipt ("Receipt No.").
- Look-up from any till: `GET /api/receipts/:number` and the new page **Sales → Receipts**
  (find, view, print a copy marked COPY).
- Shop POS also has `GET /api/sales/receipt/:receiptNumber`.
- Monk Club: shown on the order confirmation, in My orders (with a printable receipt),
  in the payment-received email, and on the staff Club orders page (search by it, print it).
- Mobile money POS sales get their number when the sale is created (pending); a
  failed payment keeps its number, marked failed on the look-up page.

## Exhibitions module (rebuilt)

Every exhibition now has:

- **A status**: Planned → Open → Closed. Only open exhibitions can sell. Closing
  returns the leftover stock to a main store (or leaves it, if chosen). Administrators
  can reopen. Exhibitions with sales can't be deleted, only closed.
- **Its own store**, managed independently:
  - *Move stock in* from a main store: the main store's stock goes down (logged in
    the main store's history as "To exhibition: …") and the exhibition store's goes up.
  - *Return stock* to a main store (some lines, or everything).
  - *Stock count* (only changed lines saved, difference logged), *Write off*
    (damaged, lost, samples; reason required).
  - *Exhibition prices*: a price per item for this exhibition, or the normal price.
  - Per item: received, sold, returned, written off, at the stand, value.
  - *Stand team*: only listed staff can sell / move stock (empty list = anyone with
    the Exhibitions module). Administrators always can.
  - Full stock history with the quantity left after each change.
- **A modern till** (`/exhibitions/pos`): sells only from the exhibition's store, at
  exhibition prices worked out on the server, walk-in customers allowed, paid in full /
  part / on credit (credit needs a named customer), split across cash, MTN, Airtel and
  card, change calculator for cash, numbered receipt printed automatically, "Last receipt"
  reprint, cart kept per exhibition.
- **Sales**: list by receipt number, take later payments for credit sales, void a sale
  (stock goes back; the seller can void their own sale for 30 minutes, administrators any time).
- **Expenses**: always attached to an exhibition; category, paid to, paid with,
  reference; budget used / left.
- **Overview**: sales, collected, owed, expenses, sales less expenses, cash in hand,
  stock value, sales target and budget progress, sales and expenses per day, best
  sellers, payment methods, sales per person, expenses by category.

### API (all under `/api/exhibitions`, permission `access_exhibition_module`)

| Method | Path | What |
| --- | --- | --- |
| GET | `/` | List with stats (`?status=&search=`) |
| GET | `/fetch-all` | Plain list (report filters) |
| POST | `/` | Create (also creates its store) |
| GET / PATCH / DELETE | `/:id` | Overview / edit / delete |
| POST | `/:id/open`, `/:id/close` | Open, close (`returnStock`, `toStoreId`, `keepStock`) |
| GET / PATCH | `/:id/store` | Store and stock / name, team, main store |
| POST | `/:id/store/transfer-in`, `/return`, `/count`, `/write-off`, `/prices` | Stock changes |
| GET | `/:id/store/movements` | Stock history |
| GET | `/main-stores/:storeId/stock` | A main store's stock (to pick from) |
| GET | `/pos/mine` | Open exhibitions this person can sell at |
| GET | `/:id/pos` | Till catalogue |
| GET / POST | `/:id/sales` | Sales list / sell |
| GET | `/sales/:saleId` | One sale |
| POST | `/sales/:saleId/payments`, `/sales/:saleId/void` | Later payment, void |
| GET / POST | `/:id/expenses` | Expenses |
| PATCH / DELETE | `/expenses/:expenseId` | Edit / delete expense |

The old endpoints (`/api/exhibition-sales`, `/api/exhibition-expenses`,
`/api/expo-stock-movement`, `/api/exhibition-stores`) are gone; the old screens that
used them are replaced. Voided exhibition sales are left out of the exhibition reports.
