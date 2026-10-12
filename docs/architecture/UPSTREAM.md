# Nguồn mã và cách tách Medplum

Upstream: https://github.com/medplum/medplum, commit `dbaac8c2e13c3fb2b61059d413587ba8bb4e22c0`, package version 5.2.7. LICENSE và NOTICE giữ ở root. Repo nhóm kế thừa mã upstream; commit phản ánh ngày nhập/tích hợp thực tế.

## Tái sử dụng

AWS CDK baseline riêng trong `infra/aws` được điều chỉnh từ các construct/pattern trong `medplum/packages/cdk` tại upstream commit `9cefcc93856c171cfacc630c7e8a66905919809f` (Medplum 5.2.14). Baseline này dùng Docker target và cấu hình của Smart Hospital; không nâng dependency runtime của ứng dụng khỏi 5.2.7, và không mang theo Medplum Bots hoặc workers.

S3 Binary storage, FHIR binary streaming handler và signed `/storage` route được nhập từ Medplum 5.2.14 tại cùng commit, rồi kết nối vào storage loader 5.2.7 và AWS ECS task role của dự án. Route lưu trữ được điều chỉnh để đọc đúng object theo `versionId`. `docs/architecture/aws-storage-source.json` lưu source path và SHA-256 từng file. Manifest nền 5.2.7 vẫn chỉ mô tả source snapshot của runtime.

Source backend gồm auth/password/PKCE/token/logout, project/membership/policy, PostgreSQL repository, tìm kiếm, lookup, validation, audit, Redis cache, schema migration và seed FHIR definitions. SDK/core, fhir-router, definitions, fhirtypes và React components dùng dependency npm 5.2.7 được khóa trong package-lock, không nhập toàn bộ monorepo.

Frontend khởi tạo theo mẫu Medplum app: MedplumClient, provider, Mantine, router; SignInForm dùng component upstream. Nhóm bổ sung dashboard, trang quản lý và cấu hình cho phạm vi đồ án. Manifest ghi file có đối ứng upstream và hash để kiểm tra nguồn gốc.

## Điều chỉnh

- App/router mở auth, invite quản trị, Patient/Practitioner, Organization/HealthcareService/PractitionerRole, Appointment/Schedule/Slot và API Encounter/Condition/Observation/MedicationRequest/MedicationStatement/MedicationAdministration/AllergyIntolerance; app có danh mục Khoa/Dịch vụ, phân công bác sĩ qua PractitionerRole, quản lý membership và trang EHR cơ bản cho ghi/đọc resource. Cập nhật ProjectMembership được tuần tự hóa để không thể hạ quyền/ngừng Admin cuối cùng. Chưa có đầy đủ vòng đời EHR hoặc kiểm tra tương tác thuốc-dị ứng. Không mở AI/Bot, bulk data, HL7/DICOM hoặc SCIM.
- Repository giữ CRUD, policy, transaction, search, history; bỏ hook Bot pre-commit và background/subscription/WebSocket jobs. Không có worker giả thay thế.
- Config giữ file/env; local/Docker dùng filesystem cùng signed `/storage` route, AWS dùng S3 Binary backend với multipart upload và URL tải có thời hạn; FHIR Binary API stream upload qua server. Không nhập Azure/GCS, cloud email, CloudFront distribution hoặc Bot/Lambda runtime. Chưa có giao diện quản lý tài liệu cho người dùng.
- Giữ chuỗi schema nền upstream để repository/search/validator làm việc đúng. Không giữ bộ data-upgrade/worker dành cho Medplum cũ. Chỉ hỗ trợ database local mới của dự án, không nâng cấp database Medplum đang vận hành.
- Definitions, bảng schema và kiểu dùng chung còn có resource của các tuần sau. API whitelist mở Organization/HealthcareService và Encounter/Condition/Observation/MedicationRequest/MedicationStatement/MedicationAdministration/AllergyIntolerance và app có danh mục khoa cùng giao diện EHR cơ bản; form Encounter hỗ trợ tham chiếu Appointment đã hoàn tất; kiểm tra tương tác thuốc-dị ứng, tính nhất quán, upload tài liệu và các workflow lâm sàng đầy đủ chưa triển khai.
- Lint tập trung code nhóm; code kế thừa được typecheck/build và kiểm thử tích hợp. Format có thể làm hash khác bản gốc dù logic giữ nguyên.

