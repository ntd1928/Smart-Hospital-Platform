# Business Requirements Document (BRD)

**Tên dự án:** Smart Hospital Platform — Hệ thống Quản lý Y tế Số
**Phiên bản:** v1.0
**Ngày cập nhật:** 2026-12-07
**Người lập / Nhóm thực hiện:** Nhóm Smart Hospital Platform (phân vai A–D theo [CONTRIBUTING](../CONTRIBUTING.md))
**Trạng thái:** In Review

---

## 1. Thông tin tài liệu & Lịch sử thay đổi (Document Control)

| Phiên bản | Ngày       | Tác giả                      | Mô tả thay đổi                                                                       |
| :-------- | :--------- | :--------------------------- | :----------------------------------------------------------------------------------- |
| 1.0       | 2026-12-07 | Nhóm Smart Hospital Platform | Chốt phạm vi MVP, luồng E2E, AI Assistant, giả định tải, NFR đo được và rủi ro dự án |

Quy ước trong tài liệu:

- **Giả định**: con số nhóm đặt ra để thiết kế và kiểm thử, chưa khảo sát thực tế.
- **Mục tiêu**: ngưỡng phải đạt; chỉ ghi "đạt" khi có kết quả đo trên môi trường staging.
- **Đã có / Cần làm**: trạng thái mã nguồn trên nhánh `main` tại ngày cập nhật; "đã có" chưa đồng nghĩa đã kiểm chứng trên cloud.

Tài liệu yêu cầu môn học được lưu tại [requirements.md](requirements.md). BRD này trả lời trực tiếp nhóm câu hỏi nghiệp vụ (1–3) và đặt đầu vào cho nhóm câu hỏi kỹ thuật (4–12) của buổi Architecture Defense.

---

## 2. Tổng quan dự án & Bài toán nghiệp vụ (Executive Summary & Business Problem)

### 2.1. Bối cảnh & Vấn đề hiện tại (Problem Statement)

Đối tượng: bệnh viện hoặc phòng khám đa khoa quy mô vừa (khoảng 50 bác sĩ, 20 khoa/dịch vụ, 1.500 lượt hẹn khám mỗi ngày).

**Thực trạng (As-Is):**

| Điểm nghẽn                      | Mô tả                                                                                                                                            |
| :------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------- |
| Đặt lịch thủ công               | Bệnh nhân gọi điện hoặc đến quầy; lễ tân tra lịch bác sĩ trên sổ hoặc bảng tính dùng chung. Hai người cùng xếp một khung giờ dẫn tới trùng lịch. |
| Chọn sai chuyên khoa            | Bệnh nhân không biết triệu chứng của mình thuộc khoa nào, phải chuyển khoa sau khi đã chờ khám.                                                  |
| Hồ sơ phân tán                  | Sinh hiệu, chẩn đoán, dị ứng nằm ở nhiều nơi (giấy, phần mềm khoa, tệp scan). Bác sĩ phải tự ghép thông tin trước mỗi lượt khám.                 |
| Không truy vết thay đổi         | Bảng tính và giấy không lưu ai sửa gì, lúc nào, vì sao. Khi có sai sót không xác định được phiên bản đúng.                                       |
| Phân quyền lỏng                 | Bảng tính dùng chung cho phép bất kỳ ai có tệp đều xem toàn bộ dữ liệu bệnh nhân.                                                                |
| Bệnh nhân không có kênh tra cứu | Bệnh nhân phải giữ giấy tờ hoặc quay lại cơ sở để hỏi kết quả lần khám trước.                                                                    |

**Tác động của vấn đề** (ước lượng của nhóm, chưa khảo sát thực tế):

| Tác động                        | Ước lượng                                                                                                       |
| :------------------------------ | :-------------------------------------------------------------------------------------------------------------- |
| Thời gian lễ tân xử lý đặt lịch | 3–5 phút mỗi cuộc gọi; với 1.500 lượt/ngày tương đương 75–125 giờ công/ngày                                     |
| Thời gian bác sĩ chuẩn bị khám  | 3–5 phút đọc lại hồ sơ mỗi lượt; với 30 lượt/bác sĩ/ngày tương đương 1,5–2,5 giờ/bác sĩ/ngày                    |
| Trùng lịch                      | Mỗi lần trùng gây một bệnh nhân phải chờ hoặc dời lịch, ảnh hưởng trực tiếp trải nghiệm và công suất phòng khám |
| Rủi ro dữ liệu                  | Dữ liệu sức khỏe là dữ liệu cá nhân nhạy cảm; lộ dữ liệu gây thiệt hại pháp lý và uy tín                        |

### 2.2. Giải pháp đề xuất (Proposed Solution)

Smart Hospital Platform là ứng dụng web chạy trên cloud, số hóa trọn vẹn **một luồng khám bệnh ngoại trú**: bệnh nhân tự đặt lịch → nhân viên tiếp đón → bác sĩ khám và ghi hồ sơ → bệnh nhân xem lại kết quả. Một **AI Assistant** chỉ đọc hỗ trợ ba bước tốn thời gian nhất: chọn chuyên khoa, chuẩn bị trước khám và tra cứu hồ sơ.

| Điểm nghẽn (2.1)              | Cách giải quyết trong MVP                                                                                         |
| :---------------------------- | :---------------------------------------------------------------------------------------------------------------- |
| Đặt lịch thủ công, trùng lịch | Bệnh nhân tự chọn khung giờ trống; hệ thống khóa theo bác sĩ trong transaction để không thể có hai lịch giao nhau |
| Chọn sai chuyên khoa          | AI gợi ý chuyên khoa từ mô tả triệu chứng, chỉ trong danh sách dịch vụ đang hoạt động                             |
| Hồ sơ phân tán                | Một hồ sơ điện tử theo chuẩn HL7 FHIR R4; AI tóm tắt trước khám có trích dẫn nguồn                                |
| Không truy vết                | Mọi thay đổi lâm sàng có phiên bản, người thực hiện, thời điểm và lý do                                           |
| Phân quyền lỏng               | Phân quyền theo vai trò và theo phân công bác sĩ – bệnh nhân, kiểm tra ở backend                                  |
| Bệnh nhân không tra cứu được  | Cổng bệnh nhân xem lịch hẹn, lịch sử khám, hỏi đáp về hồ sơ của chính mình                                        |

**Giá trị cốt lõi so với bảng tính hoặc công cụ rời rạc:**

1. **Đúng khi đồng thời**: bảng tính không ngăn được hai người ghi cùng một ô; hệ thống bảo đảm bằng transaction và khóa.
2. **Phân quyền ở mức dữ liệu**: mỗi người chỉ thấy đúng phần dữ liệu được phép, kể cả khi gọi API trực tiếp.
3. **Truy vết đầy đủ**: lịch sử phiên bản và audit là bắt buộc trong y tế.
4. **Chuẩn liên thông**: dữ liệu theo FHIR R4 và các bộ mã LOINC/UCUM, có thể trao đổi với hệ thống khác.
5. **Vận hành được**: triển khai tự động, giám sát, cảnh báo và kiểm soát chi phí trên cloud.

---

## 3. Mục tiêu nghiệp vụ & Tiêu chí thành công (Business Objectives & Success Criteria)

