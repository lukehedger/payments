# Payments Domain

Payments collects the money for storefront orders by card or by bank transfer. It follows each payment from initiation to settlement with the acquirer, plus any refunds. The model is an event stream per payment because the order and finance services depend on every step of that history. Each step is an event they can trust and replay.

The code is the source of truth. Where this document and the code disagree, this document is stale and must be fixed. The authoritative definitions live in `core/payment.ts`.

If a feature cannot be expressed within the model, change the model deliberately and update this document in the same change.

Every name in backticks in the command, event, transition, status and invariant tables must match `core/vocabulary.ts` exactly. The domain drift fitness function fails when a name exists on one side only.

---

## 1. What the domain is

Payments owns whether the money for an order has moved, how much has moved and where it is in its journey. It owns the lifecycle of each payment through authorisation, capture, settlement and refund.

Payments leaves these to other systems:

- **The order service** decides what was bought and how much is owed. It tells Payments the amount.
- **The finance service** owns the ledger, accounting and reconciliation. It consumes payment events.
- **The acquirer** holds card data and issues card tokens. It also screens for fraud and runs 3-D Secure.

The central boundary: the order service decides what to charge. Payments decides only whether the money moved.

### Ubiquitous language

Use these terms exactly. Do not introduce synonyms.

- **Payment** - one attempt to collect one amount for one order by one payment method.
- **Order** - the record in the order service that a payment pays for. Payments knows it only by its order id.
- **Payment method** - `card` or `bank_transfer`.
- **Amount** - the money the order service asks Payments to collect. It is an integer in minor units with an ISO 4217 currency.
- **Acquirer** - the third party that authorises, captures, settles and refunds card payments. It also receives bank transfers for the merchant.
- **Card token** - the opaque reference to a card that the acquirer vault issues. It is never a card number.
- **Authorisation** - the acquirer reserving the amount on the card.
- **Authorised amount** - the amount the acquirer reserved.
- **Capture** - taking the reserved card funds.
- **Captured amount** - the money the payment has collected, by a card capture or by bank transfer funds received.
- **Transfer reference** - the reference Payments issues for a bank transfer. The customer quotes it so the funds match the payment.
- **Funds received** - the acquirer reporting that the bank transfer arrived.
- **Settlement** - the acquirer paying the captured funds into the merchant account.
- **Refund** - returning part or all of the captured amount. Each refund has its own refund id and status.
- **Refunded amount** - the sum of the confirmed refunds.
- **Expiry** - the deadline after which an uncaptured payment lapses.
- **Idempotency key** - the key that identifies a repeated command.

---

## 2. The data model

### 2.1 The payment

A payment is an immutable context record plus an append-only stream of events. `payment_initiated` carries the context and opens the stream. Every later event records one step of the payment. The current state is the projection of the whole stream through `evolve`. Nothing stores or mutates the state in place.

### 2.2 State

```ts
type PaymentState = {
  context: PaymentContext; // The immutable context of section 2.3.
  status: PaymentStatus;
  authorisedAmount: number; // Money. Minor units.
  capturedAmount: number; // Money. Minor units.
  refunds: readonly Refund[];
  acquirerReference: string | undefined;
  declineReason: string | undefined;
  captureFailureReason: string | undefined;
};

type Refund = {
  refundId: string;
  amount: number; // Money. Minor units.
  status: 'requested' | 'confirmed' | 'failed';
  failureReason: string | undefined;
};
```

The money fields are `authorisedAmount`, `capturedAmount` and the amount of each refund. Each one changes on specific events only:

- `authorisation_confirmed` sets `authorisedAmount`.
- `capture_confirmed` and `funds_received` set `capturedAmount`.
- `refund_requested`, `refund_confirmed` and `refund_failed` change the refunds.

The refunded amount (the sum of the confirmed refunds) and the pending refund amount (the sum of the requested refunds) are derived. The state never stores them.

