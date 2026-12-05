import { buildPrompt, rawUrl } from "./prompts.js"

const BOOK_FIELDS = [
  ["authors", "書籍作者（authors）"],
  ["people", "書中重要討論對象（people）"]
]
const RESOURCE_TYPES = [
  ["library", "圖書館（library）"],
  ["lending-app", "借閱平台（lending-app）"],
  ["bookstore", "書店（bookstore）"],
  ["other", "其他（other）"]
]
const MEME_RELATIONS = [
  ["exemplifies", "體現（exemplifies）"],
  ["originates", "首見（originates）"],
  ["subverts", "顛覆（subverts）"],
  ["critiques", "批判（critiques）"]
]
const BOOK_RELATIONS = [
  ["fictionalizes", "虛構化（fictionalizes）"],
  ["responds_to", "回應（responds_to）"],
  ["inherits", "承襲（inherits）"],
  ["criticizes", "批評（criticizes）"]
]
const CONNECTIONS = [
  ["existing-meme", "使用現有 Meme"],
  ["new-meme", "建議新增 Meme"],
  ["existing-person", "使用現有人物頁"],
  ["plain-person", "以純文字記下首次出現的人物"],
  ["promote-person", "升級已在其他書籍出現的人物"]
]

const byId = (id) => document.getElementById(id)
const form = byId("builder-form")
const tabs = [...document.querySelectorAll("[role=tab]")]
const panels = Object.fromEntries(tabs.map((tab) => [tab.dataset.flow, byId(tab.getAttribute("aria-controls"))]))
const ecopy = panels.book.querySelector("[name=ecopy]")
const physical = byId("physical-access")
const preview = byId("prompt")
const generate = byId("generate")
const copy = byId("copy")
const feedback = byId("feedback")

let activeType
let entities = null
let indexError = false

const indexReady = fetch(new URL("../knowledge/.generated/entity-index.json", import.meta.url))
  .then((response) => {
    if (!response.ok) throw new Error("Entity index is unavailable")
    return response.json()
  })
  .then((entries) => {
    if (!Array.isArray(entries)) throw new Error("Invalid entity index")
    entities = entries
  })
  .catch(() => {
    indexError = true
    byId("index-error").hidden = false
  })

