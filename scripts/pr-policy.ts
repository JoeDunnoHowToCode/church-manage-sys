// PR 規則檢查（不用 AI）：規則 R1–R5 見 plans/agent-workflow.md 的 3.2。
// check() 是純函式：輸入 PR 與它連到的 issue，回傳沒通過的規則清單（空清單代表全部通過）。
// 讀 GitHub 的部分放在檔案最後的 main()，和規則分開，規則才能用 node --test 測。
