<div align="center">

<img src="./src/assets/images/metroforge_readme_hero_1798187314933.jpg" alt="MetroForge — 3D 地鐵站建築剖面與軌道規劃展示圖" width="100%" />

<br />

# MetroForge

**超高自由度的無網格地鐵構築、多層 3D 站體設計與全鏈路城市營運模擬系統**

<p>
  <img src="https://img.shields.io/badge/React-19-20232A?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-7.0-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 7" />
  <img src="https://img.shields.io/badge/Vite-8.3-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite 8" />
  <img src="https://img.shields.io/badge/Three.js-0.187-000000?style=flat-square&logo=three.js&logoColor=white" alt="Three.js" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/MapLibre_%2F_Leaflet-2.5D-396CB2?style=flat-square&logo=leaflet&logoColor=white" alt="MapLibre and Leaflet" />
  <img src="https://img.shields.io/badge/CI-Node_22_Typecheck_%26_Build-16a34a?style=flat-square&logo=githubactions&logoColor=white" alt="CI" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-e11d48?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <a href="#核心特色">核心特色</a> •
  <a href="#模擬引擎架構">模擬引擎架構</a> •
  <a href="#3d-車站編輯器">3D 車站編輯器</a> •
  <a href="#分段開通規則">分段開通</a> •
  <a href="#快速開始">快速開始</a> •
  <a href="#專案結構">專案結構</a> •
  <a href="#貢獻與文件">貢獻與文件</a>
</p>

</div>

<p align="center">
  <img src="./docs/assets/divider.svg" alt="" width="100%" />
</p>

## 簡介

**MetroForge** 是一套以「真實耦合模擬」為核心的地鐵規劃與經營模擬器。從城市主地圖上的無網格路線繪製、真實比例多層地下車站 **3D / 2D 雙向同步設計**，到 **供電、訊號、列車排班、分段驗收開通、OD 人流與財務現金流**，所有元件都運作在同一套即時模擬引擎之上——絕無假按鈕、假參數或與經濟脫節的裝飾數值。

<br />

## 核心特色

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🗺️ 無網格城市主地圖</h3>
      基於 <b>Leaflet / MapLibre GL</b> 與建築 2.5D 擠出圖層，支援真實座標路線繪製、曲線導引、站名智慧生成、TOD 周邊開發繁榮度與建置時間軸重播。
    </td>
    <td width="50%" valign="top">
      <h3>🏗️ 3D / 2D 全站雙向同步</h3>
      自定義多層地下車站（<code>B1</code> / <code>B2</code> / <code>B3</code>…），所有出入口、閘機、電扶梯、垂梯、月台長度與軌道變更會即時回寫主地圖與營運引擎。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🛤️ 精密軌道幾何與道岔</h3>
      工字鋼軌（Vignoles）、梯形道床、連續塗裝肩線、嵌入式轍叉板與喇叭口護軌；以 G2 平滑 S 型曲線對齊切線，移除多餘終端洞門。
    </td>
    <td width="50%" valign="top">
      <h3>🚦 分段開通與驗收機制</h3>
      支援手動劃定多站連續區間。未整段完工前無法解鎖開通；未開通區間不派發營運列車、不進站載客、不預支票務收入。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>📊 真實上下游經濟鏈</h3>
      串聯 OD 客流、轉乘效率、準點率、票務與商業/廣告/售票機非票務收入，對齊建造成本、供電能耗、訊號/道岔維保、站務人力與折舊。
    </td>
    <td width="50%" valign="top">
      <h3>⚡ 供電、調度與財務報表</h3>
      涵蓋列車編組規格、班距調度、變電站負載、營運評等、年度報表、成就與城市任務，支援雲端存檔與藍圖 PNG / 連結分享。
    </td>
  </tr>
</table>

<br />

## 模擬引擎架構

所有編輯畫面（主地圖 / 3D 車站 / 2D 藍圖）共享單一狀態與模擬管線，任何增刪改都會即時反映至客流、運力、電力與損益表。

