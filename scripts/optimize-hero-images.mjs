import { readdir, mkdir, rm } from "node:fs/promises"
import { join, parse, resolve } from "node:path"
import sharp from "sharp"

const sourceDirectory = resolve("public/images")
const outputDirectory = join(sourceDirectory, "optimized")
const sourceFiles = (await readdir(sourceDirectory, { withFileTypes: true }))
  .filter(
    (entry) =>
      entry.isFile() &&
      /^fotos \(\d+\)\.(?:jpg|jpeg|png)$/i.test(entry.name),
  )
  .map((entry) => entry.name)

if (sourceFiles.length === 0) {
  throw new Error(`No se encontraron imágenes del hero en ${sourceDirectory}.`)
}

await rm(outputDirectory, { recursive: true, force: true })
await mkdir(outputDirectory, { recursive: true })

for (const fileName of sourceFiles) {
  const sourcePath = join(sourceDirectory, fileName)
  const { name } = parse(fileName)

  await sharp(sourcePath)
    .rotate()
    .resize({ width: 960, withoutEnlargement: true })
    .webp({ quality: 72, effort: 5 })
    .toFile(join(outputDirectory, `${name}.webp`))
}

console.log(`Se optimizaron ${sourceFiles.length} imágenes del hero.`)
