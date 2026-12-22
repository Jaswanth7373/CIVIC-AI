/**
 * Vision Intelligence V2 endpoints (backend apps/vision, docs/VISION_V2.md). Analyses run in the background:
 * `create` answers 202 with a queued analysis; poll `get` until `status` is `done` or `failed`.
 */
import api, { buildFormData } from './api'
import { filenameFromContentDisposition, saveBlob } from '@/utils/download'

export const visionService = {
  async list(params = {}) {
    const { data } = await api.get('/vision/analyses/', { params })
    return data
  },

  async get(id, config = {}) {
    const { data } = await api.get(`/vision/analyses/${id}/`, config)
    return data
  },

  /** `{image?: File, complaint?: number, domains?: string[], groundTruth?: object[]}` */
  async create({ image, complaint, domains = [], groundTruth } = {}) {
    const body = buildFormData({
      image,
      complaint,
      domains: domains.length ? domains.join(',') : undefined,
      ground_truth: groundTruth ? JSON.stringify(groundTruth) : undefined,
    })
    const { data } = await api.post('/vision/analyses/', body)
    return data
  },

  async review(id, payload) {
    const { data } = await api.post(`/vision/analyses/${id}/review/`, payload)
    return data
  },

  async retry(id) {
    const { data } = await api.post(`/vision/analyses/${id}/retry/`)
    return data
  },

  async remove(id) {
    await api.delete(`/vision/analyses/${id}/`)
  },

  /** An annotated panel as an object URL (the caller revokes it). */
  async panelUrl(id, name, config = {}) {
    const { data } = await api.get(`/vision/analyses/${id}/panels/${name}/`, { responseType: 'blob', ...config })
    return URL.createObjectURL(data)
  },

  async downloadPanel(id, name) {
    const response = await api.get(`/vision/analyses/${id}/panels/${name}/`, { responseType: 'blob' })
    const extension = name === 'original' ? 'jpg' : 'png'
    saveBlob(response.data, filenameFromContentDisposition(response.headers?.['content-disposition']) || `vision-${id}-${name}.${extension}`)
  },

  /** `file`: 'json' (full report + review) or 'csv' (object table). */
  async downloadReport(id, file = 'json') {
    const response = await api.get(`/vision/analyses/${id}/export/`, { params: { file }, responseType: 'blob' })
    saveBlob(response.data, filenameFromContentDisposition(response.headers?.['content-disposition']) || `vision-${id}-report.${file}`)
  },

  async models() {
    const { data } = await api.get('/vision/models/')
    return data
  },

  async stats() {
    const { data } = await api.get('/vision/stats/')
    return data
  },
}

export default visionService
