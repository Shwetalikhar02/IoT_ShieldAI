/**
 * Demo seed: users for each role, the virtual device fleet and the sample
 * vulnerable MQTT gateway project. Idempotent. Run standalone with `npm run seed`.
 */
import bcrypt from 'bcryptjs'
import { pathToFileURL } from 'node:url'
import { User, Project } from './models/index.js'
import { seedDevices } from './services/fleet/index.js'
import { createProject } from './services/projects.js'
import { logger } from './utils/logger.js'

export const DEMO_USERS = [
  { name: 'Admin', email: 'admin@shieldai.dev', password: 'Admin@12345', role: 'admin' },
  { name: 'Dev Demo', email: 'dev@shieldai.dev', password: 'Dev@12345', role: 'developer' },
  { name: 'Judge Viewer', email: 'viewer@shieldai.dev', password: 'Viewer@12345', role: 'viewer' },
]

export async function seed() {
  for (const u of DEMO_USERS) {
    if (!(await User.exists({ email: u.email }))) {
      await User.create({ name: u.name, email: u.email, role: u.role, passwordHash: await bcrypt.hash(u.password, 10) })
      logger.info(`Seeded user ${u.email} (${u.role})`)
    }
  }
  await seedDevices()
  const dev = await User.findOne({ email: 'dev@shieldai.dev' })
  if (!(await Project.exists({ owner: dev._id, source: 'sample' }))) {
    const p = await createProject({ owner: dev._id, name: 'MQTT Edge Gateway (demo)', description: 'Sample vulnerable IoT gateway firmware: MQTT handler, config store, telemetry.', sample: 'mqtt-gateway' })
    logger.info(`Seeded demo project ${p.name} (${p.files.length} files, ${p.loc} LOC)`)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { connectDb } = await import('./db.js')
  const mongoose = (await import('mongoose')).default
  await connectDb()
  await seed()
  await mongoose.disconnect()
}
