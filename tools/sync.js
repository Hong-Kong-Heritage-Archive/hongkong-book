#!/usr/bin/env node

import fs from "node:fs/promises"
import path from "node:path"
import { execFile } from "node:child_process"
import { promisify } from "node:util"

import matter from "gray-matter"

import {
  ROOT_DIR,
  buildEditUrl,
  ensureDir,
  extractMarkdownLinks,
  getBookMemeRefs,
  getBookRelatedBooks,
  getSectionContent,
  normalizeWhitespace,
  resolveEditBaseUrl,
  splitH2Sections,
  toEntityUrlPath,
  writeTextFile
} from "./lib/content.js"
import { runValidation } from "./lib/validation.js"

const GENERATED_ROOT = path.join(ROOT_DIR, "generated")
const GENERATED_CONTENT_DIR = path.join(GENERATED_ROOT, "quartz-content")
const GENERATED_GRAPH_PATH = path.join(GENERATED_ROOT, "graph.json")
const GENERATED_ENTITY_INDEX_PATH = path.join(ROOT_DIR, "knowledge", ".generated", "entity-index.json")
const GENERATED_ENTITY_INDEX_SITE_PATH = path.join(GENERATED_CONTENT_DIR, "knowledge", ".generated", "entity-index.json")
const RAG_EXPORT_PATH = path.join(ROOT_DIR, "export", "rag.jsonl")
const LLMS_PATH = path.join(ROOT_DIR, "llms.txt")
const NEWEST_PATH = path.join(ROOT_DIR, "docs", "newest.md")
const TERMINOLOGY_PATH = path.join(ROOT_DIR, "TERMINOLOGY.md")
const execFileAsync = promisify(execFile)

async function getKnowledgeUpdateDates() {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["log", "--full-history", "--date=short", "--format=__COMMIT__%cs", "--name-only", "--", "knowledge"],
      { cwd: ROOT_DIR, maxBuffer: 10 * 1024 * 1024 }
    )

    const dates = new Map()
    let commitDate = ""
    for (const line of stdout.split(/\r?\n/)) {
      const value = line.trim()
      if (!value) continue
      if (value.startsWith("__COMMIT__")) {
        commitDate = value.slice("__COMMIT__".length)
      } else if (commitDate && !dates.has(value)) {
        dates.set(value, commitDate)
      }
    }
    return dates
  } catch (error) {
    console.warn("[警告] 無法讀取 Git 更新日期，將沿用索引或檔案修改時間：", error.message)
    return new Map()
  }
}

async function loadPreviousUpdatedDates() {
  try {
    const content = await fs.readFile(GENERATED_ENTITY_INDEX_PATH, "utf8")
    const entries = JSON.parse(content)
    return new Map(
      entries
        .filter((entry) => entry?.path && entry?.updated_at)
        .map((entry) => [entry.path, entry.updated_at])
    )
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.warn("[警告] 無法讀取既有 entity index：", error.message)
    }
    return new Map()
  }
}

async function getLastUpdatedAt(entry, gitDates, previousDates) {
  const gitDate = gitDates.get(entry.relPath)
  if (gitDate) {
    return gitDate
  }

  const previousDate = previousDates.get(entry.relPath)
  if (previousDate) {
    return previousDate
  }

  try {
    const stat = await fs.stat(entry.absPath)
    return stat.mtime.toISOString().slice(0, 10)
  } catch {
    return ""
  }
}

