# Context dùng chung

> Draft - work in progress

Smart Hospital Platform là đồ án môn Phát triển ứng dụng điện toán đám mây. Repo tái sử dụng phần cần thiết của Medplum 5.2.7 (upstream commit dbaac8c2e), bổ sung Appointment/Schedule/Slot, EHR nền tảng và AWS CDK staging baseline. Repo nhóm không phải toàn bộ monorepo upstream; AWS stack chưa được deploy.

Trạng thái đợt hoàn thiện, việc của người deploy và cách làm tiếp: [HANDOFF](../operations/HANDOFF.md).

## Kiến trúc hiện tại

AWS CDK staging baseline nằm trong `infra/aws`: ECS/Fargate cho API và web, một ALB HTTPS, RDS PostgreSQL, Redis có TLS, bucket S3 riêng, Route 53 và CloudWatch. Upload FHIR Binary stream qua API vào S3; API cấp URL tải S3 có thời hạn. Task role giới hạn vào prefix `binary/*`, CORS giới hạn theo hostname app. Local/Docker giữ filesystem và signed `/storage` route. Database cloud được khởi tạo bằng `BootstrapTask` chạy một lần (image `seed`, `SEED_TARGET=staging`, mật khẩu demo sinh trong Secrets Manager) qua `scripts/cloud/run-bootstrap.sh`; lần deploy đầu dùng `desiredCount: 0`, bootstrap xong mới nâng lên 1. API/bootstrap xác thực TLS RDS bằng CA bundle công khai trong `docker/certs`, tắt gửi email và giới hạn pool PostgreSQL mỗi task. Vận hành gồm SNS + alarm (sức khỏe API, tỉ lệ 5xx, p95, CPU/memory ECS, RDS, Redis, dependency, 429, AI fallback), metric filter theo log JSON, dashboard, saved query Logs Insights, budget 150 USD (báo 80%/100%), autoscaling API theo CPU, WAF (managed rules + rate limit theo IP, allowlist cho máy load test), xóa phiên bản Binary cũ sau 30 ngày, secret `AiApiKey` và role GitHub OIDC cho CD. Đây mới là code hạ tầng; chưa deploy, chưa có giao diện tài liệu. Xem [hướng dẫn AWS](../../infra/aws/README.md).

React/TypeScript/Vite tại packages/app → SDK @medplum/core → Express/auth/FHIR repository tại packages/server → PostgreSQL 16 và Redis 7. Thư viện Medplum dùng phiên bản cố định 5.2.7. API localhost:8103; web localhost:3000.

Demo: `docker compose up --build -d --wait --wait-timeout 600` chạy toàn bộ stack. PostgreSQL/Redis healthy → seed hoàn tất → API healthy → Nginx phục vụ SPA đã build. Volume giữ database/cache/demo fixture/binary nội bộ; không dùng dữ liệu thật. Chế độ phát triển vẫn có thể dùng `npm run services:up` chỉ chạy PostgreSQL/Redis, API/Vite chạy trên host. Không chạy hai chế độ đồng thời trên cổng 3000/8103. Xem [Docker](DOCKER.md).

Admin: project-admin Practitioner. Doctor: Practitioner chỉ truy cập Patient được Admin gán trong Patient.generalPractitioner và dữ liệu lâm sàng liên quan theo backend policy; Doctor không thể tự đổi phân công hoặc tạo Patient. Patient chưa gán chỉ hiển thị với Admin và chính bệnh nhân; Admin cần phân công trước khi Doctor truy cập. Patient: compartment cá nhân theo policy mặc định. Membership/profile do backend xác thực, không lấy quyền từ query string hoặc localStorage tự đặt. Ba vai trò dùng chung app và dashboard có nội dung theo quyền.

Patient có thể sửa phone, email liên hệ và address trên hồ sơ của chính mình. Backend từ chối create/delete Patient và khôi phục các trường định danh, clinical, phân công, metadata khác theo dữ liệu gốc khi Patient cập nhật qua FHIR API; email đăng nhập không đổi theo telecom.

