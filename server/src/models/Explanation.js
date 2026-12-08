import mongoose from 'mongoose'

const explanationSchema = new mongoose.Schema(
  {
    patch: { type: mongoose.Schema.Types.ObjectId, ref: 'Patch', required: true, unique: true },
    cwe: String,
    title: String,
    summary: String,
    exploitScenario: String,
    whyItWorks: String,
    riskReduced: String,
    source: { type: String, enum: ['llm', 'template'], default: 'template' },
  },
  { timestamps: true },
)

export const Explanation = mongoose.model('Explanation', explanationSchema)
