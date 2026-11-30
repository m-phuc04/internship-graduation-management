import React from 'react';
import HomePage from './HomePage';

/**
 * Trang Đăng nhập & Đăng ký sinh viên chính thức của hệ thống
 * Tái sử dụng toàn bộ giao diện Cổng thông tin TTDN & KLTN từ HomePage
 * Không duy trì hai bản giao diện đăng nhập riêng biệt.
 */
const LoginPage = ({ initialMode = 'LOGIN' }) => {
  return <HomePage initialMode={initialMode} />;
};

export default LoginPage;
