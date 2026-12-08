import crypto from 'node:crypto'

/** Identity of a file tree: hash of its sorted (path, content-hash) pairs, like a git tree object. */
export function treeHash(tree) {
  const h = crypto.createHash('sha256')
  for (const e of [...(tree || [])].sort((a, b) => (a.path < b.path ? -1 : 1))) h.update(`${e.path}\0${e.sha256}\n`)
  return h.digest('hex')
}