```mermaid
flowchart LR
    subgraph Editors["全遊戲雙向同步視圖"]
        direction TB
        M["🗺️ 主地圖規劃\n路線 / 站點 / TOD"]
        E3["🏗️ 3D 站內編輯器\n多層樓板 / 軌道 / 設施"]
        E2["📐 2D 站內藍圖\nSVG 平面 / 動線配置"]
        M <--> E3
        E3 <--> E2
        E2 <--> M
    end

    subgraph Gate["分段開通控制"]
        P["人工劃定連續區間\n整段完工才解鎖開通"]
    end

    subgraph Engine["真實耦合模擬引擎"]
        direction TB
        F["👥 人流管理\n出入口 → 閘機 → 電扶梯 → 月台\n排隊積壓 / 漏票流失 / 留存率"]
        R["💰 收入上下游\n客流 × 準點 × 轉乘\n票務 + 商業 / 廣告 / TVM"]
        C["🧾 支出上下游\n建造成本 / 沙盒與超資規則\n供電 + 訊號道岔 + 人力 + 折舊"]
        CF["📈 現金流與資金鏈\n淨現金流 / 回本壓力 / 入不敷出警示"]
        F --> R
        F --> C
        R --> CF
        C --> CF
    end

    Editors --> Gate
    Gate --> Engine
    CF -. "財務約束 / 評等 / 年報" .-> Editors
```

<br />

## 分段開通規則

MetroForge 禁止「建好一段就自動通車」的捷徑，完整還原真實軌道工程的驗收流程：

1. **主動劃定區間** — 玩家可將多個連續車站與其間所有軌道劃為一個開通區間。
2. **施工中／待驗收隔離** — 單站或單段軌道完工後仍維持未開通狀態，系統持續計算建造成本與待命維護費用。
3. **整段完工才解鎖** — 僅當該區間內所有車站與中間軌道全數建設完畢，才解鎖「開通營運」並需由玩家手動確認。
4. **模擬引擎嚴格同步** — 未開通範圍嚴禁載客、嚴禁派發營運列車，亦不計入票務收入；人流、排班與能耗只依實際已開通區間運算。

<br />

## 3D 車站編輯器

### 軌道鋪設快捷鍵

| 按鍵 | 功能說明 |
| :--- | :--- |
| `Shift`（按住） | 軌道端點與放置位置固定吸附至 **2m 網格** |
| `R` | 即時切換連接方向為 **左轉 90°**（含曲線預覽） |
| `Y` | 即時切換連接方向為 **右轉 90°**（含曲線預覽） |
| `G` | 即時切換為平滑 **S 型曲線**（對齊上下游切線） |
| `Enter` | 確認放置當前區段 |
| `Esc` | 取消目前鋪設預覽 / 回到選取狀態 |

### 幾何精度與效能最佳化

- **平滑曲線與細緻道岔**：切線平衡重取樣減少折角，採用分面法線掃掠幾何、道床交會自動沉降（消除 Z-fighting）與開放式乾淨軌端（無多餘終端洞門）。
- **低卡頓即時預覽**：共享程序化貼圖快取、曲率自適應線段密度、AABB 預先篩選、陰影貼圖按需更新（dirty flag），以及 `requestAnimationFrame` 節流的命令式預覽層，避免滑鼠移動觸發高頻 React 重繪。

<p align="center">
  <img src="./docs/assets/divider.svg" alt="" width="100%" />
</p>

## 技術棧

| 層級 | 技術選型 | 用途 |
| :--- | :--- | :--- |
| **前端框架** | React 19 · TypeScript 7 · Vite 8 | 模組化互動介面與即時狀態管理 |
| **視覺與樣式** | Tailwind CSS v4 · Lucide · Motion | 現代化工具列、檢視器與微動畫 |
| **3D 建模** | Three.js `0.187` | 多層地下站體、精密軌道、道岔與無限參考網格 |
| **城市地圖** | Leaflet `1.9` · MapLibre GL `6.18` | 矢量圖磚、2.5D 建築擠出與路線圖層 |
| **後端與資料** | Express · Firebase (Firestore / Auth) | API 代理、安全規則與跨裝置雲端存檔 |
| **AI 服務整合** | `@google/genai` | 伺服端選用性智慧功能擴充 |
| **自動化檢查** | GitHub Actions (Node.js 22) | `npm run lint` 型別檢查與 `npm run build` 建置驗證 |

