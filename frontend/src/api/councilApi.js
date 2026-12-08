import axiosClient from './axiosClient';

export const councilApi = {
  // Get all councils (optionally filter by academicTermId, search)
  getAll: (params) => axiosClient.get('/councils', { params }),

  // Get council by ID
  getById: (id) => axiosClient.get(`/councils/${id}`),

  // Get full council detail with assigned theses, member scores, snapshot and status history
  getDetail: (id) => axiosClient.get(`/councils/${id}/detail`),

  // Create new council
  create: (data) => axiosClient.post('/councils', data),

  // Update council / assign lecturers
  update: (id, data) => axiosClient.put(`/councils/${id}`, data),

  // Complete council room (creates immutable snapshot)
  complete: (id, data = {}) => axiosClient.patch(`/councils/${id}/complete`, data),

  // Archive completed council room (preserves all evaluation data)
  archive: (id, data = {}) => axiosClient.patch(`/councils/${id}/archive`, data),

  // Restore archived council room
  restore: (id, data = {}) => axiosClient.patch(`/councils/${id}/restore`, data),

  // Delete council (only allowed for empty rooms without theses/scores/history)
  delete: (id) => axiosClient.delete(`/councils/${id}`),

  // Assign or unassign council to a thesis
  assignThesis: (data) => axiosClient.post('/councils/assign-thesis', data),

  // Bulk update report date for all councils in a term
  bulkUpdateDate: (data) => axiosClient.put('/councils/bulk/report-date', data),

  // Batch assign theses to a council room (max 5)
  batchAssignTheses: (data) => axiosClient.post('/councils/batch/assign-theses', data),

  // Clear all councils
  clearAll: (params) => axiosClient.delete('/councils/clear-all', { params }),
};

export default councilApi;
