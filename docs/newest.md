---
title: 最新更新
description: knowledge/ 下各頁面的最後更新日期與標題
---

# 最新更新

依 Git 最後提交日期由新至舊排列。

<div id="latest-updates-status">載入中…</div>

<table id="latest-updates-table" hidden>
  <thead>
    <tr>
      <th>更新日期</th>
      <th>類別</th>
      <th>頁面標題</th>
    </tr>
  </thead>
  <tbody></tbody>
</table>

<script>
(async () => {
  const status = document.getElementById("latest-updates-status")
  const table = document.getElementById("latest-updates-table")
  const tbody = table.querySelector("tbody")

  const categoryLabels = {
    book: "書籍",
    person: "人物",
    meme: "概念母題",
    resource: "資源",
    context: "脈絡長文"
  }

  function getCategory(entry) {
    if (entry.type === "book") {
      if (entry.path.includes("/fiction/")) return "書籍・小說"
      if (entry.path.includes("/non-fiction/")) return "書籍・非小說"
    }
    if (entry.type === "context") {
      if (entry.path.includes("/eras/")) return "脈絡・年代"
      if (entry.path.includes("/places/")) return "脈絡・地點"
      if (entry.path.includes("/themes/")) return "脈絡・主題"
    }
    return categoryLabels[entry.type] || entry.type
  }

  try {
    const response = await fetch("../knowledge/.generated/entity-index.json")
    if (!response.ok) throw new Error(`HTTP ${response.status}`)

    const entries = await response.json()
    entries.sort((a, b) => {
      if (a.updated_at !== b.updated_at) {
        if (!a.updated_at) return 1
        if (!b.updated_at) return -1
        return b.updated_at.localeCompare(a.updated_at)
      }
      return a.title.localeCompare(b.title, "zh-HK")
    })

    for (const entry of entries) {
      const row = document.createElement("tr")

      const dateCell = document.createElement("td")
      dateCell.textContent = entry.updated_at || "未知"

      const categoryCell = document.createElement("td")
      categoryCell.textContent = getCategory(entry)

      const titleCell = document.createElement("td")
      const titleLink = document.createElement("a")
      titleLink.href = `../${entry.path.replace(/\/index\.md$/, "").replace(/\.md$/, "")}/`
      titleLink.textContent = entry.title
      titleCell.appendChild(titleLink)

      row.append(dateCell, categoryCell, titleCell)
      tbody.appendChild(row)
    }

    status.hidden = true
    table.hidden = false
  } catch (error) {
    status.textContent = "無法載入最新更新資料。"
    console.error(error)
  }
})()
</script>
