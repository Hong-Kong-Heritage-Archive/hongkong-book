import { copyFile, mkdir } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const sourceDir = path.dirname(fileURLToPath(import.meta.url))
const entityIndex = "knowledge/.generated/entity-index.json"

export default function ContributionPromptBuilder() {
  return {
    name: "ContributionPromptBuilder",
    async *emit({ argv }) {
      const assets = ["new.html", "builder.js", "builder.css", "prompts.js"]
        .map((file) => [path.join(sourceDir, file), path.join("contribute", file)])

      // Quartz's default asset emitter skips dot directories and strips .html extensions.
      assets.push([path.join(argv.directory, entityIndex), entityIndex])

      for (const [source, relativePath] of assets) {
        const destination = path.join(argv.output, relativePath)
        await mkdir(path.dirname(destination), { recursive: true })
        await copyFile(source, destination)
        yield destination
      }
    }
  }
}