function normalizeLinkTarget(link, sourceRelPath) {
  if (!link) {
    return ""
  }

  if (/^(https?:|mailto:|#)/i.test(link)) {
    return ""
  }

  let cleaned = link.split("#")[0].trim()
  if (!cleaned) {
    return ""
  }

  if (cleaned.startsWith("/")) {
    cleaned = cleaned.slice(1)
  }

  if (cleaned.startsWith("knowledge/")) {
    return cleaned
  }

  const sourceDir = path.posix.dirname(sourceRelPath)
  const resolved = path.posix.normalize(path.posix.join(sourceDir, cleaned))
  if (resolved.startsWith("knowledge/")) {
    return resolved
  }

  return ""
}

function toRecordsForBook(entry) {
  const overview = getSectionContent(entry.body, "30-Second Overview")
  const summary = getSectionContent(entry.body, "5-Minute Summary")
  const analysis = getSectionContent(entry.body, "Why It Matters")

  return [
    { depth: "overview", text: normalizeWhitespace(overview) },
    { depth: "summary", text: normalizeWhitespace(summary) },
    { depth: "analysis", text: normalizeWhitespace(analysis) }
  ]
}

function toRecordsForMeme(entry) {
  const overview = getSectionContent(entry.body, "What it is")
  const summary = getSectionContent(entry.body, "Where it shows up")
  const analysis = normalizeWhitespace(entry.body)

  return [
    { depth: "overview", text: normalizeWhitespace(overview) },
    { depth: "summary", text: normalizeWhitespace(summary) },
    { depth: "analysis", text: analysis }
  ]
}

function toRecordsForPerson(entry) {
  const overview = getSectionContent(entry.body, "Biography")
  const summary = getSectionContent(entry.body, "Why They Matter to This Project")
  const analysis = normalizeWhitespace(entry.body)

  return [
    { depth: "overview", text: normalizeWhitespace(overview) },
    { depth: "summary", text: normalizeWhitespace(summary) },
    { depth: "analysis", text: analysis }
  ]
}

function toRecordsForContext(entry) {
  const sections = splitH2Sections(entry.body)
  const overview = sections[0]?.content ?? ""
  const summary = sections[1]?.content ?? ""
  const analysis = sections.slice(2).map((s) => s.content).join("\n\n") || entry.body

  return [
    { depth: "overview", text: normalizeWhitespace(overview) },
    { depth: "summary", text: normalizeWhitespace(summary) },
    { depth: "analysis", text: normalizeWhitespace(analysis) }
  ]
}

function metadataForEntry(entry) {
  return {
    kind: entry.kind,
    type: entry.data.type ?? "",
    era: Array.isArray(entry.data.era) ? entry.data.era : [],
    places: Array.isArray(entry.data.places) ? entry.data.places : [],
    themes: Array.isArray(entry.data.themes) ? entry.data.themes : [],
    roles: Array.isArray(entry.data.roles) ? entry.data.roles : [],
    status: entry.data.status ?? ""
  }
}

function toRagRecords(entry) {
  let chunks = []
  if (entry.kind === "book") {
    chunks = toRecordsForBook(entry)
  } else if (entry.kind === "meme") {
    chunks = toRecordsForMeme(entry)
  } else if (entry.kind === "person") {
    chunks = toRecordsForPerson(entry)
  } else {
    chunks = toRecordsForContext(entry)
  }

  return chunks.map((chunk) => ({
    id: `${entry.relPath}#${chunk.depth}`,
    type: entry.kind,
    title: String(entry.kind === "person" || entry.kind === "resource" ? entry.data.name ?? "" : entry.data.title ?? ""),
    metadata: metadataForEntry(entry),
    depth: chunk.depth,
    text: chunk.text,
    source_path: entry.relPath
  }))
}

function isPublishedForLlms(entry) {
  if (entry.kind === "book") {
    return entry.data.status === "published"
  }
  return true
}

function withEditLink(body, relPath) {
  const editUrl = buildEditUrl(relPath)
  const marker = "[在 GitHub 上編輯]"
  if (body.includes(marker)) {
    return body
  }
  return `${body.trim()}\n\n---\n\n[在 GitHub 上編輯](${editUrl})\n`
}

function generateLandingPageMarkdown({ counts, generatedAt, repoBaseUrl, branch }) {
  const exploreUrl = "./knowledge/books/"
  const graphViewUrl = "./graph/"
  const newestUrl = "./newest/"
  const terminologyUrl = "./terminology/"
  const knowledgeTreeUrl = `${repoBaseUrl}/tree/${branch}/knowledge`
  const issueUrl = `${repoBaseUrl}/issues/new`
  const pullsUrl = `${repoBaseUrl}/pulls`
  const specUrl = `${repoBaseUrl}/blob/${branch}/docs/spec.md`
  const contributingUrl = `${repoBaseUrl}/blob/${branch}/CONTRIBUTING.md`
  const noticeUrl = `${repoBaseUrl}/blob/${branch}/NOTICE.md`
  const bookTemplateUrl = `${repoBaseUrl}/blob/${branch}/knowledge/books/_template.md`
  const peopleTemplateUrl = `${repoBaseUrl}/blob/${branch}/knowledge/people/_template.md`
  const memeTemplateUrl = `${repoBaseUrl}/blob/${branch}/knowledge/memes/_template.md`
  const resourceTemplateUrl = `${repoBaseUrl}/blob/${branch}/knowledge/resources/_template.md`
  const contextTemplateUrl = `${repoBaseUrl}/blob/${branch}/knowledge/context/_template.md`
  const generatedDate = new Date(generatedAt).toISOString().slice(0, 10)

  return `---
title: hongkong-book.md
description: 以合法、開放授權方式建立可供人類與 AI 閱讀的香港書籍知識庫
---

# hongkong-book.md

現時訓練大型語言模型的資料，很大程度依賴各類「影子圖書館」，而香港（及台灣）版本的書籍在當中比例極低——這些市場規模相對小，亦相對守法。實際效果是：香港的文學及歷史觀點，在AI對世界的認知圖像中，結構性地缺席——並非出於惡意，只是「不存在」。

[開始探索瀏覽](${exploreUrl}) ｜ [GitHub 專案](${repoBaseUrl})

> ⚠️ 本站部分條目由 AI 輔助產生初稿，現正持續由人手審核改善中。現有試點條目保留 AI 協作註記，並按狀態欄位進入審核流程，歡迎你透過 [Issue](${issueUrl}) 或 [Pull Request](${pullsUrl}) 指正與修訂。

## 如何組成

### 書籍（books）

每本書一個條目，包含書目資料、原創摘要與策展分析，不收錄原書全文。

### 人物（people）

把同一作者／主題人物從散落於多本書的純文字提述，集中成一個正式人物頁，便於維護查證與跨書連結。

### 概念母題（memes）

把跨書重複出現的概念連成圖譜，讓虛構與非虛構作品可以互相對讀。

### 資源（resources）

記錄圖書館、借閱平台與書店等實體取得途徑，避免同一資訊在每本書中重複貼上、逐漸失去同步。

### 脈絡長文（context essays）

補充年代、地點與主題背景，作為延伸閱讀而非取代書籍條目。

詳細欄位與生成規則： [docs/spec.md](${specUrl})。

## 現況

目前為 Phase 0 試點階段。

- 書籍條目：${counts.books}
- 人物頁：${counts.people}
- 概念母題：${counts.memes}
- 資源頁：${counts.resources}
- 脈絡長文：${counts.context}
- 最後同步：${generatedDate}

## 探索圖譜與原始資料

- [探索知識圖譜](${graphViewUrl})
- [瀏覽最新更新](${newestUrl})
- [瀏覽 SSOT 原始資料（knowledge/）](${knowledgeTreeUrl})

## 為何採用 zh-HK

本計劃以 zh-HK 作為單一事實來源語言，不是為了把繁體字本身當成宣言，而是為了保留香港語境中實際使用的書寫慣例與詞彙系統。根據 [TERMINOLOGY.md](${terminologyUrl})，新詞拼寫預設採用粵拼（Jyutping），並以香港慣用表達維持條目一致性。這樣做的目的，是讓下游讀者與 AI 系統讀到的不是抽象「中文」，而是可追溯、可維護、屬於香港語境的表述。

## 如何貢獻

貢獻須使用你真實的GitHub身分。本計劃現階段不支援匿名或化名提交。

- [貢獻指南（CONTRIBUTING.md）](${contributingUrl})
- <a href="./contribute/new" data-router-ignore data-no-popover="true">生成貢獻提示工具</a>
- [書籍模板](${bookTemplateUrl})
- [人物模板](${peopleTemplateUrl})
- [概念模板](${memeTemplateUrl})
- [資源模板](${resourceTemplateUrl})
- [脈絡模板](${contextTemplateUrl})

## 授權

本庫房原創內容以 CC0 釋出；書籍本身版權不受影響。範圍說明見 [NOTICE.md](${noticeUrl})。
`
}

function generateGraphPageMarkdown({ nodeCount, edgeCount, generatedAt }) {
  const generatedDate = new Date(generatedAt).toISOString()
  return `---
title: 知識圖譜
description: 由 frontmatter 明確連結生成的圖譜視圖與資料檔
---

# 知識圖譜

此頁顯示的關聯只來自明確欄位連結（例如 books 的 memes 參照），不從內文語意推論。

- 節點數：${nodeCount}
- 連線數：${edgeCount}
- 產生時間：${generatedDate}

[下載圖譜資料（graph.json）](../graph.json)
`
}

async function main() {
  const result = await runValidation()

  if (result.failures.length > 0) {
    console.error("\n[失敗] sync 前置驗證未通過：")
    for (const failure of result.failures) {
      console.error(`- ${failure.relPath}: ${failure.reason}`)
    }
    process.exit(1)
  }

  if (result.warnings.length > 0) {
    console.log("\n[警告] sync 持續執行，但請人工覆核以下項目：")
    for (const warning of result.warnings) {
      console.log(`- ${warning.relPath}: ${warning.reason}`)
    }
  }

  const entries = result.entries
  const generatedAt = new Date().toISOString()
  const [gitDates, previousUpdatedDates] = await Promise.all([
    getKnowledgeUpdateDates(),
    loadPreviousUpdatedDates()
  ])
  const branch = process.env.HKB_GITHUB_BRANCH ?? "main"
  const repoBaseUrl = resolveEditBaseUrl()
  const entryByPath = new Map(entries.map((entry) => [entry.relPath, entry]))

  const memeBacklinks = new Map(entries.filter((e) => e.kind === "meme").map((e) => [e.slug, []]))
  const personBacklinks = new Map(entries.filter((e) => e.kind === "person").map((e) => [e.slug, []]))
  const resourceBacklinks = new Map(entries.filter((e) => e.kind === "resource").map((e) => [e.slug, []]))
  for (const book of entries.filter((e) => e.kind === "book")) {
    const memeRefs = getBookMemeRefs(book)
    for (const ref of memeRefs) {
      if (memeBacklinks.has(ref.slug)) {
        memeBacklinks.get(ref.slug).push(book.relPath)
      }
    }

    const authorRefs = Array.isArray(book.data.authors) ? book.data.authors : []
    const legacyAuthor = String(book.data.author ?? "").trim()
    const peopleRefs = Array.isArray(book.data.people) ? book.data.people : []
    for (const reference of [...authorRefs, ...(legacyAuthor ? [legacyAuthor] : []), ...peopleRefs]) {
      if (personBacklinks.has(reference)) {
        personBacklinks.get(reference).push(book.relPath)
      }
    }

    const physicalAccess = Array.isArray(book.data.availability?.physical_access)
      ? book.data.availability.physical_access
      : []
    for (const resource of physicalAccess) {
      if (resource.slug && resourceBacklinks.has(resource.slug)) {
        resourceBacklinks.get(resource.slug).push(book.relPath)
      }
    }
  }

  const nodes = entries.map((entry) => ({
    id: entry.relPath,
    slug: entry.slug,
    kind: entry.kind,
    title: entry.kind === "person" || entry.kind === "resource" ? entry.data.name ?? "" : entry.data.title ?? "",
    source_path: entry.relPath,
    url_path: toEntityUrlPath(entry.relPath)
  }))

  const edges = []
  for (const book of entries.filter((e) => e.kind === "book")) {
    const memeRefs = getBookMemeRefs(book)
    for (const ref of memeRefs) {
      const targetPath = `knowledge/memes/${ref.slug}.md`
      if (entryByPath.has(targetPath)) {
        edges.push({
          from: book.relPath,
          to: targetPath,
          kind: "book-meme",
          relation: ref.relation
        })
      }
    }

    const relatedBookRefs = getBookRelatedBooks(book)
    for (const ref of relatedBookRefs) {
      const targetEntry = entries.find((e) => e.kind === "book" && e.slug === ref.slug)
      if (targetEntry) {
        edges.push({
          from: book.relPath,
          to: targetEntry.relPath,
          kind: "book-book",
          relation: ref.relation
        })
      }
    }

    const physicalAccessRefs = Array.isArray(book.data.availability?.physical_access)
      ? book.data.availability.physical_access
      : []
    for (const resource of physicalAccessRefs) {
      const targetPath = `knowledge/resources/${resource.slug}.md`
      if (resource.slug && entryByPath.has(targetPath)) {
        edges.push({
          from: book.relPath,
          to: targetPath,
          kind: "book-resource"
        })
      }
    }

    const authorRefs = Array.isArray(book.data.authors) ? book.data.authors : []
    const legacyAuthor = String(book.data.author ?? "").trim()
    const peopleRefs = Array.isArray(book.data.people) ? book.data.people : []
    for (const reference of [...authorRefs, ...(legacyAuthor ? [legacyAuthor] : []), ...peopleRefs]) {
      const targetPath = `knowledge/people/${reference}.md`
      if (entryByPath.has(targetPath)) {
        edges.push({
          from: book.relPath,
          to: targetPath,
          kind: Array.isArray(book.data.people) && book.data.people.includes(reference) ? "book-person" : "book-author"
        })
      }
    }
  }

  for (const context of entries.filter((e) => e.kind === "context")) {
    const links = extractMarkdownLinks(context.body)
    for (const link of links) {
      const targetPath = normalizeLinkTarget(link, context.relPath)
      if (!targetPath) {
        continue
      }
      if (entryByPath.has(targetPath)) {
        edges.push({
          from: context.relPath,
          to: targetPath,
          kind: "context-link"
        })
      }
    }
  }

  const updatedDates = new Map(
    await Promise.all(entries.map(async (entry) => [
      entry.relPath,
      await getLastUpdatedAt(entry, gitDates, previousUpdatedDates)
    ]))
  )

  await fs.rm(GENERATED_CONTENT_DIR, { recursive: true, force: true })
  await ensureDir(GENERATED_CONTENT_DIR)

  for (const entry of entries) {
    const outputPath = path.join(GENERATED_CONTENT_DIR, entry.relPath)
    const data = JSON.parse(JSON.stringify(entry.data ?? {}))
    data.modified = updatedDates.get(entry.relPath) ?? ""

    if (entry.kind === "person" && !data.title) {
      data.title = data.name ?? entry.slug
    }
    if (entry.kind === "resource" && !data.title) {
      data.title = data.name ?? entry.slug
    }

    if (entry.kind === "meme") {
      data.books = (memeBacklinks.get(entry.slug) ?? []).sort((a, b) => a.localeCompare(b, "en"))
    } else if (entry.kind === "person") {
      data.books = (personBacklinks.get(entry.slug) ?? []).sort((a, b) => a.localeCompare(b, "en"))
    } else if (entry.kind === "resource") {
      data.books = (resourceBacklinks.get(entry.slug) ?? []).sort((a, b) => a.localeCompare(b, "en"))
    }

    const bodyWithEdit = withEditLink(entry.body, entry.relPath)
    const output = matter.stringify(bodyWithEdit, data)
    await writeTextFile(outputPath, output)
  }

  const entityIndex = await Promise.all(
    entries.map((entry) => ({
      slug: entry.slug,
      title: entry.kind === "person" || entry.kind === "resource" ? entry.data.name ?? "" : entry.data.title ?? "",
      type: entry.kind,
      path: entry.relPath,
      updated_at: updatedDates.get(entry.relPath) ?? ""
    }))
  )
  entityIndex.sort((a, b) => a.slug.localeCompare(b.slug, "zh-HK"))

  const entityIndexJson = `${JSON.stringify(entityIndex, null, 2)}\n`
  await writeTextFile(GENERATED_ENTITY_INDEX_PATH, entityIndexJson)
  await writeTextFile(GENERATED_ENTITY_INDEX_SITE_PATH, entityIndexJson)

  const graphPayload = {
    generated_at: generatedAt,
    nodes,
    edges
  }
  await writeTextFile(GENERATED_GRAPH_PATH, `${JSON.stringify(graphPayload, null, 2)}\n`)
  await writeTextFile(path.join(GENERATED_CONTENT_DIR, "graph.json"), `${JSON.stringify(graphPayload, null, 2)}\n`)

  const counts = {
    books: entries.filter((entry) => entry.kind === "book").length,
    people: entries.filter((entry) => entry.kind === "person").length,
    memes: entries.filter((entry) => entry.kind === "meme").length,
    context: entries.filter((entry) => entry.kind === "context").length,
    resources: entries.filter((entry) => entry.kind === "resource").length
  }

  const landingMarkdown = generateLandingPageMarkdown({
    counts,
    generatedAt,
    repoBaseUrl,
    branch
  })
  await writeTextFile(path.join(GENERATED_CONTENT_DIR, "index.md"), landingMarkdown)

  const graphMarkdown = generateGraphPageMarkdown({
    nodeCount: nodes.length,
    edgeCount: edges.length,
    generatedAt
  })
  await writeTextFile(path.join(GENERATED_CONTENT_DIR, "graph", "index.md"), graphMarkdown)

  const newestMarkdown = await fs.readFile(NEWEST_PATH, "utf8")
  await writeTextFile(path.join(GENERATED_CONTENT_DIR, "newest", "index.md"), newestMarkdown)

  const terminologyMarkdown = await fs.readFile(TERMINOLOGY_PATH, "utf8")
  const terminologyWithEdit = withEditLink(terminologyMarkdown, "TERMINOLOGY.md")
  await writeTextFile(
    path.join(GENERATED_CONTENT_DIR, "terminology", "index.md"),
    matter.stringify(terminologyWithEdit, { title: "用語及標籤規範" })
  )

  const ragRecords = entries.flatMap((entry) => toRagRecords(entry))
  const ragLines = ragRecords.map((record) => JSON.stringify(record)).join("\n")
  await writeTextFile(RAG_EXPORT_PATH, `${ragLines}\n`)

  const siteBaseUrl = (process.env.HKB_SITE_URL ?? "https://example.com").replace(/\/$/, "")
  const llmsLines = [
    "# llms.txt",
    "# 此檔由 tools/sync.js 產生，列出可供 AI 系統抓取的已發布內容。",
    ""
  ]

  for (const entry of entries.filter(isPublishedForLlms)) {
    const title = String(entry.data.title ?? entry.slug)
    const urlPath = toEntityUrlPath(entry.relPath)
    llmsLines.push(`- ${title}: ${siteBaseUrl}${urlPath}`)
  }
  await writeTextFile(LLMS_PATH, `${llmsLines.join("\n")}\n`)

  console.log("\n[完成] sync 輸出已更新：")
  console.log(`- ${path.relative(ROOT_DIR, GENERATED_CONTENT_DIR)}`)
  console.log(`- ${path.relative(ROOT_DIR, GENERATED_GRAPH_PATH)}`)
  console.log(`- ${path.relative(ROOT_DIR, RAG_EXPORT_PATH)}`)
  console.log(`- ${path.relative(ROOT_DIR, LLMS_PATH)}`)
}

main().catch((error) => {
  console.error("\n[錯誤] sync 執行失敗：", error)
  process.exit(1)
})
