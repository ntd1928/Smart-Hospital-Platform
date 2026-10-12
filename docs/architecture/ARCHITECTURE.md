# Kiến trúc Smart Hospital Platform

> Draft - work in progress

Tài liệu mô tả kiến trúc ứng dụng hiện tại chạy local bằng Docker và phần AWS staging được khai báo bằng CDK nhưng chưa deploy. Lộ trình cùng trạng thái từng tuần nằm ở [PLAN](../PLAN.md).

## Kiến trúc hiện tại

```mermaid
flowchart TD
  U[Admin / Doctor / Patient] --> WEB[Nginx + React SPA :3000]
  WEB --> SDK[Medplum SDK + SignInForm]
  SDK --> API[Express :8103]
  API --> AUTH[Auth PKCE / token / membership]
  API --> FHIR[FHIR Router: Patient / Practitioner / Schedule / Slot / Appointment / Encounter / Condition / Observation]
  AUTH --> REPO[Repository + AccessPolicy + validation]
  FHIR --> REPO
  REPO --> APPT[Appointment rules: overlap check, practitioner lock, cancel rules]
  REPO --> PG[(PostgreSQL 16)]
  REPO --> R[(Redis 7: cache / auth)]
```

Backend là bản tách modular monolith Medplum 5.2.7. Chế độ demo chạy toàn bộ stack Docker: Nginx phục vụ SPA build bằng Vite, API Node, PostgreSQL và Redis. Seed chạy một lần trước API, chờ database/cache healthy; API chờ seed thành công, web chờ API healthy. Dữ liệu nằm trong named volumes, không bake vào image. Chế độ phát triển có thể chạy API/Vite trên host, chỉ database/cache trong Docker. Chưa triển khai cloud hoặc worker nghiệp vụ. Xem [Docker](../development/DOCKER.md).

| Thành phần | Vị trí                            | Vai trò                                                                                                                       |
| ---------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Web        | `packages/app`, image `web`       | React/TypeScript SPA, dashboard theo vai trò, màn hình bệnh nhân và lịch hẹn                                                  |
| API        | `packages/server`, image `server` | Express, auth/OAuth, FHIR router, repository, luật lịch hẹn                                                                   |
| Seed       | `scripts/seed.ts`, image `seed`   | Tạo project, tài khoản demo, Patient, Schedule/Slot, Appointment mẫu; trên AWS chạy qua BootstrapTask (`SEED_TARGET=staging`) |
| PostgreSQL | service `postgres`                | Lưu FHIR resource, lịch sử phiên bản, bảng lookup; REPEATABLE READ mặc định                                                   |
| Redis      | service `redis`                   | Cache, phiên đăng nhập; bật AOF                                                                                               |

AWS staging baseline nằm trong `infra/aws` và được mô tả bởi CDK; chưa có stack hosted. Khi triển khai, Route 53 trỏ hai hostname HTTPS tới cùng ALB. ALB định tuyến hostname ứng dụng và API tới hai ECS/Fargate service chạy trong private subnets. API kết nối PostgreSQL RDS và Redis trong isolated subnets. Upload FHIR Binary được stream qua API vào bucket S3; API trả URL download S3 có thời hạn. Task role chỉ đọc/ghi/xóa object dưới `binary/*`, CORS chỉ cho phép hostname app. Local/Docker dùng signed `/storage` route và filesystem. Database mới được khởi tạo bằng ECS task chạy một lần (`BootstrapTask`) trong private subnet trước khi nâng số task API/web; API và bootstrap xác thực TLS RDS bằng CA bundle công khai qua `NODE_EXTRA_CA_CERTS`. App chưa có giao diện tài liệu. Xem [AWS CDK](../../infra/aws/README.md).

## Dữ liệu

User chứa tài khoản và password bcrypt hash. ProjectMembership nối User, Project và profile. Practitioner là profile nhân viên; admin flag và AccessPolicy xác định quyền quản trị. Patient là hồ sơ bệnh nhân, có thể chưa có tài khoản. CRUD Patient không tự tạo User; invite Patient tạo User/profile/membership liên kết.