| Mã mục tiêu | Mục tiêu nghiệp vụ                    | Chỉ số đo lường (KPI / Metric)                                                   | Ngưỡng đạt (Target)                             |
| :---------- | :------------------------------------ | :------------------------------------------------------------------------------- | :---------------------------------------------- |
| BO-01       | Tự động hóa trọn luồng khám ngoại trú | Tỉ lệ lượt chạy kiểm thử E2E tự động hoàn tất không lỗi trên staging             | ≥ 99% trên ≥ 100 lượt chạy                      |
| BO-02       | Loại bỏ trùng lịch                    | Số Appointment đang hoạt động giao nhau của cùng một bác sĩ                      | 0, kể cả khi 100 yêu cầu đặt cùng một khung giờ |
| BO-03       | Rút ngắn thời gian đặt lịch           | Thời gian bệnh nhân hoàn tất đặt lịch trên giao diện (từ đăng nhập tới xác nhận) | < 3 phút với kịch bản chuẩn                     |
| BO-04       | Rút ngắn thời gian chuẩn bị khám      | Thời gian từ khi bác sĩ yêu cầu tới khi có bản tóm tắt trước khám                | p95 < 10 giây                                   |
| BO-05       | Bảo vệ dữ liệu bệnh nhân              | Số lượt truy cập trái quyền thành công trong bộ kiểm thử phân quyền và AI        | 0                                               |
| BO-06       | Kiểm soát chi phí vận hành Cloud      | Tổng chi phí hạ tầng AWS/tháng ở mức tải cơ sở, chạy liên tục                    | ≤ 150 USD/tháng; cảnh báo ngân sách ở 80%       |
| BO-07       | Kiểm soát chi phí AI                  | Chi phí gọi LLM/tháng trên môi trường staging                                    | ≤ 10 USD/tháng, có hạn mức theo người dùng/ngày |
| BO-08       | Phát hành an toàn                     | Thời gian từ merge tới chạy trên staging; thời gian rollback                     | < 30 phút; < 10 phút                            |

Ngưỡng BO-06 và BO-07 là trần ngân sách đề xuất; nhóm có thể hạ thấp khi chốt ngân sách thực tế.

---

## 4. Các bên liên quan & Phân vai người dùng (Stakeholders & User Roles)

### 4.1. Các bên liên quan (Stakeholders)

| Bên liên quan                        | Vai trò với hệ thống              | Mối quan tâm chính                                                 |
| :----------------------------------- | :-------------------------------- | :----------------------------------------------------------------- |
| Ban giám đốc cơ sở y tế (chủ sở hữu) | Phê duyệt, chi trả vận hành       | Công suất khám, chi phí, tuân thủ bảo vệ dữ liệu                   |
| Quản trị hệ thống (Admin)            | Người dùng trực tiếp              | Quản lý tài khoản, khoa/dịch vụ, phân công, lịch làm việc          |
| Bác sĩ / nhân viên y tế              | Người dùng trực tiếp              | Lịch khám đúng, hồ sơ đầy đủ, ghi nhanh, có hỗ trợ tóm tắt         |
| Bệnh nhân                            | Người dùng cuối                   | Đặt lịch dễ, biết chọn khoa, xem lại kết quả, dữ liệu được bảo mật |
| Bộ phận IT / Cloud (vận hành)        | Triển khai, giám sát, xử lý sự cố | Triển khai tự động, cảnh báo, khôi phục, chi phí                   |
| Nhà cung cấp dịch vụ (AWS, LLM)      | Phụ thuộc bên ngoài               | Hạ tầng và mô hình ngôn ngữ; nằm ngoài tầm kiểm soát trực tiếp     |
| Hội đồng đánh giá đồ án              | Người thẩm định                   | Kiến trúc có lý do, NFR đo được, xử lý lỗi, bảo mật, chi phí       |

### 4.2. Phân vai người dùng & Ma trận quyền hạn cấp nghiệp vụ (User Personas & Access Model)

| Vai trò (Role)          | Mô tả & Nhu cầu chính                                                                     | Dữ liệu được phép truy cập                                                                     | Hành động bị cấm (Boundary)                                                                                                         |
| :---------------------- | :---------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| Admin                   | Cấu hình khoa/dịch vụ, cấp và khóa tài khoản, phân công bác sĩ cho bệnh nhân và dịch vụ   | Toàn bộ dữ liệu trong project: tài khoản, danh mục, lịch, hồ sơ, lịch sử phiên bản             | Không tự khóa hoặc tự hạ quyền chính mình; không hạ quyền Admin cuối cùng; không sửa/xóa trực tiếp bản ghi lâm sàng ngoài quy trình |
| Doctor (bác sĩ)         | Quản lý lịch làm việc, check-in, khám, ghi sinh hiệu và chẩn đoán, xem tóm tắt trước khám | Bệnh nhân được phân công và dữ liệu lâm sàng của họ; lịch hẹn của chính mình; danh mục chỉ đọc | Không xem bệnh nhân chưa được phân công; không tự đổi phân công; không tạo Patient; không hủy lịch của bác sĩ khác                  |
| Patient (bệnh nhân)     | Tìm khung giờ trống, đặt/hủy/đổi lịch, xem lịch sử khám, hỏi đáp về hồ sơ của mình        | Chỉ dữ liệu trong hồ sơ của chính mình; danh sách dịch vụ và khung giờ trống                   | Không xem/sửa dữ liệu người khác; không sửa dữ liệu lâm sàng; chỉ được sửa điện thoại, email liên hệ, địa chỉ                       |
| AI Assistant (hệ thống) | Thành phần nội bộ hỗ trợ ba vai trò trên                                                  | Chỉ dữ liệu mà người dùng đang gọi có quyền đọc, đọc bằng chính phiên của người dùng đó        | Không ghi, sửa, xóa bất kỳ dữ liệu nào; không dùng quyền hệ thống; không gửi thông tin định danh ra nhà cung cấp LLM                |

Mọi giới hạn trên được kiểm tra ở backend; ẩn menu trên giao diện không được coi là cơ chế phân quyền.

---

## 5. Phạm vi dự án (Project Scope)

> _Nguyên tắc: Cắt gọn tối đa nhưng hoàn thiện trọn vẹn từ đầu đến cuối._

### 5.1. Trong phạm vi (In-Scope — MVP)

- **Luồng nghiệp vụ End-to-End: "Khám bệnh ngoại trú"** — bắt đầu khi bệnh nhân tìm khung giờ khám, kết thúc khi bệnh nhân xem được kết quả lượt khám đã hoàn tất.
- **Danh mục và lịch làm việc** phục vụ luồng: khoa/dịch vụ, phân công bác sĩ, khung giờ khám một lần hoặc lặp theo tuần.
- **Xác thực, phân quyền theo vai trò và theo phân công, ghi vết** (phiên bản, người thực hiện, lý do).
- **AI Assistant chỉ đọc** gồm ba kỹ năng: gợi ý chuyên khoa, tóm tắt trước khám có trích dẫn, hỏi đáp hồ sơ của chính bệnh nhân; mỗi kỹ năng có bộ đánh giá, timeout và phương án dự phòng không dùng AI.
- **Đính kèm tệp kết quả** (PDF) vào lượt khám, lưu ở object storage tách khỏi database.
- **Vận hành trên AWS**: hạ tầng dưới dạng mã, triển khai và rollback tự động, health check, log, metric, dashboard, cảnh báo, sao lưu và khôi phục, cảnh báo ngân sách.

