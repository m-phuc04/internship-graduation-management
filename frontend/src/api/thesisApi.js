import axiosClient from './axiosClient';

export const thesisApi = {
  // Student registers a new thesis (1 or 2 students)
  register: (data) => axiosClient.post('/theses', data),

  // Student gets own thesis profile
  getMyThesis: (params) => axiosClient.get('/theses/my', { params }),

  // Student 2 responds to invitation (ACCEPT / REJECT)
  respondStudent2Invitation: (id, data) =>
    axiosClient.patch(`/theses/${id}/respond-invitation`, data),

  // Student 1 sends request to supervisor (GVHD)
  sendSupervisorRequest: (id) =>
    axiosClient.patch(`/theses/${id}/send-supervisor-request`),

  // Student 1 invites student 2
  inviteStudent2: (id, data) =>
    axiosClient.patch(`/theses/${id}/invite-student2`, data),

  // Student 1 cancels student 2 invitation
  cancelStudent2Invite: (id) =>
    axiosClient.patch(`/theses/${id}/cancel-student2-invite`),

  // Student 2 cancels group participation (before supervisor approval)
  cancelParticipation: (id) =>
    axiosClient.patch(`/theses/${id}/cancel-participation`),

  // Student 1 cancels group registration / whole thesis (before supervisor approval)
  cancelGroupRegistration: (id) =>
    axiosClient.patch(`/theses/${id}/cancel-group`),

  // Cancel expired group thesis
  cancelExpiredThesis: (id) =>
    axiosClient.post(`/theses/${id}/cancel-expired`),

  // Student 1 removes student 2 from group (before supervisor approval)
  removeStudent2: (id) =>
    axiosClient.patch(`/theses/${id}/remove-student2`),

  // Get available supervisor lecturers with capacity stats (scoped by academicTermId)
  getAvailableSupervisors: (params = {}) => axiosClient.get('/theses/available-supervisors', { params }),

  // Lookup student by MSSV for group partner (scoped by academicTermId)
  lookupStudent: (studentCode, params = {}) =>
    axiosClient.get(`/theses/lookup-student/${studentCode}`, { params }),

  // Search students for group partner from database
  searchStudents: (params) =>
    axiosClient.get('/theses/search-students', { params }),

  // Get thesis by student ID
  getByStudentId: (studentId) =>
    axiosClient.get(`/theses/student/${studentId}`),

  // Get single thesis by thesis ID
  getById: (id) => axiosClient.get(`/theses/${id}`),

  // ==========================================
  // Phase 12: Thesis Evaluation Endpoints
  // ==========================================

  // Get all theses for evaluation (Only reviewer1Id != null AND reviewer2Id != null)
  getEvaluations: (params) =>
    axiosClient.get('/theses/evaluations', { params }),

  // TBM marks thesis evaluation as COMPLETED
  completeEvaluation: (id) =>
    axiosClient.patch(`/theses/${id}/complete`),

  // TBM publishes score components for all theses
  publishScores: (data) =>
    axiosClient.post('/theses/publish-scores', data),

  // TBM: Nhập và lưu điểm nháp KLTN độc lập SV1/SV2 (hỗ trợ kỳ cũ)
  tbmSaveDraftScore: (id, data) =>
    axiosClient.post(`/theses/${id}/tbm-grade-draft`, data),

  // TBM: Xác nhận và công bố điểm KLTN độc lập SV1/SV2 (hỗ trợ kỳ cũ)
  tbmPublishScore: (id, data = {}) =>
    axiosClient.post(`/theses/${id}/tbm-publish`, data),

  // TBM: Điều chỉnh điểm KLTN đã công bố (bắt buộc lý do)
  tbmAdjustScore: (id, data) =>
    axiosClient.post(`/theses/${id}/tbm-adjust`, data),

  // TBM / ADMIN: Xem lịch sử điểm KLTN
  getScoreHistory: (id) =>
    axiosClient.get(`/theses/${id}/score-history`),

  // ==========================================
  // Thesis Evaluation Criteria & Grading Periods
  // ==========================================

  // Criteria
  getCriteria: (params) => axiosClient.get('/theses/criteria', { params }),
  createCriteria: (data) => axiosClient.post('/theses/criteria', data),
  updateCriteria: (id, data) => axiosClient.patch(`/theses/criteria/${id}`, data),
  deleteCriteria: (id) => axiosClient.delete(`/theses/criteria/${id}`),

  // Grading Periods
  getGradingPeriods: (params) => axiosClient.get('/theses/grading-periods', { params }),
  createGradingPeriod: (data) => axiosClient.post('/theses/grading-periods', data),
  updateGradingPeriod: (id, data) => axiosClient.patch(`/theses/grading-periods/${id}`, data),
  deleteGradingPeriod: (id) => axiosClient.delete(`/theses/grading-periods/${id}`),
  processExpiredGradingPeriods: (data) => axiosClient.post('/theses/grading-periods/process-expired', data),

  // ==========================================
  // Lecturer / Reviewer Endpoints
  // ==========================================

  // Lecturer gets all assigned theses (Supervisor / Reviewer 1 / Reviewer 2)
  getAssignedThesesForLecturer: (params) =>
    axiosClient.get('/theses/lecturer/assigned', { params }),

  // Lecturer grades thesis based on role (Supervisor / Reviewer 1 / Reviewer 2)
  gradeThesis: (id, data) => axiosClient.patch(`/theses/${id}/grade`, data),

  // Mark student fail independently (KLTN)
  markStudentFail: (id, data) => axiosClient.patch(`/theses/${id}/fail-student`, data),

  // Unmark student fail (Bỏ đánh rớt)
  unmarkStudentFail: (id, data) => axiosClient.patch(`/theses/${id}/unfail-student`, data),

  // Lecturer (GVHD) evaluates criteria condition
  evaluateCriteria: (id, data) => axiosClient.patch(`/theses/${id}/evaluate-criteria`, data),

  // Lecturer toggles lock for single thesis score
  toggleScoreLock: (id, data) => axiosClient.patch(`/theses/${id}/score-lock`, data),

  // Lecturer toggles lock for all assigned theses scores
  toggleAllScoresLock: (data) => axiosClient.patch('/theses/lecturer/score-lock-all', data),

  // Lecturer accepts / approves supervision of thesis
  supervisorAccept: (id) => axiosClient.patch(`/theses/${id}/supervisor-accept`),
  supervisorApprove: (id) => axiosClient.patch(`/theses/${id}/supervisor-approve`),

  // Lecturer rejects supervision of thesis
  supervisorReject: (id, data) =>
    axiosClient.patch(`/theses/${id}/supervisor-reject`, data),

  // Lecturer / Supervisor cancels thesis
  supervisorCancel: (id, data = {}) =>
    axiosClient.patch(`/theses/${id}/supervisor-cancel`, data),

  // ==========================================
  // TBM Management Endpoints
  // ==========================================

  // TBM gets all theses with search & filter
  getAll: (params) => axiosClient.get('/theses', { params }),
  getAllForTbm: (params) => axiosClient.get('/theses', { params }),

  // TBM approves a thesis
  approve: (id, data = {}) => axiosClient.patch(`/theses/${id}/approve`, data),

  // TBM rejects / cancels a thesis
  reject: (id, data = {}) => axiosClient.patch(`/theses/${id}/reject`, data),
  cancel: (id, data = {}) => axiosClient.patch(`/theses/${id}/cancel`, data),

  // TBM assigns / changes supervisor
  assignSupervisor: (id, data) =>
    axiosClient.patch(`/theses/${id}/assign-supervisor`, data),

  // TBM assigns Reviewer 1 & Reviewer 2
  assignReviewers: (id, data) =>
    axiosClient.patch(`/theses/${id}/assign-reviewers`, data),

  // TBM auto-assigns Reviewers by field
  autoAssignReviewers: (data) =>
    axiosClient.post('/theses/auto-assign-reviewers', data),

  // TBM unassigns all Reviewers in term (except theses with recorded reviewer scores)
  unassignAllReviewers: (data) =>
    axiosClient.post('/theses/unassign-all-reviewers', data),

  // ==========================================
  // KLTN Topic Management Endpoints (GV -> TBM -> SV FIFO)
  // ==========================================

  // GV: Batch create KLTN topics
  batchCreateTopics: (data) => axiosClient.post('/theses/topics/batch', data),

  // GV: Get own created KLTN topics
  getMyCreatedTopics: (params) => axiosClient.get('/theses/topics/my-created', { params }),

  // TBM: Get all KLTN topics for review
  getTopicsForTbm: (params) => axiosClient.get('/theses/topics/tbm', { params }),

  // TBM: Approve a topic
  approveTopic: (id) => axiosClient.patch(`/theses/topics/${id}/approve`),

  // TBM: Reject a topic
  rejectTopic: (id, data) => axiosClient.patch(`/theses/topics/${id}/reject`, data),

  // TBM / GV: Update a topic
  updateTopic: (id, data) => axiosClient.put(`/theses/topics/${id}`, data),

  // TBM / GV: Delete a topic
  deleteTopic: (id) => axiosClient.delete(`/theses/topics/${id}`),

  // GV: Request Edit Topic
  requestEditTopic: (id, data) => axiosClient.post(`/theses/topics/${id}/request-edit`, data),

  // GV: Request Delete Topic
  requestDeleteTopic: (id, data) => axiosClient.post(`/theses/topics/${id}/request-delete`, data),

  // TBM: Approve Edit Topic
  approveEditTopic: (id) => axiosClient.patch(`/theses/topics/${id}/approve-edit`),

  // TBM: Reject Edit Topic
  rejectEditTopic: (id, data) => axiosClient.patch(`/theses/topics/${id}/reject-edit`, data),

  // TBM: Approve Delete Topic
  approveDeleteTopic: (id) => axiosClient.patch(`/theses/topics/${id}/approve-delete`),

  // TBM: Reject Delete Topic
  rejectDeleteTopic: (id, data) => axiosClient.patch(`/theses/topics/${id}/reject-delete`, data),

  // SV: Get approved KLTN topics
  getApprovedTopics: (params) => axiosClient.get('/theses/topics/approved', { params }),

  // SV: Register for a topic (FIFO)
  registerTopic: (id, data) => axiosClient.post(`/theses/topics/${id}/register`, data),

  // TBM & ADMIN: Export theses to Excel
  exportExcel: (params) =>
    axiosClient.get('/theses/export', { params, responseType: 'blob' }),
};

export default thesisApi;
