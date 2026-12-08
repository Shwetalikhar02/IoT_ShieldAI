/** Project ingestion: multipart files, zip archives, pasted code, GitHub repos, bundled samples. */
import fs from 'node:fs/promises'
import path from 'node:path'
import { Project } from '../models/index.js'
import { HttpError } from '../utils/http.js'
import { config } from '../config.js'
import { projectDir, writeFiles, zipEntries, describeFiles, sourceFiles, walk } from './storage.js'
import { commitDir } from './store/trees.js'

// uploads are unpacked into a node-local staging dir, then committed to the shared object store
const stagingDir = (id) => path.join(projectDir(id), 'staging')

export async function finalizeProject(project) {
  const files = await describeFiles(stagingDir(project._id))
  const src = sourceFiles(files)
  if (!src.length) {
    await fs.rm(projectDir(project._id), { recursive: true, force: true })
    await Project.deleteOne({ _id: project._id })
    throw new HttpError(400, 'No C/C++ source files (.c, .h, .cpp, .hpp, .cc, .ino) were found in the upload')
  }
  const tree = await commitDir(stagingDir(project._id))
  await fs.rm(stagingDir(project._id), { recursive: true, force: true })
  project.originalTree = tree
  project.patchedTree = tree
  project.files = files
  project.loc = src.reduce((s, f) => s + f.loc, 0)
  project.language = src.some((f) => f.language === 'cpp') ? (src.some((f) => f.language === 'c') ? 'c/c++' : 'cpp') : 'c'
  await project.save()
  return project
}

async function ingest(project, entries) {
  const n = await writeFiles(stagingDir(project._id), entries)
  if (!n) {
    await Project.deleteOne({ _id: project._id })
    throw new HttpError(400, 'Upload contained no supported files')
  }
  return finalizeProject(project)
}

export async function createProject({ owner, name, description, uploadedFiles = [], githubUrl, pasted, pastedName, sample }) {
  const source = sample ? 'sample' : githubUrl ? 'github' : pasted ? 'paste' : uploadedFiles.some((f) => /\.zip$/i.test(f.originalname)) ? 'zip' : 'upload'
  const project = await Project.create({ owner, name: name || 'Untitled firmware', description: description || '', source, sourceUrl: githubUrl })
  try {
    if (sample) {
      const dir = path.join(config.samplesDir, sample)
      if (!path.resolve(dir).startsWith(config.samplesDir) || !(await fs.stat(dir).catch(() => null))) throw new HttpError(404, `Sample ${sample} not found`)
      const entries = []
      for (const rel of await walk(dir)) entries.push({ path: rel, content: await fs.readFile(path.join(dir, rel)) })
      return await ingest(project, entries)
    }
    if (githubUrl) return await ingest(project, await fetchGithub(githubUrl))
    if (pasted) {
      const fname = (pastedName || 'main.c').replace(/[^\w.-]/g, '_')
      return await ingest(project, [{ path: /\.(c|h|cpp|cc|hpp|ino)$/i.test(fname) ? fname : `${fname}.c`, content: Buffer.from(String(pasted).replace(/\r\n/g, '\n')) }])
    }
    const entries = []
    for (const f of uploadedFiles) {
      if (/\.zip$/i.test(f.originalname)) entries.push(...zipEntries(f.buffer))
      else entries.push({ path: f.originalname, content: f.buffer })
    }
    if (!entries.length) throw new HttpError(400, 'Provide files, a .zip, pasted code or a GitHub URL')
    return await ingest(project, entries)
  } catch (e) {
    await Project.deleteOne({ _id: project._id }).catch(() => {})
    await fs.rm(projectDir(project._id), { recursive: true, force: true }).catch(() => {})
    throw e
  }
}

/** Download a public GitHub repository as a zip (default branch or /tree/<ref>). */
export async function fetchGithub(url) {
  const m = String(url).trim().match(/^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^?#]+))?\/?(?:[?#].*)?$/)
  if (!m) throw new HttpError(400, 'Expected a URL like https://github.com/owner/repo or https://github.com/owner/repo/tree/branch')
  const [, owner, repo, ref] = m
  const api = `https://api.github.com/repos/${owner}/${repo}/zipball${ref ? `/${encodeURIComponent(ref)}` : ''}`
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 60000)
  try {
    const res = await fetch(api, { headers: { 'User-Agent': 'iot-shieldai', Accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) }, signal: ctrl.signal, redirect: 'follow' })
    if (!res.ok) throw new HttpError(400, `GitHub download failed (${res.status}). Is the repository public?`)
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > config.uploadMaxMb * 1024 * 1024) throw new HttpError(413, 'Repository archive is too large')
    return zipEntries(buf)
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(502, `Could not fetch ${url}: ${e.name === 'AbortError' ? 'timeout' : e.message}`)
  } finally {
    clearTimeout(t)
  }
}