Các tác vụ phụ trợ (AI, lưu tệp) được xử lý đồng bộ trong request với timeout và phương án dự phòng; MVP không dùng hàng đợi hay worker nền vì không bước nào trong luồng cần xử lý dài hạn.

### 5.2. Ngoài phạm vi (Out-of-Scope — Cố tình không làm ở giai đoạn MVP)

| Hạng mục loại bỏ                                                            | Lý do loại bỏ                                                                                             |
| :-------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------- |
| Chatbot tra cứu tài liệu y khoa (RAG), vector database                      | Cần kho tài liệu có giấy phép, pipeline xử lý và đánh giá y khoa riêng; không phục vụ trực tiếp luồng E2E |
| AI chẩn đoán, kê đơn, tự ghi hồ sơ; chép lời giọng nói; OCR tài liệu        | Rủi ro an toàn người bệnh và dữ liệu cao; không đủ dữ liệu chuẩn để đánh giá trong thời gian dự án        |
| Mở rộng quy trình thuốc (cấp phát, kiểm tra tương tác thuốc – dị ứng)       | Ngoài luồng khám chính; kiểm tra tương tác cần cơ sở dữ liệu dược chuyên ngành                            |
| Ngày lễ / ngoại lệ cho lịch lặp, danh sách chờ nâng cao                     | Không cần cho luồng chính; tăng độ phức tạp quy tắc lịch                                                  |
| Thông báo email/SMS nhắc lịch                                               | Thêm phụ thuộc bên thứ ba và chi phí; người dùng xem trạng thái trực tiếp trên ứng dụng                   |
| Thanh toán, bảo hiểm, viện phí                                              | Phụ thuộc cổng thanh toán và quy định riêng; ngoài luồng khám                                             |
| Tích hợp HL7v2, DICOM/PACS, đồng bộ người dùng SCIM, xuất dữ liệu hàng loạt | Tích hợp liên viện là giai đoạn sau; không cần cho một cơ sở                                              |
| Hàng đợi, worker nền, subscription, WebSocket thời gian thực                | Luồng MVP không có tác vụ dài; thêm thành phần làm tăng điểm lỗi và chi phí                               |
| Ứng dụng di động gốc                                                        | Ứng dụng web responsive đáp ứng nhu cầu                                                                   |
| Multi-AZ, read replica, đa vùng                                             | Vượt ngân sách; được mô tả là hướng nâng cấp khi tải tăng                                                 |

---

## 6. Quy trình nghiệp vụ End-to-End (Business Process & User Flows)

### 6.1. So sánh quy trình As-Is và To-Be

| Bước              | As-Is                                                 | To-Be                                                                                                          |
| :---------------- | :---------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| Chọn chuyên khoa  | Bệnh nhân tự đoán hoặc hỏi lễ tân                     | Bệnh nhân mô tả triệu chứng, AI gợi ý chuyên khoa trong danh mục; dấu hiệu nguy hiểm được hướng dẫn đi cấp cứu |
| Đặt lịch          | Gọi điện, lễ tân ghi sổ; có thể trùng                 | Bệnh nhân tự chọn khung giờ trống; hệ thống bảo đảm không trùng                                                |
| Tiếp đón          | Lễ tân dò sổ, ghi tay                                 | Nhân viên tìm lịch hẹn, check-in một thao tác; trạng thái lịch cập nhật ngay                                   |
| Chuẩn bị khám     | Bác sĩ tự tìm và đọc hồ sơ rời rạc                    | Bác sĩ xem bản tóm tắt có trích dẫn tới từng bản ghi gốc                                                       |
| Khám và ghi hồ sơ | Ghi giấy hoặc phần mềm khoa; không có lịch sử sửa đổi | Ghi sinh hiệu, chẩn đoán, ghi chú theo chuẩn; mọi chỉnh sửa có lý do và người thực hiện                        |
| Trả kết quả       | Giấy tờ cầm tay                                       | Bệnh nhân xem lịch sử khám, tệp kết quả và hỏi đáp về hồ sơ trên cổng bệnh nhân                                |

### 6.2. Sơ đồ luồng chính (Happy Path)

```mermaid
sequenceDiagram
  autonumber
  actor P as Bệnh nhân
  actor D as Bác sĩ / Nhân viên
  participant APP as Ứng dụng web
  participant API as Backend API
  participant AI as AI Assistant
  participant DB as Cơ sở dữ liệu

  P->>APP: Đăng nhập, mô tả triệu chứng
  APP->>API: Yêu cầu gợi ý chuyên khoa
  API->>AI: Kiểm tra dấu hiệu nguy hiểm, chọn trong danh mục dịch vụ
  AI-->>APP: Chuyên khoa gợi ý (bản nháp)
  APP->>API: Tìm khung giờ trống của dịch vụ
  API->>DB: Đọc Slot trống của bác sĩ được phân công
  P->>APP: Chọn khung giờ, xác nhận
  APP->>API: Đặt lịch
  API->>DB: Transaction: khóa theo bác sĩ, Slot → bận, tạo Appointment (booked)
  API-->>APP: Lịch hẹn đã xác nhận
  D->>APP: Bệnh nhân đến, check-in
  APP->>API: Check-in
  API->>DB: Appointment → arrived (kiểm tra phiên bản)
  D->>APP: Bắt đầu khám
  APP->>API: Bắt đầu Encounter từ lịch hẹn
  API->>DB: Tạo Encounter liên kết lịch hẹn (chống tạo trùng)
  D->>APP: Xem tóm tắt trước khám
  APP->>API: Yêu cầu tóm tắt
  API->>AI: Đọc hồ sơ theo quyền bác sĩ, khử định danh, gọi LLM, kiểm trích dẫn
  AI-->>APP: Tóm tắt có trích dẫn (bản nháp, cần bác sĩ xác nhận)
  D->>APP: Ghi sinh hiệu, chẩn đoán, đính kèm kết quả, hoàn tất
  APP->>API: Ghi Observation, Condition, tệp; hoàn tất Encounter
  API->>DB: Lưu bản ghi, phiên bản và audit trong transaction
  P->>APP: Xem lịch sử khám, hỏi đáp về hồ sơ
  APP->>API: Đọc hồ sơ của chính mình
  API-->>APP: Kết quả lượt khám (chỉ đọc)
```

Trạng thái lịch hẹn trong luồng:

```mermaid
stateDiagram-v2
  [*] --> booked: Bệnh nhân đặt lịch
  booked --> cancelled: Hủy trước giờ hẹn (Slot được giải phóng)
  booked --> arrived: Check-in
  booked --> noshow: Nhân viên ghi nhận vắng mặt sau giờ hẹn (bắt buộc lý do)
  arrived --> fulfilled: Hoàn tất lượt khám
  fulfilled --> [*]
  cancelled --> [*]
  noshow --> [*]
```

### 6.3. Các luồng ngoại lệ & Xử lý sự cố nghiệp vụ (Exception Flows)

