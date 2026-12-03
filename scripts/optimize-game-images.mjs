import { readdir, mkdir, rm } from "node:fs/promises"

import { extname, join, parse, resolve } from "node:path"

import sharp from "sharp"

const sourceDirectory = resolve("public/juegos")

const outputDirectory = join(sourceDirectory, "optimized")

const sourceExtensions = new Set([".jpg", ".jpeg", ".png", ".webp"])

const widths = [160, 320, 480]

const sourceFiles = (await readdir(sourceDirectory, { withFileTypes: true }))

  .filter(
    (entry) =>
      entry.isFile() && sourceExtensions.has(extname(entry.name).toLowerCase()),
  )

  .map((entry) => entry.name)

if (sourceFiles.length === 0) {
  throw new Error(`No se encontraron imágenes de juegos en ${sourceDirectory}.`)
}

await rm(outputDirectory, { recursive: true, force: true })
await mkdir(outputDirectory, { recursive: true })

for (const fileName of sourceFiles) {
  const sourcePath = join(sourceDirectory, fileName)

  const { name } = parse(fileName)

  const image = sharp(sourcePath)

  const metadata = await image.metadata()

  if (!metadata.width) {
    throw new Error(`No se pudo leer el ancho de la imagen "${sourcePath}".`)
  }

  for (const width of widths) {
    await image

      .clone()

      .resize({ width, withoutEnlargement: true })

      .webp({ quality: 76, effort: 5 })

      .toFile(join(outputDirectory, `${name}-${width}.webp`))
  }
}

console.log(`Se optimizaron ${sourceFiles.length} imágenes de juegos.`)