A refund is a record of one operation on the payment, with its own status. `refund_requested` adds it as `requested`. `refund_confirmed` resolves it to `confirmed`. `refund_failed` resolves it to `failed`, which releases its amount for another refund.

The acquirer codes in `declineReason` and `captureFailureReason` explain a failure. No decision depends on them.

### 2.3 Immutable context

`initiate_payment` fixes these facts. `payment_initiated` carries them and nothing changes them afterwards:

- `paymentId`
- `orderId`
- `amount` and `currency`
- `method`: `card` or `bank_transfer`
- `cardToken` for a card, or `transferReference` for a bank transfer
- `initiatedAt`
- `expiresAt`: 7 days after `initiatedAt` for a card, 14 days for a bank transfer

The shell generates the payment id and the transfer reference. It computes both times from its clock.

### 2.4 Idempotency

Every command carries an idempotency key:

| Source                | Idempotency key              |
| --------------------- | ---------------------------- |
| API command           | The `Idempotency-Key` header |
| Acquirer notification | The notification id          |
| Durable function      | The execution id             |

The gate stores the key on each event it appends. When the stream already holds the key, the gate appends nothing and returns the current state.

Initiation has no stream yet. The binding of the gate first writes an idempotency record with a put-if-absent and a 24-hour TTL. The record maps the key to the payment id and a hash of the request:

- A repeat with the same request returns the existing payment.
- A repeat with a different request is a conflict.
- If the append fails after the binding writes the record, the retry finds the record and initiates the same payment id.

### 2.5 Persistence

| Key | Format                          |
| --- | ------------------------------- |
| PK  | `PAYMENT#{paymentId}`           |
| SK  | `EVENT#{sequence}`, zero-padded |

The store serves two secondary access patterns:

| Access pattern                      | Served by                                                              |
| ----------------------------------- | ---------------------------------------------------------------------- |
| The payments of an order            | GSI1 on the context: `ORDER#{orderId}`, sorted by `initiatedAt`        |
| The payment of a transfer reference | A lookup item `TRANSFER#{transferReference}`, written with the context |

A card notification carries the payment id as its merchant reference, so it needs no index. A durable timer per payment runs the expiry, so no index scans for expiring payments. A new access pattern goes behind the store interface.

### 2.6 Data that is not domain state

The idempotency records for initiation sit beside the domain, under `IDEMPOTENCY#{key}`. They map a repeated request to its payment id and expire after 24 hours. No decision depends on them.

---

## 3. The engine

```
Command ──▶ Decider ──▶ Event(s) ──▶ Evolve ──▶ State
```

### 3.1 Commands and events

A command is an imperative verb in snake_case. An event is the same step in the past tense. An operation that calls the acquirer follows the phases request, confirm and fail. `request_capture` records the intent. The result of the acquirer arrives later as `confirm_capture` or `fail_capture`. Authorisation has no request command, because `initiate_payment` for a card is the request.

| Command                  | Event                     |
| ------------------------ | ------------------------- |
| `initiate_payment`       | `payment_initiated`       |
| `confirm_authorisation`  | `authorisation_confirmed` |
| `decline_authorisation`  | `authorisation_declined`  |
| `request_capture`        | `capture_requested`       |
| `confirm_capture`        | `capture_confirmed`       |
| `fail_capture`           | `capture_failed`          |
| `confirm_funds_received` | `funds_received`          |
| `confirm_settlement`     | `settlement_confirmed`    |
| `cancel_payment`         | `payment_cancelled`       |
| `expire_payment`         | `payment_expired`         |
| `request_refund`         | `refund_requested`        |
| `confirm_refund`         | `refund_confirmed`        |
| `fail_refund`            | `refund_failed`           |