function element(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

function label(text, control) {
  return element("label", {}, text, control)
}

function fillSelect(select, options, placeholder, value = "") {
  if (placeholder) select.add(new Option(placeholder, ""))
  for (const [key, label] of options) select.add(new Option(label, key))
  select.value = value
  return select
}

function cloneTemplate(id, destination) {
  destination.append(byId(id).content.cloneNode(true))
}

function readFields(container) {
  const controls = container.querySelectorAll("input[name], select[name], textarea[name]")
  return Object.fromEntries([...controls]
    .filter((control) => control.type !== "radio" || control.checked)
    .map(({ name, value }) => [name, value.trim()]))
}

function searchText(value) {
  return value.normalize("NFKC").toLocaleLowerCase("zh-HK")
}

function searchPicker(host, { types, searchLabel, multiple = false, lookup = false, relations, defaultRelation = "" }) {
  const search = element("input", {
    type: "search", placeholder: "輸入名稱或 slug", autocomplete: "off"
  })
  const selectedList = element("ul", { className: "picker-list picker-selected" })
  const results = element("ul", { className: "picker-list picker-results" })
  const message = element("p", { className: "help" })
  message.setAttribute("aria-live", "polite")
  const selected = new Map()
  const resultLimit = 12
  host.classList.add("picker")
  host.append(label(searchLabel, search), selectedList, message, results)

  function renderSelection() {
    selectedList.replaceChildren(...[...selected.values()].map((item) => {
      const { entity } = item
      const remove = element("button", { type: "button", className: "remove" }, "移除")
      remove.setAttribute("aria-label", "移除 " + entity.title)
      remove.addEventListener("click", () => {
        selected.delete(entity.path)
        renderSelection()
        renderResults()
        refresh()
        search.focus()
      })
      const row = element("li", {}, element("span", {}, entity.title), remove)
      if (relations) {
        const select = fillSelect(element("select", {}), relations, defaultRelation ? "" : "選擇關聯類型", item.relation)
        select.addEventListener("change", () => {
          item.relation = select.value
          refresh()
        })
        row.append(label("與「" + entity.title + "」的關聯", select))
      }
      return row
    }))
  }

  function renderResults() {
    results.replaceChildren()
    if (!entities) {
      message.textContent = indexError ? "目前無法搜尋。" : "正在載入條目索引…"
      return
    }
    const query = searchText(search.value.trim())
    if (!query) {
      message.textContent = ""
      return
    }
    const terms = query.split(/\s+/)
    const matches = entities.filter((entity) => {
      if (!types.includes(entity.type) || selected.has(entity.path)) return false
      const searchable = searchText(entity.title + " " + entity.slug)
      return terms.every((term) => searchable.includes(term))
    })
    if (!matches.length) {
      message.textContent = "找不到符合的條目。"
      return
    }
    message.textContent = matches.length > resultLimit
      ? "找到 " + matches.length + " 項。請收窄搜尋以查看其餘結果。"
      : "找到 " + matches.length + " 項。"
    for (const entity of matches.slice(0, resultLimit)) {
      const name = element("span", {}, entity.title)
      const slug = element("small", {}, entity.slug)
      let action
      if (lookup) {
        action = element("a", { href: rawUrl(entity.path), target: "_blank", rel: "noopener" }, name, slug)
      } else {
        action = element("button", { type: "button" }, name, slug)
        action.addEventListener("click", () => {
          if (!multiple) selected.clear()
          selected.set(entity.path, { entity, relation: defaultRelation })
          search.value = ""
          renderSelection()
          renderResults()
          refresh()
          search.focus()
        })
      }
      results.append(element("li", {}, action))
    }
  }

  search.addEventListener("input", (event) => {
    event.stopPropagation()
    renderResults()
  })
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") event.preventDefault()
  })
  renderResults()
  indexReady.then(renderResults)

  return { values: () => [...selected.values()] }
}

const pickBooks = (id) => searchPicker(byId(id), { types: ["book"], searchLabel: "搜尋書籍", multiple: true })
const personBooks = pickBooks("person-books")
const resourceBooks = pickBooks("resource-books")
const contextBooks = pickBooks("context-books")
const memeBooks = searchPicker(byId("meme-books"), {
  types: ["book"], searchLabel: "搜尋書籍", multiple: true, relations: MEME_RELATIONS, defaultRelation: "exemplifies"
})
const relatedBooks = searchPicker(byId("related-books"), {
  types: ["book"], searchLabel: "搜尋相關書籍", multiple: true, relations: BOOK_RELATIONS
})
searchPicker(byId("meme-duplicates"), { types: ["meme"], searchLabel: "搜尋現有概念", lookup: true })
cloneTemplate("person-template", byId("person-fields"))
fillSelect(panels.resource.querySelector("[name=type]"), RESOURCE_TYPES, "選擇資源類型")

const bookConnections = new Set()
const physicalRows = byId("physical-rows")

function removeButton(labelText, remove) {
  const button = element("button", { type: "button", className: "remove" }, "移除")
  button.setAttribute("aria-label", labelText)
  button.addEventListener("click", remove)
  return button
}