Schedule gắn với Practitioner; Slot thuộc Schedule và có trạng thái `free`/`busy`. Appointment.participant.actor tham chiếu Patient/Practitioner, Appointment.slot tham chiếu Slot đã đặt. Repository kiểm tra khoảng thời gian chồng lấn giữa Appointment, giữa Slot trên các Schedule active của cùng Practitioner và giữa Slot với Appointment active, dùng transaction lock theo Practitioner. Admin gán Patient.generalPractitioner; backend áp dụng tiêu chí đó cho Patient và các resource lâm sàng đang mở qua policy trước khi thực hiện search/read/write. Doctor không thể tạo Patient hoặc sửa trường generalPractitioner; Admin có thể phân công tại hồ sơ Patient. Patient chỉ đọc và cập nhật hồ sơ của chính mình, với phone/email/address là các trường được sửa; backend khôi phục các trường bị khóa kể cả khi giá trị ban đầu là false hoặc 0. Staff có thể bắt đầu Encounter từ Appointment arrived/fulfilled; thao tác server-side xác minh Patient, Practitioner được phân công và tạo Encounter liên kết theo transaction khóa Appointment, trả Encounter đã liên kết nếu yêu cầu được gửi lại.

Appointment sau giờ hẹn có thể được staff ghi nhận fulfilled hoặc noshow kèm lý do audit trong comment; các lần hủy tương lai giải phóng Slot và cập nhật Appointment trong cùng transaction. Resource lưu JSON serialized trong cột content kiểu TEXT, cùng cột tìm kiếm và lookup. Bảng Resource_History lưu phiên bản. Resource/history/lookup được ghi trong transaction. Xóa mềm trả 410 khi đọc bản hiện tại. API FHIR đã mở Encounter, Condition, Observation, MedicationRequest, MedicationStatement và AllergyIntolerance; app có trang hồ sơ cơ bản, bản tóm tắt để in hoặc xuất thành FHIR R4 document Bundle preliminary từ FHIR resource đã tải, staff ghi resource và Patient đọc lịch sử theo policy/compartment. Bundle đặt Composition đầu tiên, liên kết các section tới tài nguyên có trong hồ sơ xuất và không tải vượt quyền hiện tại. Encounter đang diễn ra cho phép sửa thời gian bắt đầu và lý do khám; thay đổi được lưu vào audit note (extension `urn:smart-hospital:audit-note` chứa Annotation, vì Encounter R4 không có `note`) kèm thời điểm và người thực hiện. Ghi chú Encounter có nhãn diễn biến, đánh giá, kế hoạch hoặc thủ thuật trong nội dung Annotation và hiển thị cùng thời điểm/người ghi. Observation có thể được staff sửa về trạng thái amended hoặc đánh dấu entered-in-error; lý do, giá trị trước/sau khi sửa và người thao tác được lưu vào note, giữ nguyên nội dung gốc khi đánh dấu nhập nhầm. EHR rà soát tham chiếu giữa Encounter, Appointment, Condition, Observation, MedicationRequest và MedicationStatement trong dữ liệu đã tải; tham chiếu chưa tải chỉ là cảnh báo, có thể do quyền truy cập. Condition hỗ trợ xác nhận, bác bỏ, tạm ngưng, tái hoạt và giải quyết; các chuyển trạng thái cần lý do và được lưu vào note audit. Kê đơn và đối soát thuốc lưu liều dạng Quantity, đường dùng và tần suất trong dosage, đồng thời giữ hướng dẫn văn bản tự do; MedicationStatement lưu nguồn bệnh nhân/nhân viên, có thể liên kết MedicationRequest và giữ audit note khi đổi trạng thái. MedicationRequest operations xác minh Practitioner/Patient/Encounter, bắt buộc xác nhận rà soát dị ứng; so khớp tên AllergyIntolerance medication đang hoạt động được ghi audit-side server. Không kiểm tra thành phần, phản ứng chéo hay tương tác. Staff có thể kê thuốc, đối soát thuốc đang dùng/đã ngừng và ghi nhận dị ứng; hồ sơ hiển thị cảnh báo dị ứng đang hoạt động. Form Encounter cho phép tham chiếu Appointment đã hoàn tất; chưa có kiểm tra tương tác thuốc-dị ứng lâm sàng, tính nhất quán lâm sàng toàn diện hoặc lưu tài liệu cloud. Lịch sử phiên bản dữ liệu khác với lịch sử khám bệnh EHR.

## Lịch hẹn

Admin/Doctor đặt lịch từ Slot trống; Patient chỉ xem lịch trong compartment cá nhân. Đặt lịch gửi một FHIR transaction Bundle nguyên tử: cập nhật Slot thành `busy` và tạo Appointment; kiểm tra chồng lấn Slot bỏ qua chính Appointment đặt Slot đó. Hủy lịch cập nhật Appointment thành `cancelled` và trả Slot về `free` trong cùng transaction.

Repository áp luật cho mọi create/update Appointment có người dùng xác thực, kể cả khi gọi FHIR API trực tiếp:

