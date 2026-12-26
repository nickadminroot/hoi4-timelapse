import { constants } from 'node:fs'
import { copyFile, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { gallery } from './gallery.mjs'

function name(number, key, digits = 3) {
  if (!/^[a-z0-9-]+$/.test(key)) throw Error('Invalid sheet key ' + key)
  return `${String(number).padStart(digits, '0')}-${key}.png`
}

// Chapters identify what to rebuild. The ordinal in a filename identifies a
// sheet in the entire report, including any chapters we are keeping.
export async function imageFiles(out, metadata, chapters) {
  const manifest = resolve(out, 'images.json')
  const previous = await readFile(manifest, 'utf8').then(JSON.parse, (err) => {
    if (err.code !== 'ENOENT') throw err
  })
  const same = previous && Object.entries(metadata).every(([key, value]) => previous[key] === value)
  const old = same ? previous.files : []
  for (const { file, key } of old) {
    if (!/^\d+-[a-z0-9-]+\.png$/.test(file) || !file.endsWith(`-${key}.png`))
      throw Error('Invalid previous sheet ' + file)
  }
  const keep = chapters ? old.filter((f) => !chapters.includes(f.chapter)) : []
  const rendered = []
  return {
    // The renderer visits chapters in ascending order, then sheets in display order.
    add(chapter, chapterTitle, sheet) {
      const ordinal = 1 + rendered.length + keep.filter((f) => f.chapter < chapter).length
      const file = name(ordinal, sheet.key)
      rendered.push({ chapter, chapterTitle, ...sheet, file })
      return file
    },
    async publish(stage, title) {
      const ordered = [...keep, ...rendered].sort((a, b) => a.chapter - b.chapter)
      const digits = Math.max(3, String(ordered.length).length)
      const files = ordered.map((f, i) => ({ ...f, file: name(i + 1, f.key, digits) }))
      const index = { ...metadata, files }
      const changes = []
      // Stage every shift before replacing any file. Siblings may have the
      // same key, and a chapter can grow, shrink or disappear altogether.
      for (const [i, source] of ordered.entries()) {
        const file = files[i].file
        if (keep.includes(source)) {
          if (file === source.file) continue
          await copyFile(resolve(out, source.file), resolve(stage, file), constants.COPYFILE_FICLONE)
        } else if (file !== source.file) {
          await rename(resolve(stage, source.file), resolve(stage, file))
        }
        changes.push(file)
      }
      if (metadata.quick) {
        await writeFile(resolve(stage, 'index.html'), gallery(title, index))
        changes.push('index.html')
      }
      await writeFile(resolve(stage, 'images.json'), JSON.stringify(index, null, 2) + '\n')
      for (const file of changes) await rename(resolve(stage, file), resolve(out, file))
      await rename(resolve(stage, 'images.json'), manifest)
      const current = new Set(files.map((f) => f.file))
      for (const { file } of old) if (!current.has(file)) await rm(resolve(out, file), { force: true })
      return rendered.length
    },
  }
}
