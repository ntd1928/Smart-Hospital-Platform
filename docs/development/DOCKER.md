# Chạy toàn bộ hệ thống bằng Docker

> Draft - work in progress

## Yêu cầu và khởi động

Docker Engine/Desktop, Compose v2 và Internet cho lần build đầu. Với WSL dùng đúng một Docker daemon, bật Desktop integration hoặc chạy Engine trong WSL. Không cần Node/npm trên host để demo. Cổng 3000 và 8103 phải rảnh. Database/cache chỉ ở mạng Docker, không publish 5432/6379 trong chế độ demo. Khi chạy source, `npm run services:up` dùng thêm docker-compose.dev.yml để publish hai cổng đó; dừng server/web container trước khi chuyển sang API/Vite trên host.

Dừng API/Vite chạy source bằng Ctrl+C; không dừng tùy tiện tiến trình khác. Tại thư mục repo:

```bash
docker compose up --build -d --wait --wait-timeout 600
docker compose ps -a
curl http://localhost:8103/healthcheck
```

Web http://localhost:3000. Seed Exited (0) là đúng; server/web/postgres/redis phải healthy. Lệnh chỉ hoàn tất khi stack sẵn sàng hoặc báo lỗi/timeout. Trên máy chậm có thể tăng wait-timeout; quá trình build không nằm trong thời gian chờ health này.

## Container và dữ liệu

| Service  | Chức năng                                                            | Lưu dữ liệu                                        |
| -------- | -------------------------------------------------------------------- | -------------------------------------------------- |
| postgres | FHIR resource/history/lookup, tài khoản và membership                | postgres-data                                      |
| redis    | Cache/auth, AOF                                                      | redis-data                                         |
| seed     | Migration/definitions và dữ liệu demo trước API; chạy bằng user node | demo-data chứa .runtime/demo.json                  |
| server   | API Node đã build, không dùng tsx watch; user node                   | binary-data cho storage nội bộ, chưa có upload API |
| web      | Nginx phục vụ React SPA, hỗ trợ reload URL sâu                       | Không lưu dữ liệu người dùng                       |

Database/cache kết nối từ container bằng tên `postgres`/`redis`, không dùng localhost. Browser trên host gọi API localhost:8103; CORS và URL đăng nhập dành cho localhost:3000. Đây là local demo, chưa phải cấu hình production/LAN/HTTPS. `.dockerignore` dùng allowlist, không gửi .git/.local/.runtime/.env, database hay node_modules trên host vào build context.

Seed là công cụ demo riêng, giữ source/tsx để tạo và kiểm tra dữ liệu. API runtime loại devDependencies, chỉ chạy JavaScript đã build. Không dùng seed hoặc mật khẩu mặc định với dữ liệu thật. `SEED_TARGET` mặc định `local` (ghi `.runtime/demo.json`, cho phép mật khẩu mặc định) và bị từ chối khi `NODE_ENV=production`. `SEED_TARGET=staging` chỉ dùng cho BootstrapTask trên AWS: bắt buộc `DEMO_PASSWORD` từ 12 ký tự và khác mật khẩu mặc định, cùng email và mật khẩu super-admin sinh sẵn (`MEDPLUM_DEFAULT_SUPER_ADMIN_EMAIL`, `MEDPLUM_DEFAULT_SUPER_ADMIN_PASSWORD` từ 20 ký tự) để database mới không tạo super-admin bằng thông tin mặc định; in manifest ID ra log (dòng `SEED_MANIFEST`) thay vì ghi file; xem [hướng dẫn AWS](../../infra/aws/README.md). Tài khoản demo ở README. Mật khẩu PostgreSQL/Redis/DEMO_PASSWORD có thể lấy từ `.env` qua Compose; đổi mật khẩu tài khoản/DB đã tồn tại cần quy trình riêng, không chỉ sửa `.env` rồi chạy lại seed.

## Dừng, chạy lại và sửa code

```bash
docker compose stop
docker compose up --build -d --wait --wait-timeout 600
```

Giữ nguyên tên project `smart-hospital`, Docker daemon/context và volume khi chuyển từ chế độ source cũ để tái sử dụng dữ liệu. Docker Desktop và Engine trong WSL có kho image/volume riêng dù tên project giống nhau; đổi daemon không tự chuyển dữ liệu, có thể tạo database demo mới. Kiểm tra `docker context ls` và `docker info` trước khi chạy, không tự xóa/migrate volume cũ. Không xóa volume, không dùng `docker compose down -v` để sửa lỗi khởi động. `down` không có -v giữ dữ liệu nhưng xóa container/network; lần up sau tạo lại container và seed idempotent. Sửa code cần rebuild; không có hot reload trong chế độ demo.

## Old notes (outdated)