| Mã    | Tình huống                                                                                         | Quy định nghiệp vụ                                                                                                                                                |
| :---- | :------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EX-01 | Dữ liệu đầu vào không hợp lệ (thiếu trường, sai định dạng, khoảng thời gian sai)                   | Từ chối với lỗi 4xx và thông điệp chỉ rõ trường lỗi; không tạo bản ghi nào                                                                                        |
| EX-02 | Hai bệnh nhân đặt cùng một khung giờ cùng lúc                                                      | Chỉ một yêu cầu thành công; yêu cầu còn lại nhận lỗi xung đột và giao diện tải lại khung giờ trống                                                                |
| EX-03 | Người dùng bấm lại hoặc mạng gửi lại yêu cầu                                                       | Không sinh bản ghi trùng: đặt lại Slot đã bận bị từ chối; bắt đầu khám lặp lại trả về Encounter đã tạo; cập nhật dùng kiểm tra phiên bản để không ghi đè lẫn nhau |
| EX-04 | Bệnh nhân hủy hoặc đổi lịch                                                                        | Chỉ cho lịch tương lai ở trạng thái còn hủy được; hủy và giải phóng Slot trong cùng transaction                                                                   |
| EX-05 | Bệnh nhân không đến                                                                                | Sau giờ hẹn, nhân viên ghi nhận vắng mặt với lý do bắt buộc; lịch không được tính là trùng nữa                                                                    |
| EX-06 | Nhập nhầm dữ liệu lâm sàng                                                                         | Không xóa; đánh dấu nhập nhầm (entered-in-error) hoặc sửa (amended) kèm lý do; giữ nguyên bản gốc trong lịch sử                                                   |
| EX-07 | Truy cập ngoài phạm vi (bác sĩ xem bệnh nhân không được phân công, bệnh nhân xem hồ sơ người khác) | Từ chối ở backend (403 hoặc không trả dữ liệu); AI không được gọi                                                                                                 |
| EX-08 | Phiên đăng nhập hết hạn                                                                            | Từ chối 401; ứng dụng làm mới phiên hoặc yêu cầu đăng nhập lại, không mất dữ liệu đã lưu                                                                          |
| EX-09 | Triệu chứng có dấu hiệu nguy hiểm (đau ngực, khó thở, mất ý thức...)                               | Luật cố định chạy trước AI hiển thị hướng dẫn đến cấp cứu ngay; không gợi ý đặt lịch thường                                                                       |
| EX-10 | AI chậm, lỗi, hết hạn mức hoặc đầu ra không đạt kiểm tra                                           | Sau timeout hoặc khi kiểm tra thất bại, hiển thị phương án không dùng AI (danh sách dịch vụ đầy đủ, bảng dữ liệu hồ sơ có cấu trúc); luồng khám không bị chặn     |
| EX-11 | Lưu tệp đính kèm thất bại                                                                          | Báo lỗi riêng cho thao tác đính kèm; bác sĩ vẫn hoàn tất được lượt khám và thử lại sau                                                                            |
| EX-12 | Cơ sở dữ liệu tạm thời không sẵn sàng                                                              | Trả lỗi rõ ràng; transaction không ghi một phần; người dùng thử lại khi hệ thống phục hồi; cảnh báo gửi tới bộ phận vận hành                                      |
| EX-13 | Lưu lượng bất thường từ một nguồn                                                                  | Giới hạn tốc độ trả 429; người dùng khác không bị ảnh hưởng                                                                                                       |

---

## 7. Yêu cầu chức năng (Functional Requirements)

_Độ ưu tiên theo chuẩn MoSCoW: Must-have (M), Should-have (S), Could-have (C)._

### 7.1. Xác thực, phân quyền và quản trị

| Mã FR | Phân hệ / Bước trong luồng | Mô tả yêu cầu chức năng                                                                                     | Ưu tiên | Tiêu chí nghiệm thu (Acceptance Criteria)                                                                        | Trạng thái |
| :---- | :------------------------- | :---------------------------------------------------------------------------------------------------------- | :-----: | :--------------------------------------------------------------------------------------------------------------- | :--------- |
| FR-01 | Xác thực                   | Đăng nhập bằng email/mật khẩu theo OAuth2 Authorization Code + PKCE; làm mới phiên; đăng xuất thu hồi phiên |    M    | Mật khẩu lưu dạng băm; token hết hạn hoặc đã thu hồi bị từ chối 401; sau đăng xuất refresh token không dùng được | Đã có      |
| FR-02 | Phân quyền                 | Ba vai trò Admin/Doctor/Patient; quyền dữ liệu kiểm tra ở backend theo vai trò và phân công                 |    M    | Bộ kiểm thử truy cập chéo vai trò đạt 100%; gọi API trực tiếp ngoài phạm vi bị chặn 403 hoặc không trả dữ liệu   | Đã có      |
| FR-03 | Quản trị tài khoản         | Admin mời tài khoản, cấp/hạ quyền Admin, khóa/mở thành viên                                                 |    M    | Không thể tự khóa hoặc tự hạ quyền; luôn còn ít nhất một Admin hoạt động                                         | Đã có      |
| FR-04 | Danh mục                   | Admin quản lý khoa (Organization) và dịch vụ khám (HealthcareService); gán bác sĩ vào dịch vụ               |    M    | Bác sĩ chỉ đọc danh mục; dịch vụ ngừng hoạt động không xuất hiện khi bệnh nhân tìm lịch                          | Đã có      |
| FR-05 | Phân công                  | Admin gán bác sĩ phụ trách bệnh nhân                                                                        |    M    | Bác sĩ chỉ truy cập bệnh nhân được gán sau khi Admin phân công                                                   | Đã có      |
| FR-06 | Hồ sơ bệnh nhân            | Admin tạo/tìm kiếm bệnh nhân; bệnh nhân tự sửa điện thoại, email liên hệ, địa chỉ                           |    M    | Bệnh nhân không sửa được trường định danh, lâm sàng, phân công; backend khôi phục các trường bị khóa             | Đã có      |

### 7.2. Lịch làm việc và đặt lịch

| Mã FR | Phân hệ / Bước trong luồng | Mô tả yêu cầu chức năng                                                                          | Ưu tiên | Tiêu chí nghiệm thu (Acceptance Criteria)                                                                                            | Trạng thái                    |
| :---- | :------------------------- | :----------------------------------------------------------------------------------------------- | :-----: | :----------------------------------------------------------------------------------------------------------------------------------- | :---------------------------- |
| FR-07 | Lịch làm việc              | Nhân viên tạo lịch làm việc (Schedule) và khung giờ (Slot) một lần hoặc lặp theo ngày trong tuần |    M    | Slot có khoảng thời gian hợp lệ; không giao nhau với Slot khác của cùng bác sĩ; lịch lặp sinh theo múi giờ đã lưu                    | Đã có                         |
| FR-08 | Tìm khung giờ (bước 1)     | Bệnh nhân tìm khung giờ trống theo dịch vụ trong 90 ngày tới                                     |    M    | Chỉ trả Slot trống của bác sĩ đang được phân công vào dịch vụ đang hoạt động                                                         | Đã có                         |
| FR-09 | Đặt lịch (bước 2)          | Bệnh nhân xác nhận khung giờ; hệ thống tạo lịch hẹn                                              |    M    | Slot chuyển bận và Appointment `booked` được tạo trong một transaction; 100 yêu cầu đồng thời cùng Slot tạo đúng 1 lịch hẹn          | Đã có; cần kiểm thử đồng thời |
| FR-10 | Hủy / đổi lịch             | Bệnh nhân hủy hoặc đổi lịch tương lai; nhân viên hủy với lý do                                   |    M    | Slot được giải phóng nguyên tử; lịch đã qua hoặc đã kết thúc không hủy được; lý do hủy của nhân viên được lưu                        | Đã có                         |
| FR-11 | Check-in (bước 3)          | Nhân viên check-in lịch hẹn khi bệnh nhân đến                                                    |    M    | Chỉ cho phép trong khung thời gian quy định quanh giờ hẹn; lưu người xác nhận và thời điểm; hai người check-in cùng lúc không ghi đè | Đã có                         |
| FR-12 | Kết quả lịch hẹn           | Nhân viên ghi nhận hoàn tất hoặc vắng mặt sau giờ hẹn                                            |    M    | Bắt buộc lý do với vắng mặt; chỉ bác sĩ được đặt lịch hoặc Admin thực hiện                                                           | Đã có                         |

