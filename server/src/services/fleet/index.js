/**
 * Module 4c - IoT fleet simulation. A "deployment" pushes the patched firmware
 * bundle to virtual devices over Socket.io: queued -> downloading -> verifying -> updated.
 */
import crypto from 'node:crypto'
import { Device, Deployment, Project } from '../../models/index.js'
import { emitFleet } from '../../socket.js'
import { patchedDir, zipDir } from '../storage.js'
import { logger } from '../../utils/logger.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export const DEMO_DEVICES = [
  { name: 'Gateway-Alpha', type: 'mqtt-gateway', location: 'Plant 1 / Line A', firmwareVersion: '1.4.2' },
  { name: 'Thermo-Node-07', type: 'temperature-sensor', location: 'Cold storage', firmwareVersion: '1.4.2' },
  { name: 'SmartMeter-12', type: 'energy-meter', location: 'Substation 3', firmwareVersion: '1.4.1' },
  { name: 'Valve-Ctrl-03', type: 'actuator', location: 'Pump house', firmwareVersion: '1.4.2' },
  { name: 'Cam-Edge-21', type: 'camera-edge', location: 'Gate 2', firmwareVersion: '1.3.9' },
]

export async function seedDevices() {
  if ((await Device.countDocuments()) > 0) return
  await Device.insertMany(DEMO_DEVICES.map((d) => ({ ...d, status: 'online' })))
  logger.info(`Seeded ${DEMO_DEVICES.length} virtual devices`)
}

export function bumpVersion(v = '1.0.0') {
  const [maj, min, pat] = v.split('-')[0].split('.').map((n) => Number(n) || 0)
  return `${maj}.${min}.${pat + 1}-shield`
}

function emit(dep, device) {
  emitFleet('deploy:status', {
    deploymentId: String(dep._id),
    deviceId: String(device._id),
    deviceName: device.name,
    status: dep.status,
    progress: dep.progress,
    firmwareVersion: device.firmwareVersion,
    toVersion: dep.toVersion,
    checksum: dep.checksum,
    error: dep.error,
  })
}

async function stage(dep, device, status, progress) {
  dep.status = status
  dep.progress = progress
  dep.stageTimestamps = { ...(dep.stageTimestamps?.toObject?.() || dep.stageTimestamps || {}), [status]: new Date() }
  await dep.save()
  emit(dep, device)
}

/** Simulated OTA for one device (runs in background). */
async function runOta(dep, device, bundle) {
  try {
    await sleep(400 + Math.random() * 600)
    device.status = 'updating'
    await device.save()
    for (let pct = 0; pct <= 100; pct += 20) {
      await stage(dep, device, 'downloading', pct)
      await sleep(250 + Math.random() * 350)
    }
    await stage(dep, device, 'verifying', 100)
    await sleep(500 + Math.random() * 500)
    const digest = crypto.createHash('sha256').update(bundle).digest('hex')
    if (digest !== dep.checksum) throw new Error('signature/checksum mismatch')
    device.firmwareVersion = dep.toVersion
    device.status = 'online'
    device.lastSeen = new Date()
    device.lastProject = dep.project
    await device.save()
    await stage(dep, device, 'updated', 100)
  } catch (e) {
    dep.error = e.message
    device.status = 'error'
    await device.save().catch(() => {})
    await stage(dep, device, 'failed', dep.progress)
  }
}

export async function startDeployment({ project, patch, deviceIds, user }) {
  const devices = await Device.find(deviceIds?.length ? { _id: { $in: deviceIds } } : {})
  if (!devices.length) throw new Error('No devices selected')
  const bundle = await zipDir(patchedDir(project._id))
  const checksum = crypto.createHash('sha256').update(bundle).digest('hex')
  const deps = []
  let toVersion = project.firmwareVersion
  for (const device of devices) {
    toVersion = bumpVersion(device.firmwareVersion)
    const dep = await Deployment.create({
      patch: patch?._id, project: project._id, device: device._id, requestedBy: user?._id,
      status: 'queued', progress: 0, fromVersion: device.firmwareVersion, toVersion, checksum,
      stageTimestamps: { queued: new Date() },
    })
    emit(dep, device)
    deps.push(dep)
    runOta(dep, device, bundle)
  }
  await Project.updateOne({ _id: project._id }, { firmwareVersion: toVersion })
  return deps
}