> 
> Docker Engine/Desktop, Compose v2 và Internet cho lần build đầu. Với WSL dùng đúng một Docker daemon, bật Desktop integration hoặc chạy Engine trong WSL. Không cần Node/npm trên host để demo. Cổng 3000 và 8103 phải rảnh. Database/cache chỉ ở mạng Docker, không publish 5432/6379 trong chế độ demo. Khi chạy source, `npm run services:up` dùng thêm docker-compose.dev.yml để publish hai cổng đó; dừng server/web container trước khi chuyển sang API/Vite trên host.
> 
> Dừng API/Vite chạy source bằng Ctrl+C; không dừng tùy tiện tiến trình khác. Tại thư mục repo:
> 
> ```bash
> docker compose up --build -d --wait --wait-timeout 600
> docker compose ps -a
> curl http://localhost:8103/healthcheck
> ```
> 
> Web http://localhost:3000. Seed Exited (0) là đúng; server/web/postgres/redis phải healthy. Lệnh chỉ hoàn tất khi stack sẵn sàng hoặc báo lỗi/timeout. Trên máy chậm có thể tăng wait-timeout; quá trình build không nằm trong thời gian chờ health này.
> 
> ## Container và dữ liệu
> 
> | Service  | Chức năng                                                            | Lưu dữ liệu                                        |
> | -------- | -------------------------------------------------------------------- | -------------------------------------------------- |
> | postgres | FHIR resource/history/lookup, tài khoản và membership                | postgres-data                                      |
> | redis    | Cache/auth, AOF                                                      | redis-data                                         |
> | seed     | Migration/definitions và dữ liệu demo trước API; chạy bằng user node | demo-data chứa .runtime/demo.json                  |
> | server   | API Node đã build, không dùng tsx watch; user node                   | binary-data cho storage nội bộ, chưa có upload API |
> | web      | Nginx phục vụ React SPA, hỗ trợ reload URL sâu                       | Không lưu dữ liệu người dùng                       |
> 
> Database/cache kết nối từ container bằng tên `postgres`/`redis`, không dùng localhost. Browser trên host gọi API localhost:8103; CORS và URL đăng nhập dành cho localhost:3000. Đây là local demo, chưa phải cấu hình production/LAN/HTTPS. `.dockerignore` dùng allowlist, không gửi .git/.local/.runtime/.env, database hay node_modules trên host vào build context.
> 
> Seed là công cụ demo riêng, giữ source/tsx để tạo và kiểm tra dữ liệu. API runtime loại devDependencies, chỉ chạy JavaScript đã build. Không dùng seed hoặc mật khẩu mặc định với dữ liệu thật. `SEED_TARGET` mặc định `local` (ghi `.runtime/demo.json`, cho phép mật khẩu mặc định) và bị từ chối khi `NODE_ENV=production`. `SEED_TARGET=staging` chỉ dùng cho BootstrapTask trên AWS: bắt buộc `DEMO_PASSWORD` từ 12 ký tự và khác mật khẩu mặc định, cùng email và mật khẩu super-admin sinh sẵn (`MEDPLUM_DEFAULT_SUPER_ADMIN_EMAIL`, `MEDPLUM_DEFAULT_SUPER_ADMIN_PASSWORD` từ 20 ký tự) để database mới không tạo super-admin bằng thông tin mặc định; in manifest ID ra log (dòng `SEED_MANIFEST`) thay vì ghi file; xem [hướng dẫn AWS](../../infra/aws/README.md). Tài khoản demo ở README. Mật khẩu PostgreSQL/Redis/DEMO_PASSWORD có thể lấy từ `.env` qua Compose; đổi mật khẩu tài khoản/DB đã tồn tại cần quy trình riêng, không chỉ sửa `.env` rồi chạy lại seed.
> 
> ## Dừng, chạy lại và sửa code
> 
> ```bash
> docker compose stop
> docker compose up --build -d --wait --wait-timeout 600
> ```
> 
> Giữ nguyên tên project `smart-hospital`, Docker daemon/context và volume khi chuyển từ chế độ source cũ để tái sử dụng dữ liệu. Docker Desktop và Engine trong WSL có kho image/volume riêng dù tên project giống nhau; đổi daemon không tự chuyển dữ liệu, có thể tạo database demo mới. Kiểm tra `docker context ls` và `docker info` trước khi chạy, không tự xóa/migrate volume cũ. Không xóa volume, không dùng `docker compose down -v` để sửa lỗi khởi động. `down` không có -v giữ dữ liệu nhưng xóa container/network; lần up sau tạo lại container và seed idempotent. Sửa code cần rebuild; không có hot reload trong chế độ demo.
> 

## TODO

- TBD: remaining sections
- TBD: review with team
