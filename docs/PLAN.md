# Kế hoạch triển khai tuần 5–14

> Draft - work in progress

Mục tiêu cuối kỳ: Smart Hospital Platform chạy trên AWS với 7 module (xác thực, bệnh nhân, lịch khám, bệnh án, tài liệu y tế, trợ lý AI, vận hành cloud), kèm source code, tài liệu triển khai, báo cáo và demo. Kiến trúc nằm ở [ARCHITECTURE](architecture/ARCHITECTURE.md).

Trạng thái dưới đây ghi theo code đã merge vào `main`, không theo báo cáo tiến độ. Phân biệt code, kiểm tra và deploy; không gọi là hoàn tất nếu chưa có bằng chứng tương ứng.

## Lộ trình

| Tuần | Nội dung                                                                 | Output                                             | Trạng thái trên `main`                                                                                                                                                |
| ---- | ------------------------------------------------------------------------ | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5    | Frontend, backend, PostgreSQL, Redis, Docker; đăng nhập; khảo sát AI     | Chạy local, dashboard, tài liệu kiến trúc và AI    | Xong                                                                                                                                                                  |
| 6    | Authentication, Authorization; Patient/Practitioner FHIR; CRUD, tìm kiếm | Module tài khoản và bệnh nhân, API test            | Xong                                                                                                                                                                  |
| 7    | Appointment FHIR: đặt, sửa, hủy, theo dõi; xử lý trùng lịch              | Module lịch khám, Docker image, test nghiệp vụ     | Đã có booking Patient, lịch lặp và kiểm tra trùng; còn ngoại lệ/ngày lễ                                                                                               |
| 8    | EHR: Encounter, Condition, Observation; S3; cloud staging                | Module bệnh án, upload/download, bản staging       | EHR nền tảng và S3 Binary API đã có; giao diện tài liệu/staging chưa có                                                                                               |
| 9    | Pipeline tài liệu, embedding, vector search, RAG, chatbot                | AI Assistant, kết quả đánh giá ban đầu             | Mới có tài liệu khảo sát                                                                                                                                              |
| 10   | AI đọc hồ sơ qua FHIR theo quyền; tích hợp toàn hệ thống; E2E            | Bản tích hợp đầy đủ, kết quả E2E                   | EHR tích hợp nền tảng; AI và E2E chưa có                                                                                                                              |
| 11   | AWS EC2/ECS, RDS, S3, Redis; Terraform hoặc CDK; HTTPS, secrets; backup  | Hệ thống trên AWS, cấu hình IaC, tài liệu hạ tầng  | CDK staging, S3 Binary, BootstrapTask khởi tạo database và runbook deploy lần đầu đã có; chưa deploy hoặc thử restore                                                 |
| 12   | CI/CD GitHub Actions; CloudWatch; load, API, security test               | Pipeline CD, dashboard giám sát, báo cáo hiệu năng | CI (Quality/Integration/Infra) xanh; workflow CD qua OIDC, alarm, dashboard, budget, WAF, autoscaling đã khai báo, chưa có run trên AWS; load/security test còn thiếu |
| 13   | Sửa lỗi, kiểm thử hồi quy, tối ưu, hoàn thiện tài liệu                   | Bản ổn định, tài liệu kỹ thuật                     | Chưa bắt đầu                                                                                                                                                          |
| 14   | Nghiệm thu, báo cáo, slide, video demo, dữ liệu mẫu                      | Bản cuối trên cloud, hồ sơ bàn giao                | Chưa bắt đầu                                                                                                                                                          |

## Chi tiết đã có (tuần 5–11)

- Đăng nhập PKCE, phiên, logout thu hồi Login; phân quyền Admin/Doctor/Patient bằng AccessPolicy upstream.
- Admin mời tài khoản, khóa/mở membership; CRUD, tìm kiếm, xóa mềm Patient; quản lý Practitioner cơ bản.
- Schedule/Slot FHIR; Patient đặt/hủy/đổi lịch cơ bản; staff tạo Slot một lần và lịch lặp; có waitlist date preference và các thao tác hủy/đổi series.
- Repository chặn lịch trùng theo Practitioner, Slot/Schedule validation, khóa ghi đồng thời và giới hạn hủy.
- Encounter, Condition, Observation, MedicationRequest, MedicationStatement, MedicationAdministration và AllergyIntolerance có API/lifecycle nền tảng; EHR page hỗ trợ ghi và Patient đọc lịch sử.
- AWS CDK khai báo ECS/Fargate, RDS, Redis, S3, HTTPS/DNS, Secrets Manager, backup cơ bản và CloudWatch; S3 Binary storage nối vào API task role.
- Docker Compose chạy local; CI có quality và integration workflow. AWS stack chưa deploy; lần làm việc này không chạy test.

