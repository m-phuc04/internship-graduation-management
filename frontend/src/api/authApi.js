import axiosClient from './axiosClient';

export const authApi = {
  getCaptcha: () => axiosClient.get('/auth/captcha'),
  register: (data) => axiosClient.post('/auth/register', data),
  resendRegistrationEmail: (data) => axiosClient.post('/auth/resend-registration-email', data),
  login: (credentials) => axiosClient.post('/auth/login', credentials),
  logout: (userId) => axiosClient.post('/auth/logout', { userId }),
  refresh: (refreshToken) => axiosClient.post('/auth/refresh', { refreshToken }),
  getMe: () => axiosClient.get('/auth/me'),
  dismissPasswordReminder: () => axiosClient.post('/auth/dismiss-password-reminder'),
};

export default authApi;
