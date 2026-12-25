# 貢獻指南 (Contributing to MetroForge)

感謝你願意參與 **MetroForge** 的開發與改進！為了確保整個模擬引擎與編輯器維持一致品質，提交前請參考以下規範。

## 核心開發原則

1. **真實模擬優先**：所有新增或調整的按鈕、參數、開關與物件，必須真實接入同一套模擬引擎（客流、運力、供電、維保與現金流），避免僅修改 UI 的裝飾性功能。
2. **全視圖同步**：在主地圖、站內 3D 編輯器或 2D 藍圖做的任何修改、刪除或擴建，必須即時反映至其他畫面與主遊戲狀態。
3. **遵守分段開通規則**：不得繞過手動開通與整段完工檢核讓未開通區間自動載客或產生票務收入。
4. **保護機密資料**：嚴禁提交 `.env`、API 金鑰、密碼或個人憑證；環境變數名稱一律記錄於 `.env.example`。

## 本地開發流程

```bash
# 1. Fork 後複製倉庫並建立功能分支
git checkout -b feat/your-feature-name

# 2. 安裝依賴
npm install

# 3. 複製環境變數範本
cp .env.example .env

# 4. 啟動開發伺服器
npm run dev
```

## 提交前檢查

在推送 PR 前，請確認以下指令皆無錯誤（與 `.github/workflows/ci.yml` 一致）：

```bash
npm run lint   # TypeScript 型別檢查（tsc --noEmit）
npm run build  # Vite 正式建置驗證
```

## Commit 訊息慣例

建議採用簡潔的 Conventional Commits 格式：

- `feat:` 新增功能（例：`feat: 新增 3D 站內 S 型曲線軌道快捷切換`）
- `fix:` 錯誤修正（例：`fix: 修正無限參考網格著色器向量欄位錯誤`）
- `perf:` 效能優化（例：`perf: 快取程序化貼圖並節流軌道預覽重繪`）
- `docs:` 文件與倉庫說明更新
- `refactor:` 不改變外部行為的程式碼重構

## Pull Request 流程

1. 填寫 `.github/pull_request_template.md` 中的說明與驗證項目。
2. 若涉及 3D 幾何或介面互動變更，請附上前後對比截圖或操作說明。
3. 確認 GitHub Actions CI（Node.js 22 型別檢查與建置）全數通過。
