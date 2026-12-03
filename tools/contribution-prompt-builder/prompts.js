const RAW_BASE = "https://raw.githubusercontent.com/Hong-Kong-Heritage-Archive/hongkong-book/refs/heads/main/"
const VERIFY = "<!-- verify -->"
const SPECS = {
  book: ["book", "books"],
  person: ["people", "people"],
  meme: ["meme", "memes"],
  resource: ["resource", "resources"],
  context: ["context", "context"]
}

export function rawUrl(path) {
  return RAW_BASE + path.split("/").map(encodeURIComponent).join("/")
}

function references(types, templateTypes = types) {
  return [
    "## 格式規範",
    "請讀取以下原始檔案，依 schema 欄位及範本產生 zh-HK Markdown。",
    ...types.flatMap((type) => {
      const [schema, directory] = SPECS[type]
      return [
        `- Schema：${rawUrl(`schemas/${schema}.schema.json`)}`,
        `- 撰寫規範：${rawUrl(`.github/instructions/${directory}.instructions.md`)}`
      ]
    }),
    ...templateTypes.map((type) => `- 空白範本：${rawUrl(`knowledge/${SPECS[type][1]}/_template.md`)}`)
  ].join("\n")
}

function personDetails(person) {
  return [
    `- 姓名（zh-HK）：${person.name}`,
    `- 英文姓名：${person.nameEn || "留空"}`,
    `- 出生年份：${person.born || `待查 ${VERIFY}`}`,
    person.died && `- 逝世年份：${person.died}`,
    `- 身分／角色：${person.roles || `請根據可查證來源確認 ${VERIFY}`}`,
    `- 主題標籤：${person.themes || "未提供"}`
  ].filter(Boolean).join("\n")
}

const PERSON_RULES = `出生年份未知時按 schema 填 0，並在 frontmatter 後標記 ${VERIFY}。逝世年份只在適用且可查證時填入。請根據出處核實身分與角色，有待查證的資料要明確標記。若生平涉及具爭議的政治或法律歷史，請陳述事實、註明出處，避免評價檢控、定罪或政治立場的正當性。人物檔案由建置流程生成 books: 欄位，草稿請省略該欄位。`
const PERSON_BOOK_EDIT = "確認現有書目中的同一人物，把純文字姓名替換成該人物 slug 字串。作者填入 authors:，書中重要討論對象填入 people:。遇到舊版單一 author: 欄位時，把作者改用 authors: 陣列。請保留其餘作者和人物。"
const FACT_BASED_RULES = "可查證事實（fact-based）：為事實提供可核對的來源，first_documented 記錄該事實發生或確立的年份。"
const ORIGINAL_ARGUMENT_RULES = "本站原創論述（original-argument）：在「## What it is」開頭明確聲明這是本站提出的分析框架，尚無既有學術共識或已證實事實的地位，並邀請知悉相關研究的讀者透過 Issue 或 PR 補充來源。first_documented 填本站首次提出這個框架的年份，在欄位旁用 YAML 註解說明年份的意思。全文須維持詮釋或批評的語氣。"

function newFile(path, instruction) {
  return `### 檔案：${path}（新建）\n${instruction}`
}

function editBook(book, instruction) {
  return `### 檔案：${book.path}（修改現有檔案）\n${instruction} 只列出需要修改的部分。`
}

function bookSources(books) {
  return books.map((book) => `- 《${book.title}》：${rawUrl(book.path)}`).join("\n")
}

function bookConnection(link) {
  switch (link.kind) {
    case "existing-meme":
      return `- 使用現有 Meme「${link.entity.title}」（slug ${link.entity.slug}）。完整內容：${rawUrl(link.entity.path)}
  請在 memes: 加入 {slug: "${link.entity.slug}", relation: "..."}，依書中論述判斷 exemplifies、originates、subverts 或 critiques。定義見下列書籍 schema。`
    case "new-meme":
      return `- 建議新增 Meme。投稿者描述：${link.description}
  先檢查是否已有同義概念，再判斷它是否值得建立獨立條目，並在回覆開頭說明理由。若成立，請依以下兩種寫法判別，標示判斷及查證依據，交由我覆核：
  - ${FACT_BASED_RULES}
  - ${ORIGINAL_ARGUMENT_RULES}
  請依 Meme 規範及範本輸出完整新檔 knowledge/memes/{建議slug}.md，在新書的 memes: 加入相同 slug，並依書中內容選擇 relation。Meme 草稿請省略生成欄位 books:。`
    case "existing-person":
      return `- 使用現有人物「${link.entity.title}」（slug ${link.entity.slug}）。完整內容：${rawUrl(link.entity.path)}
  請把 slug 字串加入 ${link.field}: 陣列。作者屬 authors:，書中重要討論對象屬 people:。`
    case "plain-person":
      return `- 「${link.name}」首次出現，請以純文字姓名作佔位。作者填入 authors:，書中重要討論對象填入 people:。這個佔位符仍須配合另一項正式連結。`
    case "promote-person":
      return `- 人物升級。《${link.entity.title}》已有此人物的純文字提述：${rawUrl(link.entity.path)}
  請核對人物同時與新書及上述現有書目有關。確認符合至少兩本書的門檻後，再按以下資料建立正式人物頁：\n${personDetails(link.person)}
  ${PERSON_RULES}
  請同時輸出新人物頁 knowledge/people/{建議slug}.md，以及 ${link.entity.path} 的欄位修改。${PERSON_BOOK_EDIT}
  在新書使用同一個 slug 字串。作者填入 authors:，書中重要討論對象填入 people:。未能核實此人在兩本書中的身分時，請指出欠缺的資料。`
    default:
      throw new Error(`Unknown book connection: ${link.kind}`)
  }
}