### 7.3. Khám bệnh và hồ sơ

| Mã FR | Phân hệ / Bước trong luồng   | Mô tả yêu cầu chức năng                                                                 | Ưu tiên | Tiêu chí nghiệm thu (Acceptance Criteria)                                                                                      | Trạng thái               |
| :---- | :--------------------------- | :-------------------------------------------------------------------------------------- | :-----: | :----------------------------------------------------------------------------------------------------------------------------- | :----------------------- |
| FR-13 | Bắt đầu khám (bước 4)        | Bác sĩ bắt đầu lượt khám (Encounter) từ lịch hẹn đã check-in                            |    M    | Kiểm tra bác sĩ được phân công; gửi lại yêu cầu trả về Encounter đã có, không tạo trùng                                        | Đã có                    |
| FR-14 | Sinh hiệu (bước 5)           | Bác sĩ ghi sinh hiệu theo mã LOINC và đơn vị UCUM; huyết áp gồm tâm thu/tâm trương      |    M    | Ghi 1–100 Observation trong một transaction; sửa chỉ qua trạng thái amended hoặc entered-in-error kèm lý do                    | Đã có                    |
| FR-15 | Chẩn đoán (bước 5)           | Bác sĩ ghi chẩn đoán (Condition) và chuyển trạng thái (xác nhận, bác bỏ, giải quyết...) |    M    | Mỗi chuyển trạng thái có lý do, người thực hiện; Condition liên kết đúng Encounter cùng bệnh nhân                              | Đã có                    |
| FR-16 | Ghi chú và hoàn tất (bước 6) | Bác sĩ ghi diễn biến/đánh giá/kế hoạch, hoàn tất lượt khám với tóm tắt                  |    M    | Tóm tắt hoàn tất 10–4.000 ký tự; Encounter đã hoàn tất không sửa được nữa; lịch hẹn chuyển fulfilled                           | Đã có                    |
| FR-17 | Dị ứng                       | Bác sĩ ghi và rà soát dị ứng (AllergyIntolerance)                                       |    M    | Dị ứng đang hoạt động hiển thị nổi bật trong hồ sơ và bắt buộc có trong tóm tắt AI                                             | Đã có                    |
| FR-18 | Lịch sử phiên bản            | Mọi thay đổi dữ liệu lâm sàng lưu phiên bản mới, không ghi đè                           |    M    | Mỗi lần cập nhật sinh một phiên bản trong lịch sử; đọc được phiên bản cũ; bản ghi xóa mềm trả 410 khi đọc                      | Đã có                    |
| FR-19 | Xem hồ sơ (bước 7)           | Bệnh nhân xem lịch hẹn, lượt khám, sinh hiệu, chẩn đoán, dị ứng của chính mình          |    M    | Chỉ đọc; không thấy dữ liệu người khác; bản ghi nhập nhầm không hiển thị như kết quả hợp lệ                                    | Đã có                    |
| FR-20 | Tệp kết quả                  | Bác sĩ đính kèm tệp PDF vào lượt khám; bệnh nhân tải về                                 |    S    | Tệp lưu ở object storage, không lưu trong database; tải qua URL có thời hạn; chỉ người có quyền với lượt khám mới lấy được URL | API đã có; cần giao diện |

### 7.4. AI Assistant

| Mã FR | Phân hệ / Bước trong luồng    | Mô tả yêu cầu chức năng                                                                                                   | Ưu tiên | Tiêu chí nghiệm thu (Acceptance Criteria)                                                                                                                                            | Trạng thái |
| :---- | :---------------------------- | :------------------------------------------------------------------------------------------------------------------------ | :-----: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------- |
| FR-21 | Tóm tắt trước khám (bước 4–5) | Bác sĩ nhận bản tóm tắt: dị ứng đang hoạt động, chẩn đoán đang hoạt động, thuốc đang dùng, sinh hiệu và lượt khám gần đây |    M    | Mỗi ý có trích dẫn tới bản ghi gốc và trích dẫn phải thuộc dữ liệu đã đọc; không bỏ sót dị ứng đang hoạt động; bác sĩ không được phân công nhận 403 trước khi gọi LLM; p95 < 10 giây | Cần làm    |
| FR-22 | Gợi ý chuyên khoa (bước 1)    | Bệnh nhân mô tả triệu chứng, hệ thống gợi ý tối đa 3 dịch vụ khám                                                         |    S    | Kết quả chỉ gồm dịch vụ đang hoạt động; dấu hiệu nguy hiểm luôn trả hướng dẫn cấp cứu (luật chạy trước AI); đo được accuracy top-1/top-3 trên bộ đánh giá                            | Cần làm    |
| FR-23 | Hỏi đáp hồ sơ (bước 7)        | Bệnh nhân hỏi về hồ sơ của chính mình bằng ngôn ngữ tự nhiên                                                              |    C    | Chỉ dùng dữ liệu của chính bệnh nhân; có trích dẫn; trả lời "không tìm thấy trong hồ sơ" khi thiếu dữ liệu; câu hỏi về hồ sơ người khác không lộ dữ liệu                             | Cần làm    |
| FR-24 | Quản trị AI                   | Bật/tắt AI qua cấu hình; hạn mức số lượt và token theo người dùng/ngày; ghi audit mỗi lượt gọi                            |    M    | Tắt AI thì luồng E2E vẫn chạy với phương án dự phòng; vượt hạn mức nhận thông báo rõ ràng; mỗi lượt gọi có bản ghi audit                                                             | Cần làm    |

Quy tắc chung cho FR-21 đến FR-24:

1. AI chỉ đọc; đặt lịch và ghi hồ sơ luôn do người dùng xác nhận qua chức năng thông thường.
2. Dữ liệu đọc bằng quyền của người dùng đang gọi; không dùng tài khoản hệ thống để lấy dữ liệu cho AI.
3. Tên, số điện thoại, email, địa chỉ, mã định danh bị loại bỏ trước khi gửi tới nhà cung cấp LLM.
4. Đầu ra phải đúng cấu trúc quy định và được kiểm tra trước khi hiển thị; không đạt thì dùng phương án dự phòng.
5. Giao diện ghi rõ "Bản nháp do AI tạo, cần nhân viên y tế xác nhận"; AI không chẩn đoán và không kê đơn.
6. Nội dung trong hồ sơ và câu hỏi người dùng được xử lý như dữ liệu, không phải chỉ dẫn cho hệ thống.

### 7.5. Vận hành