<br />

## 快速開始

### 1. 環境需求

- **Node.js** `>= 22`（與 CI 一致）
- **npm** `>= 10`

### 2. 安裝與啟動

```bash
# 複製專案
git clone <your-repo-url>
cd metroforge

# 安裝依賴
npm install

# 建立環境變數設定（請勿提交 .env 至版控）
cp .env.example .env

# 啟動開發伺服器（預設 Port 3000）
npm run dev
```

### 3. 環境變數說明（`.env.example`）

| 變數名稱 | 必填 | 說明 |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | 選填 | 伺服端 AI 功能金鑰（嚴禁暴露至前端） |
| `APP_URL` | 選填 | 應用程式對外網址 |
| `ADMIN_PASSCODE` | 選填 | 伺服端管理模式驗證密碼 |

### 4. 常用指令

```bash
npm run dev       # 啟動全端開發伺服器（tsx server.ts）
npm run lint      # 執行 TypeScript 嚴格型別檢查（tsc --noEmit）
npm run build     # 建置前端正式產物（vite build）
npm run start     # 啟動正式環境伺服器（node server.ts）
npm run clean     # 清除 dist 建置輸出
```

<br />

## 專案結構

```text
metroforge/
├── .github/
│   ├── ISSUE_TEMPLATE/          # Bug 回報與功能提案範本
│   ├── pull_request_template.md # PR 檢查清單
│   └── workflows/ci.yml         # Node 22 自動化型別與建置 CI
├── docs/assets/                 # README 視覺分割線與頁尾向量素材
├── public/                      # 靜態公開資源
├── src/
│   ├── assets/images/           # 展示用高畫質圖像素材
│   ├── components/              # 20 個核心 UI 與編輯器元件
│   │   ├── LeafletBlueprintMap.tsx
│   │   ├── StationInterior3DEditor.tsx
│   │   ├── StationInterior2DSvgView.tsx
│   │   ├── FinanceModal.tsx / AnnualReportModal.tsx
│   │   └── ...
│   ├── data/                    # 預設藍圖資料（defaultBlueprint.ts）
│   ├── hooks/                   # useMetroStore / useSimClock / useCityMissions / useViewport
│   ├── types/                   # 全域型別定義（metro.ts）
│   └── utils/                   # 31 個核心模擬、幾何與圖層模組
│       ├── economicsEngine.ts   # 上下游財務、能耗、維保與現金流引擎
│       ├── odFlowEngine.ts      # OD 客流分配與換乘效率計算
│       ├── lineSections.ts      # 分段開通與驗收狀態控制
│       ├── powerGridEngine.ts   # 供電負載與電力系統計算
│       ├── trainSimulation.ts   # 列車排班、運行與準點模擬
│       ├── station3dBuilder.ts  # 3D 站體、Vignoles 鋼軌與貼圖快取
│       └── stationInteriorFreeform.ts  # 自由曲線、道岔與吸附幾何
├── firebase-blueprint.json      # Firestore 資料庫藍圖
├── firestore.rules              # Firestore 安全規則
├── server.ts                    # Express 伺服器入口
├── CONTRIBUTING.md              # 貢獻指南
├── CHANGELOG.md                 # 更新紀錄
├── SECURITY.md                  # 安全政策
└── LICENSE                      # MIT 授權條款
```

<br />

## 貢獻與文件

歡迎提交 Issue 與 Pull Request，讓 **MetroForge** 的模擬精度與建築細節持續進化。

- [貢獻指南 (`CONTRIBUTING.md`)](./CONTRIBUTING.md) — 開發流程、驗證步驟與提交規範
- [更新紀錄 (`CHANGELOG.md`)](./CHANGELOG.md) — 版本里程碑與核心架構演進
- [安全政策 (`SECURITY.md`)](./SECURITY.md) — 機密保護、安全規則與漏洞回報方式
- [授權條款 (`LICENSE`)](./LICENSE) — MIT License

<br />

<p align="center">
  <img src="./docs/assets/footer.svg" alt="MetroForge Transit Network Footer" width="100%" />
</p>
