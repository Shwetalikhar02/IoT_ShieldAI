import mongoose from 'mongoose'
import { config } from './config.js'
import { logger } from './utils/logger.js'

export async function connectDb() {
  mongoose.set('strictQuery', true)
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 8000 })
  logger.info(`MongoDB connected: ${config.mongoUri.replace(/\/\/[^@]*@/, '//***@')}`)
}
