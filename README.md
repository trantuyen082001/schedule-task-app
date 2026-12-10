# Schedule Task Application

Ứng dụng tạo và chạy task theo lịch (một lần hoặc lặp lại cron), phục vụ automation nội bộ.

- **Task types:** `FILE_READ`, `FILE_IMPORT` (nhiều file), `FORM_FILL` (điền template JSON), `EMAIL`
- **Scheduling:** `scheduleAt` (một lần) hoặc `cronExpr` (lặp lại)
- **Push từ hệ thống ngoài:** `POST /api/schedules/push` (một task, mảng, hoặc `{ tasks: [...] }`)
- **Trạng thái:** `PENDING`, `RUNNING`, `RETRYING`, `SUCCESS`, `FAILED`, `PAUSED`, `CANCELLED`
- **Đảm bảo:** không chạy trùng (atomic claim), không tạo trùng (Idempotency-Key), retry có backoff, timeout, log có correlationId

Kiến trúc chi tiết: xem [ARCHITECTURE.md](ARCHITECTURE.md). Test report: [TEST_REPORT.md](TEST_REPORT.md).

## Yêu cầu

- Node.js 18+ (khuyến nghị 20 hoặc 22), hoặc Docker

## Chạy local

```bash
npm install
mkdir -p data/files
echo "hello world" > data/files/hello.txt
printf 'id,name\n1,An\n2,Binh\n' > data/files/users.csv

npm start            # http://localhost:3000
```

Biến môi trường (tùy chọn):

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | 3000 | Cổng HTTP |
| `DB_PATH` | `data/schedules.db` | File SQLite |
| `FILE_BASE_DIR` | `data/files` | Thư mục gốc cho FILE_READ / FILE_IMPORT (chặn path traversal) |
| `POLL_INTERVAL_MS` | 1000 | Chu kỳ quét task đến hạn |
| `MAX_CONCURRENCY` | 4 | Số task chạy song song tối đa |
| `DEFAULT_MAX_ATTEMPTS` | 3 | Số lần thử tối đa mặc định |
| `RETRY_BASE_DELAY_MS` | 2000 | Backoff: delay = base × 2^(lần thử − 1), tối đa 5 phút |
| `DEFAULT_TIMEOUT_MS` | 30000 | Timeout mỗi lần chạy task |
| `MAX_FILE_BYTES` | 5242880 | Giới hạn kích thước file đọc |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | — | Nếu không có `SMTP_HOST`, EMAIL chạy ở chế độ **dry-run** (không gửi thật, tạo message JSON) |
| `ENABLE_SCHEDULER` | true | `false` để chỉ chạy API |

## Chạy bằng Docker

```bash
docker compose up --build
curl http://localhost:3000/ready
```

Đặt file đầu vào vào `./data/files` (được mount vào container). DB nằm trong `./data`.

## Chạy test

```bash
npm test
```

Gồm unit test (validation, path, template) và integration/smoke test (HTTP thật, DB in-memory, scheduler thật) cho các flow chính: tạo, push idempotent, chạy đúng hạn, retry → FAILED, cancel/pause/resume, cron, 404/409/400.

## API

| Method | Endpoint | Mục đích |
|---|---|---|
| POST | `/api/schedules` | Tạo schedule task (201; 200 nếu trùng `Idempotency-Key`) |
| POST | `/api/schedules/push` | Push từ hệ thống ngoài (202; 400 nếu tất cả bị từ chối) |
| GET | `/api/schedules` | Danh sách, lọc `status`, `type`, phân trang `limit`, `offset` |
| GET | `/api/schedules/:id` | Chi tiết task (kèm `result`, `lastError`) |
| GET | `/api/schedules/:id/runs` | Lịch sử chạy: thời gian bắt đầu/kết thúc thực tế, `durationMs`, lỗi |
| PATCH | `/api/schedules/:id/cancel` | Hủy (chỉ khi PENDING, RETRYING, PAUSED) |
| PATCH | `/api/schedules/:id/pause` | Tạm dừng (PENDING, RETRYING) |
| PATCH | `/api/schedules/:id/resume` | Tiếp tục (PAUSED) |
| GET | `/health` | Liveness |
| GET | `/ready` | Readiness: DB + scheduler |

Chi tiết schema: [openapi.yaml](openapi.yaml). Request mẫu: [api/schedule-tasks.http](api/schedule-tasks.http) (VS Code REST Client / JetBrains / Bruno / Postman đều import được).

### Ví dụ curl

```bash
# Tạo task một lần
curl -X POST localhost:3000/api/schedules -H 'content-type: application/json' \
  -d '{"type":"FILE_READ","payload":{"path":"hello.txt"}}'

# Tạo task lặp lại: 08:00 UTC mỗi ngày
curl -X POST localhost:3000/api/schedules -H 'content-type: application/json' \
  -d '{"type":"FORM_FILL","cronExpr":"0 8 * * *","payload":{"template":{"title":"Report {{date}}"},"data":{"date":"2030-01-01"}}}'

# Push từ hệ thống ngoài, idempotent theo key
curl -X POST localhost:3000/api/schedules/push -H 'content-type: application/json' \
  -H 'Idempotency-Key: order-0001' \
  -d '{"type":"EMAIL","payload":{"to":["ops@example.com"],"subject":"Alert","body":"Job done"}}'

# Lịch sử chạy
curl localhost:3000/api/schedules/<id>/runs
```

## Quy tắc nghiệp vụ

- **Idempotency:** cùng `Idempotency-Key` (header hoặc `idempotencyKey` trong body) → trả task cũ, không tạo bản ghi mới. Có ràng buộc UNIQUE trong DB nên cả khi hai request đến đồng thời cũng chỉ tạo một.
- **Không chạy trùng:** scheduler claim task bằng `UPDATE ... WHERE status IN (PENDING, RETRYING)` trong transaction; chỉ worker nào cập nhật được 1 dòng mới được chạy.
- **Retry:** lỗi tạm thời (timeout, mạng, SMTP) → RETRYING với backoff, đến `maxAttempts` thì FAILED. Lỗi vĩnh viễn (file không tồn tại, thiếu dữ liệu template) → FAILED ngay, không retry.
- **Task định kỳ:** sau mỗi lần thành công, quay lại PENDING với thời điểm chạy kế tiếp. Nếu một lần chạy thất bại hết số lần thử, task chuyển FAILED và dừng (có thể tạo lại task mới).
- **FILE_IMPORT:** lỗi từng file không làm hỏng cả task; kết quả báo `succeeded` / `failed` và chi tiết từng file.
- **Crash recovery:** khi khởi động lại, task đang RUNNING quá hạn khóa được đưa về PENDING.
- **Hủy/tạm dừng:** chỉ áp dụng cho task chưa chạy. Task đang RUNNING trả 409.

## Cấu trúc thư mục

```
src/
  index.js                 entry point, graceful shutdown
  app.js                   composition root (wiring)
  config.js                đọc biến môi trường
  logger.js                log JSON + correlationId (AsyncLocalStorage)
  middleware.js            correlation id, 404, error handler chuẩn
  errors.js                AppError (lỗi API), TaskError (lỗi task)
  validation.js            validate theo từng loại task
  db.js                    SQLite schema
  routes/                  HTTP layer
  services/                business logic: scheduleService, scheduler, mailer
  repositories/            data access (SQL chỉ nằm ở đây)
  handlers/                logic từng loại task
  utils/                   cron, paths (chống traversal), template
test/
  unit/                    validation, template
  integration/             smoke test HTTP + scheduler
api/schedule-tasks.http    collection request mẫu
openapi.yaml               đặc tả API
```