| From                           | Command                  | To                                                             |
| ------------------------------ | ------------------------ | -------------------------------------------------------------- |
| (none)                         | `initiate_payment`       | `authorising` for a card, `awaiting_funds` for a bank transfer |
| `authorising`                  | `confirm_authorisation`  | `authorised`                                                   |
| `authorising`                  | `decline_authorisation`  | `declined`                                                     |
| `authorised`                   | `request_capture`        | `capturing`                                                    |
| `capturing`                    | `confirm_capture`        | `captured`                                                     |
| `capturing`                    | `fail_capture`           | `authorised`                                                   |
| `awaiting_funds`               | `confirm_funds_received` | `captured`                                                     |
| `captured`                     | `confirm_settlement`     | `settled`                                                      |
| `authorised`, `awaiting_funds` | `cancel_payment`         | `cancelled`                                                    |
| `authorised`, `awaiting_funds` | `expire_payment`         | `expired`                                                      |
| `captured`, `settled`          | `request_refund`         | Unchanged                                                      |
| `captured`, `settled`          | `confirm_refund`         | Unchanged                                                      |
| `captured`, `settled`          | `fail_refund`            | Unchanged                                                      |

### 3.2 Creation

`initiate_payment` creates the payment. It is the only command the decider accepts on an empty stream. The decider rejects it on any other stream. It carries the whole immutable context, which `payment_initiated` records. Every later command carries only the payment id, its own facts and the time.

### 3.3 Decider

```ts
const decide = (state: PaymentState | undefined, command: PaymentCommand): Decision<PaymentEvent>;
```

The decider checks the current status against the transition table. It then checks the amounts in the command against the invariants:

- `confirm_authorisation` must not exceed the amount.
- `request_capture` and `confirm_capture` must not exceed the authorised amount.
- `confirm_funds_received` must carry exactly the amount.
- `request_refund` must fit within the captured amount less the confirmed and requested refunds.
- `confirm_refund` and `fail_refund` must name a refund that is `requested`.
- `expire_payment` must arrive at or after `expiresAt`.

The decider rejects any command it cannot approve with a code and a named reason, such as `'Capture failed: amount exceeds authorised amount'`. The code is the invariant the command would break. A rejection that protects no invariant has its own code: `transition-not-allowed` for a status outside the transition table, `refund-not-requested` and `expiry-not-reached`. A rejection appends nothing. A funds-received notification with the wrong amount is a rejection. Its outcome on the wide event raises an alarm. Finance resolves the transfer by hand.

### 3.4 Evolve

```ts
const evolve = (state: PaymentState | undefined, event: PaymentEvent): PaymentState;
```

- `payment_initiated` builds the first state from the context.
- Each other event moves the status as the transition table shows.
- `authorisation_confirmed` sets `authorisedAmount` and `acquirerReference`.
- `capture_confirmed` and `funds_received` set `capturedAmount`.
- `authorisation_declined` and `capture_failed` record the acquirer code.
- The refund events add or resolve a refund.

`evolve` asserts the invariants on the state it builds, so every path to a state checks them.

---

## 4. Lifecycle statuses

```
authorising ──▶ authorised ──▶ capturing ──▶ captured ──▶ settled
     │              │  ▲            │            ▲
     ▼              │  └────────────┘            │
  declined          │                            │
awaiting_funds ─────┼────────────────────────────┘
     │              │
     └──────────────┴──▶ cancelled, expired
```

| Status           | Meaning                                                              |
| ---------------- | -------------------------------------------------------------------- |
| `authorising`    | The card payment waits for the authorisation result of the acquirer. |
| `awaiting_funds` | The bank transfer waits for the customer to send the funds.          |
| `authorised`     | The acquirer reserved the authorised amount on the card.             |
| `capturing`      | The capture waits for the result of the acquirer.                    |
| `captured`       | The payment collected the captured amount. Settlement is pending.    |
| `settled`        | The acquirer paid the captured amount into the merchant account.     |
| `declined`       | The acquirer declined the authorisation.                             |
| `cancelled`      | The order service cancelled the payment before capture.              |
| `expired`        | The payment reached its expiry before capture.                       |

`declined`, `cancelled` and `expired` are terminal. `settled` ends the journey of the money but still takes refunds. A failed capture returns the payment to `authorised`, so the order service can request the capture again.