function addConnection() {
  const kind = fillSelect(element("select", {}), CONNECTIONS, "選擇連結方式")
  const details = element("div", { className: "connection-fields", hidden: true })
  const row = element("div", { className: "entry-row" })
  let getLink = () => null
  const read = { selected: () => Boolean(kind.value), value: () => getLink() }
  const remove = removeButton("移除連結方式", () => {
    row.remove()
    bookConnections.delete(read)
    byId("add-connection").focus()
    refresh()
  })

  kind.addEventListener("change", () => {
    details.replaceChildren()
    details.hidden = !kind.value
    const selectedKind = kind.value
    const pickerHost = element("div", {})
    const getEntity = (types, searchLabel) => {
      details.append(pickerHost)
      const picker = searchPicker(pickerHost, { types, searchLabel })
      return () => picker.values()[0]?.entity
    }

    switch (selectedKind) {
      case "existing-meme": {
        const chosen = getEntity(["meme"], "搜尋現有 Meme")
        getLink = () => chosen() && { kind: selectedKind, entity: chosen() }
        break
      }
      case "new-meme": {
        const description = element("textarea", { rows: 3 })
        details.append(label("用自己的話描述這個概念，以及它如何連接這本書", description))
        getLink = () => description.value.trim() && { kind: selectedKind, description: description.value.trim() }
        break
      }
      case "existing-person": {
        const chosen = getEntity(["person"], "搜尋現有人物")
        const field = fillSelect(element("select", {}), BOOK_FIELDS, "選擇此人與新書的關係")
        details.append(label("此人在書中的身分", field))
        getLink = () => chosen() && field.value && { kind: selectedKind, entity: chosen(), field: field.value }
        break
      }
      case "plain-person": {
        const name = element("input", { type: "text" })
        details.append(
          label("人物姓名", name),
          element("p", { className: "notice" }, "純文字人名只作佔位，請再加入 Meme 連結或正式人物連結，方可產生提示。")
        )
        getLink = () => name.value.trim() && { kind: selectedKind, name: name.value.trim() }
        break
      }
      case "promote-person": {
        const personLink = element("a", { href: "?type=person" }, "人物分頁")
        personLink.addEventListener("click", (event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          setType("person", true).focus()
        })
        details.append(element("p", { className: "help" },
          "已知道兩本現有書籍時，可用", personLink, "升級。本表單的資料會保留。若第二本是正在新增的書，請在這裏繼續。"
        ))
        details.append(element("p", { className: "help" }, "請選已有純文字提述這位人物的書。搜尋只涵蓋書名和 slug。"))
        const chosen = getEntity(["book"], "搜尋另一本現有書籍")
        const fields = element("div", { className: "fields" })
        cloneTemplate("person-template", fields)
        details.append(fields)
        getLink = () => {
          const person = readFields(fields)
          const entity = chosen()
          if (!person.name || !entity) return null
          return { kind: selectedKind, person, entity }
        }
        break
      }
      default:
        getLink = () => null
    }
    refresh()
  })

  row.append(element("div", { className: "row-head" }, label("連結方式", kind), remove), details)
  bookConnections.add(read)
  byId("book-connections").append(row)
  return kind
}

function addPhysical() {
  const row = element("div", { className: "entry-row" })
  const remove = removeButton("移除取得途徑", () => {
    row.remove()
    byId("add-physical").focus()
    refresh()
  })
  row.append(element("div", { className: "row-head" }, element("strong", {}, "取得途徑"), remove))
  cloneTemplate("physical-template", row)
  const type = fillSelect(row.querySelector("select"), RESOURCE_TYPES, "選擇資源類型")
  physicalRows.append(row)
  return type
}

function bookDraft() {
  const fields = readFields(panels.book.querySelector(".book-basics"))
  const rows = [...bookConnections].filter((row) => row.selected())
  const links = rows.map((row) => row.value()).filter(Boolean)
  const physicalAccess = ecopy.value === "unavailable"
    ? [...physicalRows.children].map(readFields).filter(({ type, name }) => type && name)
    : []
  const data = {
    ...fields, links, ecopy: ecopy.value, physicalAccess,
    relatedBooks: relatedBooks.values().filter(({ relation }) => relation)
  }
  if (!data.title || !data.type) return { issue: "請填寫書名及類型。" }
  if (!links.some(({ kind }) => kind !== "plain-person")) {
    return { issue: "請完成至少一項 Meme 或正式人物連結。" }
  }
  if (data.ecopy === "unavailable" && !physicalAccess.length) {
    return { issue: "請填寫至少一個實體書取得途徑的類型及名稱。" }
  }
  return { data, hint: rows.length > links.length ? "提示只會收錄已填妥的連結。" : "" }
}