- Form EHR ghi dấu hiệu sinh tồn bằng Observation LOINC/UCUM; huyết áp giữ hai component tâm thu/tâm trương trong một resource. Một lượt ghi gửi tất cả Observation trong FHIR transaction; UI hỗ trợ đọc và sửa component huyết áp.
- Policy backend thu hẹp dữ liệu Patient/clinical cho Practitioner theo Patient.generalPractitioner; Admin quản lý phân công trong Patient editor. Chỉ dùng AccessPolicy đã có, không thay authorization bằng ẩn menu.
- Patient tự cập nhật contact details qua policy FHIR; repository khôi phục read-only fields theo hiện hữu, kể cả giá trị falsy.
- Appointment check-in được nối tới Encounter: staff bắt đầu Encounter từ lịch arrived/fulfilled qua transaction server-side có kiểm tra Practitioner được gán và chống tạo trùng.
- Encounter lifecycle dùng `$record`, `$update-details`, `$add-note`, `$cancel` và `$complete` server-side; kiểm tra Patient assignment, project, Practitioner được phân công/tham gia hoặc Admin, trạng thái và thời gian, khóa ghi Encounter/Appointment, yêu cầu lý do chỉnh sửa/hủy và lưu actor cùng audit note. Tạo từ Appointment và bắt đầu từ lịch dùng chung khóa để chống Encounter trùng.
- Appointment outcome (fulfilled/noshow) dùng operation server-side có khóa theo Appointment, kiểm tra actor, project, trạng thái và thời gian trước khi ghi kết quả/lý do audit.
- MedicationStatement CRUD của Practitioner được chuyển sang operation server-side để kiểm tra Patient được gán, tính nhất quán Encounter/MedicationRequest và actor audit; policy chặn ghi trực tiếp.
- MedicationStatement `$update-status` cho phép staff đánh dấu bản ghi nhập nhầm (`entered-in-error`) kèm lý do/audit mà vẫn giữ nguyên nội dung gốc; bản ghi này trở thành chỉ đọc. `$record` đóng dấu note đầu vào theo Practitioner đã xác thực và thời điểm server.
- MedicationRequest kê đơn và cập nhật vòng đời chuyển sang operation server-side có assignment/Encounter validation, rà soát AllergyIntolerance medication đang active, xác nhận người kê và audit; policy chặn Practitioner ghi trực tiếp.
- AllergyIntolerance create/review chuyển sang operation server-side có assignment check, lock và audit reason; policy chặn Practitioner ghi trực tiếp.
- Condition recording/review chuyển sang `$record`/`$review`: Patient assignment, liên kết Encounter cùng Patient, chuyển trạng thái có ràng buộc (gồm `entered-in-error`), lý do bắt buộc, per-resource lock/version guard và Practitioner audit; policy giữ Patient read-only và chặn CRUD trực tiếp.
- AllergyIntolerance recording/review dùng `$record`/`$review`, kiểm tra Patient assignment, per-resource lock/version guard, lý do và Practitioner audit; bản ghi nhập nhầm được đánh dấu `entered-in-error` mà không xóa lịch sử.
- MedicationAdministration recording mở rộng `$record` để ghi trạng thái `not-done` với lý do bắt buộc, không ghi dosage/performer như liều đã dùng; `$update` vẫn giữ bản gốc và chỉ đánh dấu completed/not-done là nhập nhầm dưới lock và actor audit.
- MedicationRequest không được đánh dấu `entered-in-error` khi còn MedicationAdministration hợp lệ liên kết; thao tác ghi MedicationAdministration lấy cùng per-request lock để tuần tự hóa hai thay đổi.
- Observation ghi đơn lẻ hoặc batch 1–100 dùng `$record` nguyên tử; `$update` xử lý amended/entered-in-error dưới lock, assignment/project validation và actor/reason audit. Policy chặn ghi CRUD trực tiếp để giữ history Patient read-only.
- AccessPolicy chặn FHIR CRUD writes cho Encounter, Condition, Observation, MedicationRequest, MedicationStatement, MedicationAdministration và AllergyIntolerance trên mọi role; resource được ghi qua operation lifecycle có kiểm tra/audit.
- Waitlist Appointment hỗ trợ khoảng ngày mong muốn theo timezone IANA của Patient; cập nhật request cùng dịch vụ idempotent, lọc Slot phía staff và kiểm tra lại preference trong operation server-side.
- Staff Appointment cancellation chuyển từ transaction do client dựng sang operation server-side có role/assignment check, lý do bắt buộc, khóa theo Appointment và cập nhật Slot nguyên tử.
- Recurring Slot rule lưu timezone IANA và tạo interval theo giờ địa phương của zone đó thay vì timezone hiện tại của trình duyệt; giờ địa phương không tồn tại khi chuyển DST bị bỏ qua.
- Series lịch lặp được lưu bằng nested FHIR Extension trên Schedule, hiển thị và chỉnh sửa cả khi không còn Slot trống; thay quy tắc cùng các Slot tương lai bằng transaction có giới hạn, hủy rule theo batch và giữ Slot đã đặt.
- Recurring Slot series được phát hiện lại từ identifier đã lưu trên FHIR Slot và Schedule, thay danh sách 20 series trong sessionStorage; staff tra cứu, thay hoặc ngừng Slot trống tương lai sau khi đăng nhập lại.
- FHIR route của dự án bật xử lý transaction (`config.transactions`) cho mọi Bundle `transaction`, nên đặt lịch, ghi sinh hiệu theo lô, lịch lặp và tắt Schedule là nguyên tử. Bộ dựng output operation đặt tham số kiểu resource vào `Parameters.parameter.resource` thay cho `value[x]`.
- Tìm kiếm nội bộ trong repository (Admin cuối cùng, Slot trống tương lai) và kiểm tra chồng lấn lịch dùng `filters`/`parseSearchRequest` để lọc đúng theo project, Practitioner, Schedule và Slot. Kiểm tra chồng lấn Slot bỏ qua Appointment đang đặt chính Slot đó.
- Operation lâm sàng tạo resource qua system repository gắn `meta.project` của người gọi; lifecycle Encounter và `$start-encounter` ghi qua system repository sau khi tự kiểm tra project, Practitioner và phân công, vì policy chặn ghi CRUD trực tiếp. Lỗi quyền trả 403 với thông điệp cụ thể. Audit note của Encounter/Appointment lưu ở extension `urn:smart-hospital:audit-note` vì R4 không có phần tử `note`.
- Bỏ chú thích kế thừa về client OAuth chuẩn không dùng trong dự án ở `oauth/clients.ts`.

`upstream-manifest.json` ghi path/hash của baseline runtime 5.2.7; `aws-storage-source.json` ghi riêng module S3 từ 5.2.14. `scripts/extract-upstream.mjs` là công cụ tham khảo dependency khi nhập; chạy app không cần checkout Medplum bên cạnh. Khi phát triển tuần sau, bổ sung từng module và cập nhật provenance tương ứng.