Admin quản lý membership tại `/users`: tìm theo tên/email, cấp/hạ vai trò Admin cho Practitioner và khóa/mở thành viên. Không thể tự khóa hoặc tự đổi vai trò; backend tuần tự hóa cập nhật membership và luôn giữ ít nhất một Admin đang hoạt động trong project. Danh mục Khoa/Dịch vụ dùng PractitionerRole để gán hoặc ngừng phân công bác sĩ theo HealthcareService; Practitioner chỉ đọc các liên kết này. Patient có thể lọc lịch trống theo dịch vụ; backend chỉ trả dịch vụ đang hoạt động có Practitioner được phân công, kiểm tra lại liên kết khi đặt lịch và lưu loại dịch vụ vào Appointment.

Nhân viên có thể check-in lịch booked/pending/waitlist từ bốn giờ trước giờ hẹn đến khi lịch kết thúc; `$check-in` chuyển trạng thái sang arrived, lưu người xác nhận/thời điểm/ghi chú và dùng version điều kiện để tránh cập nhật đồng thời bị ghi đè. Staff hủy lịch qua `$staff-cancel` với lý do bắt buộc; Admin xử lý được yêu cầu chờ chưa xếp giờ, Practitioner chỉ hủy lịch được gán cho mình, và Slot được giải phóng nguyên tử. Từ Appointment arrived/fulfilled, staff có thể bắt đầu Encounter; `$start-encounter` xác minh Patient và bác sĩ được phân công, khóa theo Appointment, chống tạo Encounter trùng và điều hướng hồ sơ sang Patient tương ứng. Patient có thể vào danh sách chờ theo HealthcareService khi hết Slot, lưu/cập nhật khoảng ngày mong muốn kèm timezone trên Appointment; staff chỉ ghép yêu cầu với bác sĩ được phân công cùng dịch vụ và Slot trong khoảng ngày đó, backend kiểm tra lại giới hạn này trong transaction.

## Old notes (outdated)