Phần còn thiếu: xử lý ngoại lệ/ngày lễ cho lịch lặp, giao diện quản lý tài liệu, AI runtime, cloud deployment, restore drill, hardening trong app (rate limit, request log, healthcheck sâu) và load/security test. Trạng thái đợt hoàn thiện và việc tiếp theo: [HANDOFF](operations/HANDOFF.md).

## Old notes (outdated)

> | Tuần | Nội dung                                                                 | Output                                             | Trạng thái trên `main`                                                                                                                                                |
> | ---- | ------------------------------------------------------------------------ | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | 5    | Frontend, backend, PostgreSQL, Redis, Docker; đăng nhập; khảo sát AI     | Chạy local, dashboard, tài liệu kiến trúc và AI    | Xong                                                                                                                                                                  |
> | 6    | Authentication, Authorization; Patient/Practitioner FHIR; CRUD, tìm kiếm | Module tài khoản và bệnh nhân, API test            | Xong                                                                                                                                                                  |
> | 7    | Appointment FHIR: đặt, sửa, hủy, theo dõi; xử lý trùng lịch              | Module lịch khám, Docker image, test nghiệp vụ     | Đã có booking Patient, lịch lặp và kiểm tra trùng; còn ngoại lệ/ngày lễ                                                                                               |
> | 8    | EHR: Encounter, Condition, Observation; S3; cloud staging                | Module bệnh án, upload/download, bản staging       | EHR nền tảng và S3 Binary API đã có; giao diện tài liệu/staging chưa có                                                                                               |
> | 9    | Pipeline tài liệu, embedding, vector search, RAG, chatbot                | AI Assistant, kết quả đánh giá ban đầu             | Mới có tài liệu khảo sát                                                                                                                                              |
> | 10   | AI đọc hồ sơ qua FHIR theo quyền; tích hợp toàn hệ thống; E2E            | Bản tích hợp đầy đủ, kết quả E2E                   | EHR tích hợp nền tảng; AI và E2E chưa có                                                                                                                              |
> | 11   | AWS EC2/ECS, RDS, S3, Redis; Terraform hoặc CDK; HTTPS, secrets; backup  | Hệ thống trên AWS, cấu hình IaC, tài liệu hạ tầng  | CDK staging, S3 Binary, BootstrapTask khởi tạo database và runbook deploy lần đầu đã có; chưa deploy hoặc thử restore                                                 |
> | 12   | CI/CD GitHub Actions; CloudWatch; load, API, security test               | Pipeline CD, dashboard giám sát, báo cáo hiệu năng | CI (Quality/Integration/Infra) xanh; workflow CD qua OIDC, alarm, dashboard, budget, WAF, autoscaling đã khai báo, chưa có run trên AWS; load/security test còn thiếu |
> | 13   | Sửa lỗi, kiểm thử hồi quy, tối ưu, hoàn thiện tài liệu                   | Bản ổn định, tài liệu kỹ thuật                     | Chưa bắt đầu                                                                                                                                                          |
> | 14   | Nghiệm thu, báo cáo, slide, video demo, dữ liệu mẫu                      | Bản cuối trên cloud, hồ sơ bàn giao                | Chưa bắt đầu                                                                                                                                                          |
> 
> ## Chi tiết đã có (tuần 5–11)
> 
> - Đăng nhập PKCE, phiên, logout thu hồi Login; phân quyền Admin/Doctor/Patient bằng AccessPolicy upstream.
> - Admin mời tài khoản, khóa/mở membership; CRUD, tìm kiếm, xóa mềm Patient; quản lý Practitioner cơ bản.
> - Schedule/Slot FHIR; Patient đặt/hủy/đổi lịch cơ bản; staff tạo Slot một lần và lịch lặp; có waitlist date preference và các thao tác hủy/đổi series.
> - Repository chặn lịch trùng theo Practitioner, Slot/Schedule validation, khóa ghi đồng thời và giới hạn hủy.
> - Encounter, Condition, Observation, MedicationRequest, MedicationStatement, MedicationAdministration và AllergyIntolerance có API/lifecycle nền tảng; EHR page hỗ trợ ghi và Patient đọc lịch sử.
> - AWS CDK khai báo ECS/Fargate, RDS, Redis, S3, HTTPS/DNS, Secrets Manager, backup cơ bản và CloudWatch; S3 Binary storage nối vào API task role.
> - Docker Compose chạy local; CI có quality và integration workflow. AWS stack chưa deploy; lần làm việc này không chạy test.
> 
> Phần còn thiếu: xử lý ngoại lệ/ngày lễ cho lịch lặp, giao diện quản lý tài liệu, AI runtime, cloud deployment, restore drill, hardening trong app (rate limit, request log, healthcheck sâu) và load/security test. Trạng thái đợt hoàn thiện và việc tiếp theo: [HANDOFF](operations/HANDOFF.md).
> 

## TODO

- TBD: remaining sections
- TBD: review with team