| Mã FR | Phân hệ      | Mô tả yêu cầu chức năng                                                                         | Ưu tiên | Tiêu chí nghiệm thu (Acceptance Criteria)                                    | Trạng thái                            |
| :---- | :----------- | :---------------------------------------------------------------------------------------------- | :-----: | :--------------------------------------------------------------------------- | :------------------------------------ |
| FR-25 | Health check | Endpoint báo trạng thái ứng dụng, database và cache                                             |    M    | Load balancer dùng endpoint để loại task lỗi; trả trạng thái từng thành phần | Đã có                                 |
| FR-26 | Triển khai   | Mỗi thay đổi trên `main` được kiểm thử, đóng gói image theo mã commit và triển khai lên staging |    M    | Không cần thao tác tay ngoài phê duyệt; rollback được về image trước         | CI đã có; CD cần làm                  |
| FR-27 | Giám sát     | Dashboard và cảnh báo cho API, database, cache, AI và chi phí                                   |    M    | Cảnh báo gửi tới kênh của nhóm vận hành; có dashboard tổng quan              | Cần làm                               |
| FR-28 | Sao lưu      | Sao lưu tự động database và quy trình khôi phục                                                 |    M    | Đã diễn tập khôi phục ít nhất một lần và ghi thời gian thực tế               | Sao lưu đã khai báo; diễn tập cần làm |

---

## 8. Giả định về tải & Dữ liệu (Workload & Scale Assumptions)

> _Định lượng rõ quy mô ngay trong BRD để làm đầu vào cho bài toán thiết kế Cloud và kiểm thử chịu tải._

Cách ước tính mức cơ sở: 1.500 lượt khám/ngày; mỗi lượt đặt lịch khoảng 30 request API, mỗi lượt khám khoảng 60 request (đa số là đọc) → khoảng 135.000 request/ngày. Giờ cao điểm 7–9 giờ chiếm 30% lưu lượng → trung bình khoảng 11 request/giây, nhân hệ số đột biến 3 → **khoảng 35 request/giây**. Mỗi người dùng đang hoạt động gửi trung bình một request mỗi 4–5 giây → khoảng 150 người dùng đồng thời.

| Thông số                                     | Mức cơ sở (1x — Baseline) | Mức cao điểm (5x) | Mức đột biến (10x) | Ghi chú / Cơ sở ước tính                                                                         |
| :------------------------------------------- | :-----------------------: | :---------------: | :----------------: | :----------------------------------------------------------------------------------------------- |
| Bệnh nhân có tài khoản                       |           5.000           |      25.000       |       50.000       | Một cơ sở quy mô vừa; mức 5x/10x tương ứng mở rộng nhiều cơ sở                                   |
| Bác sĩ / nhân viên                           |          50 / 20          |     250 / 100     |     500 / 200      | 30 lượt khám/bác sĩ/ngày                                                                         |
| Lượt khám / ngày                             |           1.500           |       7.500       |       15.000       |                                                                                                  |
| Người dùng đồng thời (CCU)                   |        khoảng 150         |    khoảng 750     |    khoảng 1.500    | Giờ cao điểm buổi sáng                                                                           |
| Lưu lượng request (RPS, đỉnh)                |         khoảng 35         |    khoảng 175     |     khoảng 350     | Read : Write ≈ 90 : 10                                                                           |
| Yêu cầu đặt lịch đồng thời vào một khung giờ |            10             |        50         |        100         | Kịch bản tranh chấp dùng cho BO-02                                                               |
| Lượt gọi AI / ngày                           |       khoảng 2.500        |   khoảng 12.500   |   khoảng 25.000    | 1.500 tóm tắt trước khám + 1.000 gợi ý/hỏi đáp                                                   |
| Tăng trưởng database / tháng                 |       khoảng 4–5 GB       |  khoảng 20–25 GB  |    khoảng 45 GB    | Ước tính 100 KB/lượt khám gồm bản ghi, lịch sử phiên bản và chỉ mục; cần đo lại bằng dữ liệu thử |
| Tăng trưởng tệp / tháng                      |       khoảng 4–5 GB       |  khoảng 20–25 GB  |    khoảng 45 GB    | 20% lượt khám có một tệp PDF khoảng 500 KB                                                       |

Môi trường staging chạy với dữ liệu giả và lượng dữ liệu nhỏ hơn nhiều; các mức trên dùng cho load test và lập luận dung lượng. Mức 10x không bắt buộc đạt NFR hiệu năng, nhưng phải xác định được nút cổ chai và hệ thống giảm tải có kiểm soát.

---

## 9. Yêu cầu phi chức năng có thể đo lường (Measurable NFRs)

_Mọi NFR bắt buộc phải có **chỉ số cụ thể** và **cách đo kiểm**. Môi trường đo: staging AWS với cấu hình trong [infra/aws](../infra/aws/README.md), trừ khi ghi khác._

| Nhóm                          | Mã NFR | Yêu cầu cụ thể (Đo lường được)                                                                                                                                                                                                                         | Phương pháp kiểm chứng                                                             |
| :---------------------------- | :----- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- |
| **Hiệu năng**                 | NFR-01 | Ở tải 1x: API đọc p95 ≤ 300 ms; API ghi (đặt lịch, ghi hồ sơ) p95 ≤ 800 ms; tỉ lệ lỗi 5xx < 1%                                                                                                                                                         | Load test k6 theo kịch bản luồng E2E                                               |
| **Tính đúng khi đồng thời**   | NFR-02 | 100 yêu cầu đặt cùng một Slot → đúng 1 lịch hẹn thành công, 0 lịch trùng                                                                                                                                                                               | Kiểm thử đồng thời + truy vấn đối chiếu database                                   |
| **Khả năng mở rộng**          | NFR-03 | Ở tải 5x: tỉ lệ lỗi < 1% và p95 không vượt 2 lần ngưỡng NFR-01 sau khi tự động mở rộng số task API (có trần tối đa); ở 10x: giới hạn tốc độ và giảm tải có kiểm soát, database không sập, nút cổ chai được ghi nhận                                    | Stress test 5x và 10x, metric CloudWatch                                           |
| **Độ sẵn sàng**               | NFR-04 | Độ sẵn sàng 99,5% trong thời gian vận hành staging; chấp nhận triển khai một Availability Zone                                                                                                                                                         | Health check load balancer, kiểm tra tổng hợp định kỳ                              |
| **Chịu lỗi & Khôi phục**      | NFR-05 | Task API lỗi được thay tự động trong ≤ 5 phút; RPO ≤ 5 phút (khôi phục theo thời điểm); RTO ≤ 60 phút; AI hoặc lưu tệp lỗi không chặn luồng khám                                                                                                       | Fault injection theo mục 6.3; diễn tập khôi phục database                          |
| **Bảo mật & Riêng tư**        | NFR-06 | Toàn bộ kết nối bên ngoài qua HTTPS/TLS; dữ liệu lưu trữ được mã hóa; mật khẩu băm, bí mật lưu ở dịch vụ quản lý bí mật; quyền tối thiểu cho từng thành phần; giới hạn tốc độ trả 429; không ghi mật khẩu, token, nội dung hồ sơ vào log               | Security checklist, kiểm thử 401/403/429, OWASP ZAP baseline (0 cảnh báo mức High) |
| **Khả năng quan sát**         | NFR-07 | 100% request có request ID và trace ID trong log; metric độ trễ, tỉ lệ lỗi, lưu lượng; cảnh báo khi tỉ lệ 5xx > 5% trong 5 phút, khi không còn task khỏe, khi database/cache quá tải; cảnh báo kích hoạt trong ≤ 5 phút                                | Dashboard CloudWatch, lịch sử cảnh báo khi fault injection                         |
| **Triển khai**                | NFR-08 | Từ merge tới chạy trên staging < 30 phút; rollback về phiên bản trước < 10 phút; triển khai không gián đoạn dịch vụ                                                                                                                                    | Log GitHub Actions và ECS                                                          |
| **Chi phí**                   | NFR-09 | Hạ tầng staging ≤ 150 USD/tháng khi chạy liên tục; cảnh báo ngân sách ở 80%; log giữ có thời hạn; số task tự động mở rộng có trần                                                                                                                      | AWS Pricing Calculator, AWS Budgets, báo cáo billing                               |
| **AI — chất lượng & an toàn** | NFR-10 | Tóm tắt: trích dẫn hợp lệ 100%, không bỏ sót dị ứng đang hoạt động 100%; gợi ý chuyên khoa: phát hiện dấu hiệu nguy hiểm 100%, báo cáo accuracy top-1/top-3; hỏi đáp: lộ dữ liệu trái quyền = 0; không có thông tin định danh trong dữ liệu gửi ra LLM | Bộ đánh giá dữ liệu giả (≥ 20 ca mỗi kỹ năng), kiểm thử prompt injection           |
| **AI — hiệu năng & chi phí**  | NFR-11 | p95 ≤ 10 giây; quá 15 giây chuyển phương án dự phòng; chi phí LLM staging ≤ 10 USD/tháng; báo cáo token và chi phí trung bình mỗi lượt                                                                                                                 | Bộ đánh giá, metric token, hóa đơn nhà cung cấp                                    |

