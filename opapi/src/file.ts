import chalk from 'chalk'
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import log from './log'

export function initDirectory(dir: string) {
  mkdirSync(dir, { recursive: true })
}

export function appendHeaders(dir: string, header: string) {
  const files = getFiles(dir)

  files.map((file) => {
    if (file.endsWith('.ts')) {
      log.info(`Appending header to file ${chalk.blue(file)}`)
      appendToFile(file, header)
    }
  })
}

export function appendToFile(filepath: string, text: string) {
  const content = readFileSync(filepath)
  writeFileSync(filepath, `${text}\n${content}`)
}

export function saveFile(dir: string, path: string, content: string) {
  log.info(`Saving ${chalk.blue(path)} file`)
  writeFileSync(join(dir, path), content)
}

export function getFiles(dir: string, files: string[] = []) {
  const dirFiles = readdirSync(dir)

  dirFiles.forEach((file) => {
    const filePath = join(dir, file)

    if (statSync(filePath).isDirectory()) {
      getFiles(filePath, files)
    } else {
      files.push(filePath)
    }
  })

  return files
}