> # Context dùng chung
> 
> Smart Hospital Platform là đồ án môn Phát triển ứng dụng điện toán đám mây. Repo tái sử dụng phần cần thiết của Medplum 5.2.7 (upstream commit dbaac8c2e), bổ sung Appointment/Schedule/Slot, EHR nền tảng và AWS CDK staging baseline. Repo nhóm không phải toàn bộ monorepo upstream; AWS stack chưa được deploy.
> 
> Trạng thái đợt hoàn thiện, việc của người deploy và cách làm tiếp: [HANDOFF](../operations/HANDOFF.md).
> 
> ## Kiến trúc hiện tại
> 
> AWS CDK staging baseline nằm trong `infra/aws`: ECS/Fargate cho API và web, một ALB HTTPS, RDS PostgreSQL, Redis có TLS, bucket S3 riêng, Route 53 và CloudWatch. Upload FHIR Binary stream qua API vào S3; API cấp URL tải S3 có thời hạn. Task role giới hạn vào prefix `binary/*`, CORS giới hạn theo hostname app. Local/Docker giữ filesystem và signed `/storage` route. Database cloud được khởi tạo bằng `BootstrapTask` chạy một lần (image `seed`, `SEED_TARGET=staging`, mật khẩu demo sinh trong Secrets Manager) qua `scripts/cloud/run-bootstrap.sh`; lần deploy đầu dùng `desiredCount: 0`, bootstrap xong mới nâng lên 1. API/bootstrap xác thực TLS RDS bằng CA bundle công khai trong `docker/certs`, tắt gửi email và giới hạn pool PostgreSQL mỗi task. Vận hành gồm SNS + alarm (sức khỏe API, tỉ lệ 5xx, p95, CPU/memory ECS, RDS, Redis, dependency, 429, AI fallback), metric filter theo log JSON, dashboard, saved query Logs Insights, budget 150 USD (báo 80%/100%), autoscaling API theo CPU, WAF (managed rules + rate limit theo IP, allowlist cho máy load test), xóa phiên bản Binary cũ sau 30 ngày, secret `AiApiKey` và role GitHub OIDC cho CD. Đây mới là code hạ tầng; chưa deploy, chưa có giao diện tài liệu. Xem [hướng dẫn AWS](../../infra/aws/README.md).
> 
> React/TypeScript/Vite tại packages/app → SDK @medplum/core → Express/auth/FHIR repository tại packages/server → PostgreSQL 16 và Redis 7. Thư viện Medplum dùng phiên bản cố định 5.2.7. API localhost:8103; web localhost:3000.
> 
> Demo: `docker compose up --build -d --wait --wait-timeout 600` chạy toàn bộ stack. PostgreSQL/Redis healthy → seed hoàn tất → API healthy → Nginx phục vụ SPA đã build. Volume giữ database/cache/demo fixture/binary nội bộ; không dùng dữ liệu thật. Chế độ phát triển vẫn có thể dùng `npm run services:up` chỉ chạy PostgreSQL/Redis, API/Vite chạy trên host. Không chạy hai chế độ đồng thời trên cổng 3000/8103. Xem [Docker](DOCKER.md).
> 
> Admin: project-admin Practitioner. Doctor: Practitioner chỉ truy cập Patient được Admin gán trong Patient.generalPractitioner và dữ liệu lâm sàng liên quan theo backend policy; Doctor không thể tự đổi phân công hoặc tạo Patient. Patient chưa gán chỉ hiển thị với Admin và chính bệnh nhân; Admin cần phân công trước khi Doctor truy cập. Patient: compartment cá nhân theo policy mặc định. Membership/profile do backend xác thực, không lấy quyền từ query string hoặc localStorage tự đặt. Ba vai trò dùng chung app và dashboard có nội dung theo quyền.
> 
> Patient có thể sửa phone, email liên hệ và address trên hồ sơ của chính mình. Backend từ chối create/delete Patient và khôi phục các trường định danh, clinical, phân công, metadata khác theo dữ liệu gốc khi Patient cập nhật qua FHIR API; email đăng nhập không đổi theo telecom.
> 
> Admin quản lý membership tại `/users`: tìm theo tên/email, cấp/hạ vai trò Admin cho Practitioner và khóa/mở thành viên. Không thể tự khóa hoặc tự đổi vai trò; backend tuần tự hóa cập nhật membership và luôn giữ ít nhất một Admin đang hoạt động trong project. Danh mục Khoa/Dịch vụ dùng PractitionerRole để gán hoặc ngừng phân công bác sĩ theo HealthcareService; Practitioner chỉ đọc các liên kết này. Patient có thể lọc lịch trống theo dịch vụ; backend chỉ trả dịch vụ đang hoạt động có Practitioner được phân công, kiểm tra lại liên kết khi đặt lịch và lưu loại dịch vụ vào Appointment.
> 
> Nhân viên có thể check-in lịch booked/pending/waitlist từ bốn giờ trước giờ hẹn đến khi lịch kết thúc; `$check-in` chuyển trạng thái sang arrived, lưu người xác nhận/thời điểm/ghi chú và dùng version điều kiện để tránh cập nhật đồng thời bị ghi đè. Staff hủy lịch qua `$staff-cancel` với lý do bắt buộc; Admin xử lý được yêu cầu chờ chưa xếp giờ, Practitioner chỉ hủy lịch được gán cho mình, và Slot được giải phóng nguyên tử. Từ Appointment arrived/fulfilled, staff có thể bắt đầu Encounter; `$start-encounter` xác minh Patient và bác sĩ được phân công, khóa theo Appointment, chống tạo Encounter trùng và điều hướng hồ sơ sang Patient tương ứng. Patient có thể vào danh sách chờ theo HealthcareService khi hết Slot, lưu/cập nhật khoảng ngày mong muốn kèm timezone trên Appointment; staff chỉ ghép yêu cầu với bác sĩ được phân công cùng dịch vụ và Slot trong khoảng ngày đó, backend kiểm tra lại giới hạn này trong transaction.
> 

## TODO

- TBD: remaining sections
- TBD: review with team