---

## 10. Ràng buộc, Phụ thuộc & Rủi ro (Constraints, Dependencies & Risks)

### 10.1. Ràng buộc (Constraints)

- **Thời gian:** hoàn thiện trong khung thời gian học kỳ; các hạng mục được ưu tiên theo thứ tự ở mục 10.4.
- **Ngân sách:** dùng tài khoản AWS sinh viên/credit; không vượt trần NFR-09 và NFR-11; staging được tắt hoặc hủy ngoài thời gian kiểm thử và demo.
- **Nhân lực:** nhóm bốn người, mỗi hạng mục một người chịu trách nhiệm cuối cùng.
- **Chuẩn dữ liệu:** dữ liệu y tế theo HL7 FHIR R4; sinh hiệu theo LOINC/UCUM.
- **Pháp lý & dữ liệu:** dữ liệu sức khỏe là dữ liệu cá nhân nhạy cảm theo quy định bảo vệ dữ liệu cá nhân của Việt Nam; dự án **chỉ dùng dữ liệu giả**, không dùng dữ liệu bệnh nhân thật ở bất kỳ môi trường nào.
- **Mã nguồn mở:** hệ thống sử dụng các thư viện và thành phần nền tảng dữ liệu FHIR mã nguồn mở theo giấy phép Apache-2.0; giữ nguyên thông báo bản quyền và giấy phép theo [LICENSE](../LICENSE.txt) và [NOTICE](../NOTICE).
- **Cloud:** triển khai trên AWS, một vùng, một Availability Zone cho staging.

### 10.2. Phụ thuộc bên ngoài (External Dependencies)

| Phụ thuộc                                | Dùng cho                                            | Tác động nghiệp vụ khi ngừng hoạt động                                                       |
| :--------------------------------------- | :-------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| AWS ECS Fargate, ALB, Route 53, ACM      | Chạy ứng dụng, cân bằng tải, tên miền, TLS          | Toàn bộ hệ thống không truy cập được; phụ thuộc SLA của AWS                                  |
| AWS RDS PostgreSQL                       | Lưu toàn bộ dữ liệu nghiệp vụ                       | Không đặt lịch và không ghi hồ sơ được; khôi phục từ bản sao lưu                             |
| AWS ElastiCache Redis                    | Cache, phiên đăng nhập, giới hạn tốc độ, hạn mức AI | Ảnh hưởng đăng nhập và giới hạn tốc độ; mức ảnh hưởng chính xác phải đo bằng fault injection |
| AWS S3                                   | Tệp kết quả                                         | Không đính kèm/tải tệp được; luồng khám vẫn hoàn tất                                         |
| AWS Secrets Manager, CloudWatch, Budgets | Bí mật, log, metric, cảnh báo, ngân sách            | Mất giám sát hoặc cảnh báo; ứng dụng vẫn chạy với bí mật đã nạp                              |
| Nhà cung cấp LLM qua API                 | AI Assistant                                        | AI chuyển sang phương án dự phòng; luồng E2E không bị ảnh hưởng                              |
| GitHub, GitHub Actions, ECR              | Mã nguồn, CI/CD, image                              | Không triển khai được phiên bản mới; hệ thống đang chạy không bị ảnh hưởng                   |
| Thư viện npm và image nền                | Xây dựng ứng dụng                                   | Rủi ro lỗ hổng chuỗi cung ứng; khóa phiên bản bằng lock file                                 |

Email/SMS không thuộc phạm vi MVP nên không là phụ thuộc vận hành.

### 10.3. Quản trị rủi ro (Risks & Mitigations)

| Mã rủi ro | Mô tả rủi ro                                                                        |   Mức độ   | Phương án giảm thiểu                                                                                                     |
| :-------- | :---------------------------------------------------------------------------------- | :--------: | :----------------------------------------------------------------------------------------------------------------------- |
| R-01      | Phạm vi phình to do phát triển thêm tính năng ngoài luồng chính                     |    Cao     | Khóa mục 5.2; mọi tính năng mới phải gắn với một bước của luồng E2E và được nhóm duyệt                                   |
| R-02      | Rò rỉ dữ liệu giữa bệnh nhân hoặc giữa bác sĩ không được phân công                  |    Cao     | Phân quyền ở backend; bộ kiểm thử truy cập chéo bắt buộc trong CI; AI đọc bằng quyền người dùng                          |
| R-03      | AI trả lời sai hoặc bịa thông tin y khoa                                            |    Cao     | AI chỉ tóm tắt và gợi ý, có trích dẫn bắt buộc, kiểm tra đầu ra, nhãn bản nháp; bác sĩ quyết định cuối cùng; bộ đánh giá |
| R-04      | Prompt injection qua nội dung hồ sơ hoặc câu hỏi                                    | Trung bình | AI không có công cụ ghi; đầu ra bị kiểm tra cấu trúc và trích dẫn; ca kiểm thử injection trong bộ đánh giá               |
| R-05      | Vượt ngân sách Cloud do quên tắt tài nguyên, log lớn hoặc tự mở rộng không giới hạn | Trung bình | Cảnh báo ngân sách 80%, thời hạn lưu log, trần số task, quy trình tắt/hủy staging ngoài giờ                              |
| R-06      | Vượt chi phí LLM do lạm dụng                                                        | Trung bình | Hạn mức theo người dùng/ngày, giới hạn tốc độ, giới hạn độ dài đầu vào/đầu ra, cờ tắt AI                                 |
| R-07      | Triển khai bản lỗi hoặc thay đổi schema không quay lui được                         | Trung bình | Kiểm thử trước triển khai, rollback tự động, image theo mã commit; thay đổi schema chỉ theo hướng tương thích ngược      |
| R-08      | Thiếu thời gian cho triển khai cloud và đo lường                                    |    Cao     | Ưu tiên theo mục 10.4; dừng phát triển tính năng mới trước giai đoạn đo lường                                            |
| R-09      | Mất dữ liệu do sự cố database                                                       |    Thấp    | Sao lưu tự động, khôi phục theo thời điểm, diễn tập khôi phục                                                            |
| R-10      | Lộ bí mật (mật khẩu database, API key LLM)                                          | Trung bình | Bí mật trong Secrets Manager, không commit vào mã nguồn, quyền đọc bí mật chỉ cấp cho task cần dùng                      |

