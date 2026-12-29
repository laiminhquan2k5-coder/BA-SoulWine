# SoulWine: phân tích nghiệp vụ hệ thống bán hàng và kho

Bộ tài liệu phân tích nghiệp vụ và bản chạy thử của hệ thống quản lý bán hàng, báo giá, hợp đồng và kho cho một công ty kinh doanh rượu vang.

Đây là bài tập lớn môn Phân tích nghiệp vụ tại Học viện Ngân hàng, do nhóm 5 sinh viên thực hiện từ tháng 10 đến tháng 12 năm 2026. SoulWine là tình huống mô phỏng, trong đó các bạn cùng lớp đóng vai khách hàng khi phỏng vấn lấy yêu cầu.

## Bài toán

SoulWine bán lẻ tại quầy, bán qua Facebook và bán sỉ theo hợp đồng. Tồn kho được theo dõi trên Google Sheets, còn việc chốt đơn, duyệt chiết khấu và xác nhận thanh toán đi qua nhiều kênh trao đổi. Nhân viên bán hàng phải hỏi Thủ kho trước khi chốt đơn, còn số tồn được cập nhật bằng tay, nên đơn có thể bị chậm và số liệu có nguy cơ sai lệch.

Nhóm phân tích 7 quy trình hiện tại, đặt ra 6 chỉ số mục tiêu, rồi thiết kế một hệ thống dùng chung cho 6 vai trò, từ Nhân viên bán hàng đến Giám đốc.

## Kết quả

| Chủ đề | Epic | User story |
|---|---:|---:|
| Người dùng và danh mục | 5 | 17 |
| Bán hàng và báo giá | 5 | 17 |
| Hợp đồng và thanh toán | 4 | 14 |
| Giữ hàng và tồn kho | 5 | 16 |
| Mua hàng và nhập kho | 5 | 17 |
| Kiểm kê và giao nhận | 5 | 17 |
| Phê duyệt và báo cáo | 5 | 15 |
| **Tổng** | **34** | **113** |

Mỗi user story có một sơ đồ BPMN, bảng tiêu chí chấp nhận và ảnh màn hình.

## Vài ví dụ

**Sơ đồ BPMN: tạo đơn bán lẻ.** Đơn chỉ được lưu khi đủ hàng, và phải thu đủ tiền mới được giữ hàng.

![Sơ đồ BPMN tạo đơn bán lẻ](docs/images/bpmn-tao-don-ban-le.png)

**Đối chiếu kiểm kê.** Hệ thống so số sổ sách với số đếm thực tế. Mã bị lệch phải có nguyên nhân thì mới đóng được kỳ kiểm kê.

![Màn hình đối chiếu kiểm kê](docs/images/doi-chieu-kiem-ke.png)

**Ma trận phân quyền.** Giám đốc chọn thao tác được phép cho từng vai trò.

![Màn hình ma trận phân quyền](docs/images/ma-tran-phan-quyen.png)

## Tài liệu

| Tài liệu | Nội dung |
|---|---|
| [Tuyên bố phạm vi dự án](KH5-BA4_PSS_Bao_cao_Kiem_tra_1_Bien_tap_final.docx) | Hiện trạng, vấn đề, mục tiêu, phạm vi, các bên liên quan |
| [User Stories](SoulWine_User_Stories_Nhom_4_final.docx) | 113 user story chia theo chủ đề và epic |
| [Acceptance Criteria](SoulWine_Acceptance_Criteria_Nhom_4_final.docx) | Sơ đồ BPMN, tiêu chí chấp nhận và ảnh màn hình của từng user story |

## Chạy thử

Cần cài [Node.js](https://nodejs.org) bản 24 trở lên.

```
cd soulwine-ui
node serve.cjs
```

Một đơn bán lẻ trả bằng chuyển khoản đi qua ba vai trò ([tài khoản demo](soulwine-ui/auth.js#L6-L13)):

1. Nhân viên bán hàng tạo đơn và ghi nhận khoản chuyển.
2. Kế toán đối chiếu chứng từ và duyệt khoản thu.
3. Thủ kho giữ hàng cho đơn.
4. Nhân viên bán hàng gửi yêu cầu xuất kho.
5. Thủ kho xuất kho và bàn giao vận chuyển.

| Thư mục | Nội dung |
|---|---|
| `soulwine-ui` | Giao diện, chạy độc lập |
| `soulwine-api` | Máy chủ, dùng khi nhiều người cùng làm việc trên một bộ dữ liệu |
| `soulwine-shared` | Dữ liệu mẫu dùng chung |