1. Khóa `pg_advisory_xact_lock` theo project và từng Practitioner tham gia, để hai lượt đặt song song cho cùng bác sĩ chạy tuần tự.
2. Từ chối Appointment có khoảng thời gian giao với lịch đang hoạt động của cùng Practitioner. Lịch `cancelled`, `entered-in-error`, `fulfilled`, `noshow` không tính là trùng.
3. Chỉ cho chuyển sang `cancelled` lịch chưa diễn ra, đang ở `proposed`, `pending`, `booked` hoặc `waitlist`.

Endpoint và mã lỗi nằm ở [API](API.md).

## Old notes (outdated)

>   FHIR --> REPO
>   REPO --> APPT[Appointment rules: overlap check, practitioner lock, cancel rules]
>   REPO --> PG[(PostgreSQL 16)]
>   REPO --> R[(Redis 7: cache / auth)]
> ```
> 
> Backend là bản tách modular monolith Medplum 5.2.7. Chế độ demo chạy toàn bộ stack Docker: Nginx phục vụ SPA build bằng Vite, API Node, PostgreSQL và Redis. Seed chạy một lần trước API, chờ database/cache healthy; API chờ seed thành công, web chờ API healthy. Dữ liệu nằm trong named volumes, không bake vào image. Chế độ phát triển có thể chạy API/Vite trên host, chỉ database/cache trong Docker. Chưa triển khai cloud hoặc worker nghiệp vụ. Xem [Docker](../development/DOCKER.md).
> 
> | Thành phần | Vị trí                            | Vai trò                                                                                                                       |
> | ---------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
> | Web        | `packages/app`, image `web`       | React/TypeScript SPA, dashboard theo vai trò, màn hình bệnh nhân và lịch hẹn                                                  |
> | API        | `packages/server`, image `server` | Express, auth/OAuth, FHIR router, repository, luật lịch hẹn                                                                   |
> | Seed       | `scripts/seed.ts`, image `seed`   | Tạo project, tài khoản demo, Patient, Schedule/Slot, Appointment mẫu; trên AWS chạy qua BootstrapTask (`SEED_TARGET=staging`) |
> | PostgreSQL | service `postgres`                | Lưu FHIR resource, lịch sử phiên bản, bảng lookup; REPEATABLE READ mặc định                                                   |
> | Redis      | service `redis`                   | Cache, phiên đăng nhập; bật AOF                                                                                               |
> 
> AWS staging baseline nằm trong `infra/aws` và được mô tả bởi CDK; chưa có stack hosted. Khi triển khai, Route 53 trỏ hai hostname HTTPS tới cùng ALB. ALB định tuyến hostname ứng dụng và API tới hai ECS/Fargate service chạy trong private subnets. API kết nối PostgreSQL RDS và Redis trong isolated subnets. Upload FHIR Binary được stream qua API vào bucket S3; API trả URL download S3 có thời hạn. Task role chỉ đọc/ghi/xóa object dưới `binary/*`, CORS chỉ cho phép hostname app. Local/Docker dùng signed `/storage` route và filesystem. Database mới được khởi tạo bằng ECS task chạy một lần (`BootstrapTask`) trong private subnet trước khi nâng số task API/web; API và bootstrap xác thực TLS RDS bằng CA bundle công khai qua `NODE_EXTRA_CA_CERTS`. App chưa có giao diện tài liệu. Xem [AWS CDK](../../infra/aws/README.md).
> 
> ## Dữ liệu
> 
> User chứa tài khoản và password bcrypt hash. ProjectMembership nối User, Project và profile. Practitioner là profile nhân viên; admin flag và AccessPolicy xác định quyền quản trị. Patient là hồ sơ bệnh nhân, có thể chưa có tài khoản. CRUD Patient không tự tạo User; invite Patient tạo User/profile/membership liên kết.
> 
> Schedule gắn với Practitioner; Slot thuộc Schedule và có trạng thái `free`/`busy`. Appointment.participant.actor tham chiếu Patient/Practitioner, Appointment.slot tham chiếu Slot đã đặt. Repository kiểm tra khoảng thời gian chồng lấn giữa Appointment, giữa Slot trên các Schedule active của cùng Practitioner và giữa Slot với Appointment active, dùng transaction lock theo Practitioner. Admin gán Patient.generalPractitioner; backend áp dụng tiêu chí đó cho Patient và các resource lâm sàng đang mở qua policy trước khi thực hiện search/read/write. Doctor không thể tạo Patient hoặc sửa trường generalPractitioner; Admin có thể phân công tại hồ sơ Patient. Patient chỉ đọc và cập nhật hồ sơ của chính mình, với phone/email/address là các trường được sửa; backend khôi phục các trường bị khóa kể cả khi giá trị ban đầu là false hoặc 0. Staff có thể bắt đầu Encounter từ Appointment arrived/fulfilled; thao tác server-side xác minh Patient, Practitioner được phân công và tạo Encounter liên kết theo transaction khóa Appointment, trả Encounter đã liên kết nếu yêu cầu được gửi lại.
> 
> Appointment sau giờ hẹn có thể được staff ghi nhận fulfilled hoặc noshow kèm lý do audit trong comment; các lần hủy tương lai giải phóng Slot và cập nhật Appointment trong cùng transaction. Resource lưu JSON serialized trong cột content kiểu TEXT, cùng cột tìm kiếm và lookup. Bảng Resource_History lưu phiên bản. Resource/history/lookup được ghi trong transaction. Xóa mềm trả 410 khi đọc bản hiện tại. API FHIR đã mở Encounter, Condition, Observation, MedicationRequest, MedicationStatement và AllergyIntolerance; app có trang hồ sơ cơ bản, bản tóm tắt để in hoặc xuất thành FHIR R4 document Bundle preliminary từ FHIR resource đã tải, staff ghi resource và Patient đọc lịch sử theo policy/compartment. Bundle đặt Composition đầu tiên, liên kết các section tới tài nguyên có trong hồ sơ xuất và không tải vượt quyền hiện tại. Encounter đang diễn ra cho phép sửa thời gian bắt đầu và lý do khám; thay đổi được lưu vào audit note (extension `urn:smart-hospital:audit-note` chứa Annotation, vì Encounter R4 không có `note`) kèm thời điểm và người thực hiện. Ghi chú Encounter có nhãn diễn biến, đánh giá, kế hoạch hoặc thủ thuật trong nội dung Annotation và hiển thị cùng thời điểm/người ghi. Observation có thể được staff sửa về trạng thái amended hoặc đánh dấu entered-in-error; lý do, giá trị trước/sau khi sửa và người thao tác được lưu vào note, giữ nguyên nội dung gốc khi đánh dấu nhập nhầm. EHR rà soát tham chiếu giữa Encounter, Appointment, Condition, Observation, MedicationRequest và MedicationStatement trong dữ liệu đã tải; tham chiếu chưa tải chỉ là cảnh báo, có thể do quyền truy cập. Condition hỗ trợ xác nhận, bác bỏ, tạm ngưng, tái hoạt và giải quyết; các chuyển trạng thái cần lý do và được lưu vào note audit. Kê đơn và đối soát thuốc lưu liều dạng Quantity, đường dùng và tần suất trong dosage, đồng thời giữ hướng dẫn văn bản tự do; MedicationStatement lưu nguồn bệnh nhân/nhân viên, có thể liên kết MedicationRequest và giữ audit note khi đổi trạng thái. MedicationRequest operations xác minh Practitioner/Patient/Encounter, bắt buộc xác nhận rà soát dị ứng; so khớp tên AllergyIntolerance medication đang hoạt động được ghi audit-side server. Không kiểm tra thành phần, phản ứng chéo hay tương tác. Staff có thể kê thuốc, đối soát thuốc đang dùng/đã ngừng và ghi nhận dị ứng; hồ sơ hiển thị cảnh báo dị ứng đang hoạt động. Form Encounter cho phép tham chiếu Appointment đã hoàn tất; chưa có kiểm tra tương tác thuốc-dị ứng lâm sàng, tính nhất quán lâm sàng toàn diện hoặc lưu tài liệu cloud. Lịch sử phiên bản dữ liệu khác với lịch sử khám bệnh EHR.
> 
> ## Lịch hẹn
> 
> Admin/Doctor đặt lịch từ Slot trống; Patient chỉ xem lịch trong compartment cá nhân. Đặt lịch gửi một FHIR transaction Bundle nguyên tử: cập nhật Slot thành `busy` và tạo Appointment; kiểm tra chồng lấn Slot bỏ qua chính Appointment đặt Slot đó. Hủy lịch cập nhật Appointment thành `cancelled` và trả Slot về `free` trong cùng transaction.
> 
> Repository áp luật cho mọi create/update Appointment có người dùng xác thực, kể cả khi gọi FHIR API trực tiếp:
> 
> 1. Khóa `pg_advisory_xact_lock` theo project và từng Practitioner tham gia, để hai lượt đặt song song cho cùng bác sĩ chạy tuần tự.
> 2. Từ chối Appointment có khoảng thời gian giao với lịch đang hoạt động của cùng Practitioner. Lịch `cancelled`, `entered-in-error`, `fulfilled`, `noshow` không tính là trùng.
> 3. Chỉ cho chuyển sang `cancelled` lịch chưa diễn ra, đang ở `proposed`, `pending`, `booked` hoặc `waitlist`.
> 
> Endpoint và mã lỗi nằm ở [API](API.md).
> 

## TODO

- TBD: remaining sections
- TBD: review with team
