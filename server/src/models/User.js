import mongoose from 'mongoose'

export const ROLES = ['admin', 'developer', 'viewer']

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ROLES, default: 'developer' },
  },
  { timestamps: true },
)

userSchema.methods.toSafeJSON = function () {
  return { id: this._id, name: this.name, email: this.email, role: this.role, createdAt: this.createdAt }
}

export const User = mongoose.model('User', userSchema)
