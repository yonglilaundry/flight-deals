# 機票雷達

個人機票追蹤網站：地圖點目的地看整月每日來回價、點某天看航班與更划算的天數建議，並計算特休。

- 網站：GitHub Pages（main 分支根目錄）
- 每日查價：`.github/workflows/fetch.yml`，台北時間每天 05:23 自動執行，也可在 Actions 手動執行
- 金鑰（Settings → Secrets and variables → Actions）：
  - `SERPAPI_KEY`：Google 航班即時價，每天查 7 個特休好時段（免費方案每月 250 次）
  - `TRAVELPAYOUTS_TOKEN`（選用，目前沒用）：有的話會用快取價鋪滿整個月曆
- 航線、機場、休假日：`routes.json`
- 目前 `data/` 內是示意資料，第一次查價會整個覆蓋