function buildBook(data) {
  const sections = [
    `我想為 hongkong-book.md 新增一本書的條目。請依規格產生完整 Markdown。建議路徑為 knowledge/books/${data.type}/{建議slug}/index.md。`,
    `## 新書資料
- 書名：${data.title}
- 類型：${data.type}
- 作者：${data.author || `待查 ${VERIFY}`}
- 出版年份：${data.year || `待查 ${VERIFY}`}
- ISBN：${data.isbn || `待查 ${VERIFY}`}
- 出版社：${data.publisher || `待查 ${VERIFY}`}`,
    `## 連結規定
新書必須透過帶 relation 的 memes: 項目，或 authors:/people: 中指向正式人物頁面的 slug，擁有至少一項合規連結。同一次投稿可以建立相關的 Meme 或人物檔案。未連到人物頁的純文字姓名、related_books: 和 availability: 均不計入。若審視後沒有可用的合規連結，請先指出缺少的連結，等待我補充資料再撰寫。

${data.links.map(bookConnection).join("\n\n")}`
  ]

  if (data.relatedBooks.length) {
    const books = data.relatedBooks.map(({ entity, relation }) =>
      `- 《${entity.title}》（slug ${entity.slug}），關聯 ${relation}：${rawUrl(entity.path)}`)
    sections.push(`## 補充：related_books\n${books.join("\n")}\n只在新書加入對應的 {slug, relation} 項目。請核對關聯，僅保留有根據的項目。`)
  }

  if (data.ecopy) {
    const physical = data.physicalAccess.map(({ type, name, url, notes }) =>
      `- type: ${type}；name: ${name}${url ? `；url: ${url}` : ""}${notes ? `；notes: ${notes}` : ""}`)
    sections.push(`## 補充：availability\n電子版狀態：${data.ecopy}。${physical.length ? `\n實體書取得途徑（physical_access）：\n${physical.join("\n")}` : ""}\n請按書籍 schema 加入 availability:。`)
  }

  const templates = ["book"]
  if (data.links.some(({ kind }) => kind === "new-meme")) templates.push("meme")
  if (data.links.some(({ kind }) => kind === "promote-person")) templates.push("person")
  const compound = templates.length > 1
  sections.push(
    references(["book", "meme", "person", "resource"], templates),
    `## 合法性與查證
- 全文請用原創文字撰寫。嚴禁逐字重製書籍原文，包括在引文區塊重製內容。摘要與分析須使用自己的句式和段落安排。
- 書目事實有疑問時請留空，按 schema 使用 0 表示未知出版年份、空字串表示未查證的字串欄位，並在 frontmatter 後加 ${VERIFY} 註明待查欄位。請勿臆測。
- 依 30-Second Overview、5-Minute Summary、Why It Matters 三層撰寫。在 Why It Matters 以具體論據交代本書與所選條目的實質關係。`,
    compound
      ? `## 輸出格式
請逐檔輸出，以「### 檔案：路徑（新建／修改現有檔案）」標示新書及各項實際成立的複合貢獻。新建檔案須有完整 Markdown。已有檔案只列出變更的欄位，若同一檔案有多項變更，合併列於同一節。我會逐一在 GitHub 新增或編輯檔案並提交 PR。`
      : "## 輸出格式\n請直接輸出新書完整 Markdown，包含 frontmatter 及正文。我會在 GitHub 新增檔案並提交 PR。"
  )
  return sections.join("\n\n")
}