Refunds never change the status. A fully refunded payment is a `captured` or `settled` payment whose refunded amount equals its captured amount.

---

## 5. Invariants

| Invariant                    | Meaning                                                                                                        |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `amount-positive`            | The amount is a positive integer in minor units.                                                               |
| `captured-within-authorised` | A card payment never captures more than its authorised amount. The authorised amount never exceeds the amount. |
| `funds-match-amount`         | A bank transfer captures exactly its amount.                                                                   |
| `refunds-within-captured`    | The confirmed and requested refunds together never exceed the captured amount.                                 |
| `refund-requires-capture`    | A payment holds a refund only once it is `captured` or `settled`.                                              |
| `terminal-is-final`          | No event follows `declined`, `cancelled` or `expired`.                                                         |

`core/vocabulary.ts` declares each invariant name. The core asserts each one where it builds a state. A property in `core/tests/` holds it for every generated command history. Only the core enforces them.

No invariant spans entities. Every invariant holds inside one payment. An order may hold several payments, such as a retry after a decline. Whether an order is paid at most once is a rule of the order service.

---

## 6. External systems

The acquirer is the only external system.

No decision reads an external fact first. The order service passes the amount and the card token in `initiate_payment`. The shell passes the time.

After a decision, a durable function calls the acquirer:

| Event                                     | Acquirer call |
| ----------------------------------------- | ------------- |
| `payment_initiated` for a card            | Authorise     |
| `capture_requested`                       | Capture       |
| `payment_cancelled` on an authorised card | Void          |
| `refund_requested`                        | Refund        |

Each call passes the payment id or the refund id as the idempotency key of the acquirer. The durable function sends the result back as a command.

The acquirer also sends HMAC-signed notifications for authorisation results, funds received, settlements and refund results. The binding resolves a card notification by its merchant reference, which is the payment id. It resolves a funds-received notification through `TRANSFER#{transferReference}`. It then sends the notification as a command on the same path as every other write.

---

## 7. Contracts with the outside

| Contract                     | Owner    | Consumers                      |
| ---------------------------- | -------- | ------------------------------ |
| REST API schemas             | Payments | Order service, finance service |
| Published payment events     | Payments | Order service, finance service |
| Acquirer notification schema | Acquirer | Payments                       |

`packages/schema/` defines the REST API schemas and the published events.

Payments publishes these events on EventBridge:

| Published event      | Follows                               |
| -------------------- | ------------------------------------- |
| `payment.authorised` | `authorisation_confirmed`             |
| `payment.declined`   | `authorisation_declined`              |
| `payment.captured`   | `capture_confirmed`, `funds_received` |
| `payment.settled`    | `settlement_confirmed`                |
| `payment.cancelled`  | `payment_cancelled`                   |
| `payment.expired`    | `payment_expired`                     |
| `refund.confirmed`   | `refund_confirmed`                    |
| `refund.failed`      | `refund_failed`                       |

Each published event carries the payment id, the order id, the amounts and a schema version.

The shared identifiers are the payment id and the refund id (Payments generates both), the order id (the order service owns it and Payments treats it as opaque) and the transfer reference.

Every contract changes additively. A new optional field ships in place. A breaking change ships as a new version of the detail type. Both versions publish until every consumer has moved.

---

## 8. Checklist for a new feature

- [ ] Does every new command, event, status and invariant appear in this document and in `core/vocabulary.ts`?
- [ ] Does every state change go through the decider and `evolve`, with no state stored in place?
- [ ] Does every new command carry an idempotency key?
- [ ] Does every money field change only on the events that section 2.2 names?
- [ ] Does each new invariant have an assertion and a property that runs?
- [ ] Does every new access pattern sit behind the store interface, with its index listed in section 2.5?
- [ ] Does every acquirer call run in a durable function after the decision, with an idempotency key?
- [ ] Does every inbound notification become a command on the same path as every other write?
- [ ] Is every change to a published contract additive or a new version?
- [ ] Does the change keep card numbers and customer PII out of Payments?