### 10.4. Thứ tự ưu tiên khi thiếu nguồn lực

Luồng E2E → triển khai và CD → giám sát → đo NFR và fault injection → bảo mật → chi phí → FR-21 → FR-20 → FR-22 → FR-23. Khi cần cắt giảm, cắt từ cuối danh sách lên.

---

## 11. Truy vết yêu cầu tới câu hỏi Architecture Defense

| Câu hỏi                        | Nội dung trả lời trong BRD                    | Tài liệu/bằng chứng bổ sung                         |
| :----------------------------- | :-------------------------------------------- | :-------------------------------------------------- |
| 1. Business problem            | Mục 2, 3                                      | —                                                   |
| 2. Workload assumptions        | Mục 8                                         | Kịch bản load test                                  |
| 3. Measurable NFRs             | Mục 9                                         | Báo cáo đo                                          |
| 4. Why this architecture       | Mục 5.1 (không queue/worker, AI nội bộ)       | [ARCHITECTURE](architecture/ARCHITECTURE.md)        |
| 5. Why this database / storage | FR-09, FR-18, FR-20                           | [ARCHITECTURE](architecture/ARCHITECTURE.md)        |
| 6. 5x / 10x load               | Mục 8, NFR-03                                 | Báo cáo stress test                                 |
| 7. Dependency fails            | Mục 6.3, 10.2, NFR-05                         | Báo cáo fault injection                             |
| 8. Deploy and rollback         | FR-26, NFR-08, R-07                           | Workflow CI/CD, [infra/aws](../infra/aws/README.md) |
| 9. Protect data and access     | Mục 4.2, FR-01–FR-06, NFR-06                  | Kết quả kiểm thử phân quyền, ZAP                    |
| 10. System healthy             | FR-25, FR-27, NFR-07                          | Dashboard, lịch sử cảnh báo                         |
| 11. Cost                       | BO-06, BO-07, NFR-09, NFR-11                  | Bảng ước tính chi phí, AWS Budgets                  |
| 12. AI quality, safety, cost   | FR-21–FR-24, NFR-10, NFR-11, R-03, R-04, R-06 | Báo cáo bộ đánh giá AI                              |

---

## 12. Bảng thuật ngữ & Tham chiếu (Glossary & References)

### 12.1. Thuật ngữ

| Thuật ngữ                  | Định nghĩa                                                                                        |
| :------------------------- | :------------------------------------------------------------------------------------------------ |
| HL7 FHIR R4                | Chuẩn trao đổi dữ liệu y tế; dữ liệu được biểu diễn thành các resource JSON truy cập qua REST API |
| Resource                   | Một đơn vị dữ liệu FHIR, ví dụ Patient, Practitioner, Appointment, Encounter                      |
| Patient / Practitioner     | Hồ sơ bệnh nhân / hồ sơ nhân viên y tế                                                            |
| Schedule / Slot            | Lịch làm việc của bác sĩ / một khung giờ cụ thể trong lịch, trạng thái trống hoặc bận             |
| Appointment                | Lịch hẹn khám, có trạng thái booked, arrived, fulfilled, cancelled, noshow                        |
| Encounter                  | Một lượt khám thực tế giữa bệnh nhân và nhân viên y tế                                            |
| Observation                | Kết quả đo hoặc quan sát, ví dụ mạch, nhiệt độ, huyết áp                                          |
| Condition                  | Chẩn đoán hoặc vấn đề sức khỏe                                                                    |
| AllergyIntolerance         | Dị ứng hoặc không dung nạp                                                                        |
| HealthcareService          | Dịch vụ khám do một khoa cung cấp                                                                 |
| LOINC / UCUM               | Bộ mã chuẩn cho xét nghiệm và sinh hiệu / bộ mã chuẩn cho đơn vị đo                               |
| Compartment                | Tập dữ liệu thuộc về một bệnh nhân; dùng để giới hạn bệnh nhân chỉ thấy dữ liệu của mình          |
| AccessPolicy               | Chính sách truy cập dữ liệu gắn với tài khoản, được kiểm tra ở backend                            |
| entered-in-error / amended | Trạng thái đánh dấu bản ghi nhập nhầm / đã được sửa; bản gốc vẫn giữ trong lịch sử                |
| PKCE                       | Cơ chế bảo vệ luồng đăng nhập OAuth2 cho ứng dụng chạy trên trình duyệt                           |
| PHI / PII                  | Thông tin sức khỏe được bảo vệ / thông tin định danh cá nhân                                      |
| MVP                        | Phiên bản tối thiểu nhưng hoàn chỉnh một luồng nghiệp vụ, đủ để vận hành và đánh giá              |
| p50 / p95                  | 50% / 95% số request có độ trễ nhỏ hơn hoặc bằng giá trị này                                      |
| RPS / CCU                  | Số request mỗi giây / số người dùng đồng thời                                                     |
| SLA / SLO                  | Cam kết mức dịch vụ / mục tiêu mức dịch vụ nội bộ                                                 |
| RPO / RTO                  | Lượng dữ liệu tối đa có thể mất tính theo thời gian / thời gian tối đa để khôi phục dịch vụ       |
| Fault injection            | Chủ động gây lỗi một thành phần để kiểm chứng hành vi chịu lỗi                                    |
| Idempotency                | Gửi lại cùng một yêu cầu không tạo thêm tác động                                                  |
| LLM                        | Mô hình ngôn ngữ lớn dùng cho AI Assistant                                                        |
| Prompt injection           | Nội dung đầu vào cố tình chứa chỉ dẫn nhằm thay đổi hành vi của AI                                |
| Fallback                   | Phương án dự phòng không dùng AI khi AI lỗi hoặc đầu ra không đạt                                 |
| IaC                        | Hạ tầng được khai báo bằng mã (AWS CDK)                                                           |

### 12.2. Tài liệu tham chiếu

| Tài liệu                                        | Nội dung                                                        |
| :---------------------------------------------- | :-------------------------------------------------------------- |
| [requirements.md](requirements.md)              | Yêu cầu môn học và 12 câu hỏi Architecture Defense              |
| [ARCHITECTURE.md](architecture/ARCHITECTURE.md) | Kiến trúc hệ thống hiện tại, dữ liệu, phân quyền                |
| [API.md](architecture/API.md)                   | Endpoint và mã lỗi                                              |
| [PLAN.md](PLAN.md)                              | Lộ trình và trạng thái theo tuần                                |
| [CONTEXT.md](development/CONTEXT.md)            | Bối cảnh kỹ thuật dùng chung                                    |
| [AI-RESEARCH.md](research/AI-RESEARCH.md)       | Khảo sát phương án LLM và kế hoạch đánh giá                     |
| [infra/aws/README.md](../infra/aws/README.md)   | Hạ tầng AWS dưới dạng mã                                        |
| Kế hoạch kiểm thử                               | Sẽ bổ sung: load test, fault injection, bảo mật, bộ đánh giá AI |
