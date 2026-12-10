# Kiến trúc Schedule Task Application

## 1. Mục tiêu và phạm vi

Hệ thống nhận yêu cầu tạo task (qua API hoặc push từ hệ thống ngoài), lưu vào DB, và chạy đúng thời điểm với các đảm bảo: không chạy trùng, không tạo trùng khi client gửi lại, retry khi lỗi tạm thời, có log và lịch sử chạy để truy vết. Phù hợp quy mô automation nội bộ một team; triển khai một tiến trình, lưu trữ SQLite.

## 2. Sơ đồ thành phần

```
                 ┌──────────────────────────── Schedule App (1 process) ───────────────────────────┐
 Client / UI ──► │  Routes (HTTP)  ──►  ScheduleService  ──►  ScheduleRepository ──►  SQLite (WAL) │
 External  ───►  │  /api/schedules       validation,           SQL, claim (CAS),                  │
 system (push)   │  /push, /health       idempotency,          run history                        │
                 │                       state transitions            ▲                            │
                 │                                                    │ claimDue / update         │
                 │                       Scheduler (poll loop) ───────┘                            │
                 │                         │  concurrency limit, timeout, retry/backoff           │
                 │                         ▼                                                      │
                 │                       Handlers: FILE_READ | FILE_IMPORT | FORM_FILL | EMAIL    │
                 │                         │                          │                           │
                 │                       Local FS (FILE_BASE_DIR)   Mailer (SMTP / dry-run)       │
                 └─────────────────────────────────────────────────────────────────────────────────┘
```

Các tầng chỉ gọi xuống dưới: Route → Service → Repository. Handler không biết DB; Scheduler chỉ biết Repository và Handler registry. Logic kiểm tra đầu vào nằm ở `validation.js`, không nằm trong route.

## 3. Vòng đời task

```
             create / push                        tick: claim
  (none) ───────────────────► PENDING ────────────────────────────► RUNNING
                                 ▲  │ pause        ▲                 │  │
                                 │  ▼              │ backoff elapsed  │  │ success (one-time)  ──► SUCCESS
                                 │ PAUSED ◄─┐      │                  │  │ success (cron)      ──► PENDING (next run)
                                 │  │ resume│      │                  │  │ failure, còn lượt   ──► RETRYING ──┘
                                 │  └───────┘      │                  │  │ failure, hết lượt   ──► FAILED
                                 │ cancel          │                  ▼
                                 ▼                 │
                             CANCELLED ◄───────────┘ (cancel từ PENDING/RETRYING/PAUSED)
```

## 4. Các quyết định thiết kế chính

**Idempotency (FR09).** Task có thể đi kèm `Idempotency-Key` (header hoặc body). Có ràng buộc `UNIQUE` trên cột này. Khi insert trùng, service bắt lỗi UNIQUE và trả task đã có, nên không phụ thuộc vào việc kiểm tra trước (check-then-insert) vốn dễ bị race condition.

**Không chạy trùng (NFR, FR03).** Scheduler không đọc rồi ghi. Nó chạy một câu UPDATE có điều kiện: `SET status='RUNNING' ... WHERE id=? AND status IN ('PENDING','RETRYING') AND next_run_at <= now`. Chỉ một worker nhận được `changes = 1`. Toàn bộ thao tác nằm trong transaction `IMMEDIATE`. Khi cần nhiều instance, có thể chuyển sang PostgreSQL với `SELECT ... FOR UPDATE SKIP LOCKED` mà không đổi logic nghiệp vụ.

**Retry và timeout (NFR04).** Mỗi lần chạy có timeout riêng (`timeoutMs`, mặc định 30s, tối đa 10 phút). Lỗi có thể thử lại (timeout, mạng, SMTP tạm thời) đi vào RETRYING với backoff lũy thừa `base × 2^(n−1)`, giới hạn 5 phút. Lỗi vĩnh viễn (`TaskError` với `retriable=false`: file không có, template thiếu dữ liệu, path không hợp lệ) đi thẳng đến FAILED để tránh thử lại vô ích.

**Lock và phục hồi.** Khi claim, task được gắn `locked_until = now + timeout tối đa + grace`. Khi khởi động, các task RUNNING đã quá hạn khóa được đưa về PENDING, nên tiến trình bị crash không làm task kẹt vĩnh viễn.

**Lịch sử chạy (FR03).** Bảng `schedule_runs` lưu từng lần thử với `started_at`, `finished_at`, `duration_ms`, lỗi và correlationId. Đây là bằng chứng thời gian chạy thực tế.

**Correlation ID (NFR02).** Mỗi HTTP request nhận `x-correlation-id` (dùng lại nếu client gửi). Mỗi lần chạy job nhận `run-<uuid>`. Cả hai được truyền qua `AsyncLocalStorage`, nên mọi dòng log trong cùng request/job đều có cùng id, kể cả khi đi qua nhiều lệnh `await`.

**Xử lý lỗi thống nhất (NFR03).** Mọi lỗi API đi qua một error handler, trả về `{ error: { code, message, details, correlationId } }`. Lỗi không mong đợi trả 500 với message chung và được ghi log đầy đủ. Process không crash vì request hay task lỗi.

**Bảo mật đọc file.** `FILE_READ`/`FILE_IMPORT` chỉ đọc trong `FILE_BASE_DIR`. Đường dẫn tuyệt đối và `../` bị từ chối cả lúc validate (400) lẫn lúc chạy.

**Mail.** Có SMTP thì gửi thật; không có thì chạy dry-run (tạo message nhưng không gửi). Nhờ đó môi trường dev và CI không gửi mail ngoài ý muốn.

## 5. Đánh đổi và hướng mở rộng

| Hiện tại | Lý do | Khi cần mở rộng |
|---|---|---|
| SQLite, một tiến trình | Đơn giản, đủ cho một team, không cần hạ tầng | PostgreSQL + `FOR UPDATE SKIP LOCKED`, nhiều worker |
| Polling theo chu kỳ (1s) | Dễ hiểu, dễ test, độ trễ chấp nhận được | Hàng đợi (Redis/RabbitMQ) để push đẩy trực tiếp |
| Task định kỳ thất bại hết lượt → FAILED | Trạng thái rõ ràng, không lặp lỗi âm thầm | Có thể chuyển sang "bỏ qua lần này, chạy lần sau" |
| Kết quả FILE_IMPORT chỉ là tóm tắt | Đủ theo FR05 (số file, số dòng, cột) | Ghi dữ liệu từng dòng vào bảng riêng |
| Auth chưa có | Phạm vi assignment | API key hoặc JWT trước `/api/schedules/push` |

## 6. Kiểm thử

- **Unit:** validation theo loại task, chặn path traversal, render template.
- **Integration/smoke:** chạy HTTP thật + DB + scheduler thật. Bao phủ: tạo, push idempotent, chạy đúng hạn cho cả 4 loại task, retry → FAILED, lỗi không retry, cancel/pause/resume, cron, mã lỗi 400/404/409.
Chi tiết: [TEST_REPORT.md](TEST_REPORT.md).
