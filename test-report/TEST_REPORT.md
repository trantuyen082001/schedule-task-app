# Test Report

Môi trường: Node v22.23.5, SQLite (better-sqlite3), chạy bằng `npm test` (node:test).

## Kết quả tổng hợp

```
# tests 19
# suites 0
# pass 19
# fail 0
# cancelled 0
# skipped 0
# duration_ms 648.538817
```

## Chi tiết từng test

```
ok 1 - health and readiness endpoints
ok 2 - POST /api/schedules creates a task (201) with correlation id
ok 3 - push with the same Idempotency-Key never creates a duplicate
ok 4 - invalid request returns the standard error body and keeps the client correlation id
ok 5 - scheduler executes due tasks of every type and records run history
ok 6 - FILE_IMPORT reports per-file success and failure counts
ok 7 - non-retriable failure goes straight to FAILED without retrying
ok 8 - transient failure becomes RETRYING with backoff, then FAILED after max attempts
ok 9 - cancel, pause and resume follow the allowed transitions
ok 10 - recurring (cron) task gets a future next run and stays PENDING after each run
ok 11 - unknown id returns 404 and list endpoint supports status filter
ok 12 - renders nested placeholders and keeps value types
ok 13 - reports missing placeholders
ok 14 - accepts a one-time EMAIL task and normalizes scheduleAt to UTC ISO
ok 15 - rejects scheduleAt and cronExpr used together
ok 16 - rejects an invalid cron expression
ok 17 - rejects path traversal and absolute paths in FILE_READ
ok 18 - rejects EMAIL with invalid recipients
ok 19 - uses the Idempotency-Key header when the body has no idempotencyKey
```

## Log thực tế khi chạy server thật (rút gọn)

Log sinh ra khi chạy `node src/index.js` và gọi API bằng curl. Mỗi dòng có correlationId: request API dùng `<uuid>`, job nền dùng `run-<uuid>`.

```json
{"ts":"2026-12-10T03:14:59.510Z","level":"info","message":"schedule created","correlationId":"a872bcf8-d36e-48dd-bbb5-b520e783c24c","scheduleId":"e4fe5e45-cd98-4479-80b0-4ed835202175","type":"FORM_FILL","source":"api"}
{"ts":"2026-12-10T03:14:59.552Z","level":"info","message":"schedule created","correlationId":"94dfb5cc-560f-433c-9035-0f63f3069558","scheduleId":"b30ade34-b657-484f-b817-c436204399e5","type":"FILE_READ","source":"external"}
{"ts":"2026-12-10T03:14:59.552Z","level":"info","message":"push processed","correlationId":"94dfb5cc-560f-433c-9035-0f63f3069558","total":1,"queued":1,"duplicates":0,"rejected":0}
{"ts":"2026-12-10T03:14:59.560Z","level":"info","message":"push processed","correlationId":"30454a7b-480e-477d-bf72-f102ff52197c","total":1,"queued":0,"duplicates":1,"rejected":0}
{"ts":"2026-12-10T03:14:59.633Z","level":"info","message":"task started","correlationId":"run-9f7b3ce9-69ce-4979-9772-9e7ba0d6fea3","scheduleId":"e4fe5e45-cd98-4479-80b0-4ed835202175","type":"FORM_FILL","attempt":1,"maxAttempts":3}
{"ts":"2026-12-10T03:14:59.633Z","level":"info","message":"task started","correlationId":"run-7d478e6d-0903-4d9c-8d71-b0a3f6000579","scheduleId":"b30ade34-b657-484f-b817-c436204399e5","type":"FILE_READ","attempt":1,"maxAttempts":3}
```