function buildPerson(data) {
  return [
    `我想為 hongkong-book.md 將「${data.name}」升級為正式人物頁。請核對此人物已在以下 ${data.books.length} 本現有書籍以純文字出現：\n${bookSources(data.books)}`,
    `## 人物資料\n${personDetails(data)}`,
    references(["person"]),
    `## 人物與書目規則\n${PERSON_RULES}\n${PERSON_BOOK_EDIT}\n若來源不足以核實兩本書的關聯，請說明所欠資料，待我補充。`,
    "## 輸出格式",
    newFile("knowledge/people/{建議slug}.md", "完整人物頁 Markdown，包含 frontmatter 和正文。"),
    ...data.books.map((book) => editBook(book, "列出應替換的姓名、對應的 authors: 或 people: 欄位，以及應填入的 slug 字串。")),
    "我會在 GitHub 新增人物頁、編輯上述書籍，並提交 PR。"
  ].join("\n\n")
}

function buildMeme(data) {
  const guidelines = data.classification === "fact-based" ? FACT_BASED_RULES : ORIGINAL_ARGUMENT_RULES
  const bookList = data.books.map(({ entity, relation }) =>
    `- 《${entity.title}》，關聯 ${relation}：${rawUrl(entity.path)}`)
  return [
    "我想為 hongkong-book.md 新增一個 Meme／概念條目。請依規格產生完整 Markdown。",
    `## 基本資料
- 標題（zh-HK）：${data.title}
- 英文標題：${data.titleEn || "留空"}
- 首次記錄或提出年份：${data.year || `待查 ${VERIFY}`}
- 主題標籤：${data.themes || "未提供"}
- 投稿者選擇的分類：${data.classification}`,
    `## 分類與撰寫規定
${guidelines}
請核查分類及來源。若有理由改判，先說明依據，讓我覆核。請查找同義的現有概念，發現重複時先指出對應條目。若年份未知，按 schema 填 0 並在 frontmatter 後標記 ${VERIFY}。請省略由建置流程生成的 books: 欄位。`,
    `## 連結至現有書籍\n${bookList.join("\n")}`,
    references(["meme"]),
    "## 輸出格式",
    newFile("knowledge/memes/{建議slug}.md", "完整 Meme 頁面 Markdown，包含 frontmatter 和正文。"),
    ...data.books.map(({ entity, relation }) => editBook(entity, `在 memes: 加入 {slug: "{建議slug}", relation: "${relation}"}。`))
  ].join("\n\n")
}

function buildResource(data) {
  return [
    `我想為 hongkong-book.md 將「${data.name}」升級為正式資源頁。請核對以下 ${data.books.length} 本書的 availability.physical_access 確實以純文字引用同一資源：\n${bookSources(data.books)}`,
    `## 資源資料
- 名稱（zh-HK）：${data.name}
- 英文名稱：${data.nameEn || "留空"}
- 類型：${data.type}
- 網址：${data.url || "留空"}`,
    references(["resource"]),
    `## 資源與書目規則\n沿用來源書目在 physical_access 所用的名稱。說明讀者如何利用資源取得實體書。請省略由建置流程生成的 books: 欄位。若來源不足以核實至少兩本書的引用，請說明所欠資料，待我補充。`,
    "## 輸出格式",
    newFile("knowledge/resources/{建議slug}.md", "完整資源頁 Markdown，包含 frontmatter 和正文。"),
    ...data.books.map((book) => editBook(book, `在 availability.physical_access 對應項目加入 slug: "{建議slug}"，保留原有 name:。`))
  ].join("\n\n")
}

function buildContext(data) {
  const directory = { era: "eras", place: "places", theme: "themes" }[data.type]
  const sections = [
    `我想為 hongkong-book.md 新增一篇 Context 文章。請依規格產生完整 Markdown。建議路徑為 knowledge/context/${directory}/{建議slug}.md。`,
    `## 基本資料\n- 類型：${data.type}\n- 標題（zh-HK）：${data.title}\n- 題材具爭議性：${data.contested ? "是" : "否"}`
  ]
  if (data.contested) {
    sections.push(`## 必須包含 Perspectives 一節
請填寫 frontmatter 的 perspectives:，並在正文加入「## Perspectives」。並列至少兩種有出處的觀點，各自標明其立場或來源傳統，例如官方、本地民間或學術批評。以同等的出處標準呈現每種觀點。此類投稿須由兩位核心審核者聯署，審核要求只供投稿者參考。`)
  }
  if (data.books.length) {
    sections.push(`## 應引用及連結的現有書籍
${bookSources(data.books)}
請在正文以儲存庫內的相對路徑連結上述書目，例如 ../../books/fiction/{slug}/index.md。這些連結是延伸閱讀，請避免重述書目摘要。`)
  }
  sections.push(
    references(["context"]),
    "## 輸出格式\n請直接輸出完整 Markdown，包括 frontmatter 和正文。我會在 GitHub 新增檔案並提交 PR。"
  )
  return sections.join("\n\n")
}

export const buildPrompt = { book: buildBook, person: buildPerson, meme: buildMeme, resource: buildResource, context: buildContext }