function getDraft() {
  const panel = panels[activeType]
  const invalid = [...panel.querySelectorAll('input[type="number"], input[type="url"]')]
    .some((input) => !input.closest("[hidden]") && !input.validity.valid)
  if (invalid) return { issue: "請檢查年份或網址格式。" }
  if (activeType === "book") return bookDraft()

  const fields = readFields(panel)
  switch (activeType) {
    case "person": {
      const books = personBooks.values().map(({ entity }) => entity)
      if (books.length < 2) return { issue: "請選至少兩本不同的現有書籍。" }
      if (!fields.name) return { issue: "請填寫人物姓名。" }
      return { data: { ...fields, books } }
    }
    case "meme": {
      const books = memeBooks.values()
      if (!fields.classification) return { issue: "請選擇概念分類。" }
      if (!fields.title) return { issue: "請填寫概念標題。" }
      if (!books.length) return { issue: "請選至少一本現有書籍。" }
      return { data: { ...fields, books } }
    }
    case "resource": {
      const books = resourceBooks.values().map(({ entity }) => entity)
      if (books.length < 2) return { issue: "請選至少兩本不同的現有書籍。" }
      if (!fields.name || !fields.type) return { issue: "請填寫資源名稱及類型。" }
      return { data: { ...fields, books } }
    }
    case "context": {
      const books = contextBooks.values().map(({ entity }) => entity)
      if (!fields.title || !fields.type) return { issue: "請填寫文章標題及類型。" }
      return { data: { ...fields, books, contested: fields.contested === "yes" } }
    }
  }
}

function refresh() {
  physical.hidden = ecopy.value !== "unavailable"
  byId("context-review").hidden = !panels.context.querySelector('[value="yes"]').checked
  const { issue, hint } = getDraft()
  generate.disabled = Boolean(issue)
  copy.disabled = true
  preview.value = ""
  feedback.textContent = issue || hint || ""
}

function setType(type, updateUrl = false) {
  activeType = type
  for (const tab of tabs) {
    const selected = tab.dataset.flow === type
    tab.setAttribute("aria-selected", String(selected))
    tab.tabIndex = selected ? 0 : -1
    panels[tab.dataset.flow].hidden = !selected
  }
  if (updateUrl) {
    const url = new URL(window.location.href)
    url.searchParams.set("type", type)
    history.replaceState(null, "", url)
  }
  refresh()
  return tabs.find((tab) => tab.dataset.flow === type)
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener("click", () => setType(tab.dataset.flow, true))
  tab.addEventListener("keydown", (event) => {
    const targets = {
      Home: 0,
      End: tabs.length - 1,
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length
    }
    const target = tabs[targets[event.key]]
    if (!target) return
    event.preventDefault()
    setType(target.dataset.flow, true).focus()
  })
}

addConnection()
addPhysical()
byId("add-connection").addEventListener("click", () => addConnection().focus())
byId("add-physical").addEventListener("click", () => addPhysical().focus())
form.addEventListener("input", refresh)
form.addEventListener("submit", (event) => {
  event.preventDefault()
  const { data, issue, hint } = getDraft()
  if (issue) return
  preview.value = buildPrompt[activeType](data)
  copy.disabled = false
  feedback.textContent = hint ? "提示已產生。" + hint : "提示已產生，可以複製。"
  preview.focus()
})

copy.addEventListener("click", async () => {
  if (!preview.value) return
  const prompt = preview.value
  try {
    await navigator.clipboard.writeText(prompt)
    if (preview.value === prompt) feedback.textContent = "已複製提示。"
  } catch {
    if (preview.value !== prompt) return
    preview.focus()
    preview.select()
    const copied = document.execCommand?.("copy")
    feedback.textContent = copied ? "已複製提示。" : "已選取提示，可使用瀏覽器的複製指令。"
  }
})

const initialType = new URLSearchParams(window.location.search).get("type")
setType(Object.hasOwn(panels, initialType) ? initialType : "book")
