import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import UserProfileModal from '../components/common/UserProfileModal';

const UserProfileContext = createContext(null);

export const UserProfileProvider = ({ children }) => {
  const { user: currentUser } = useAuth();
  const navigate = useNavigate();

  const [modalState, setModalState] = useState({
    isOpen: false,
    userId: null,
    initialData: null,
  });

  const getMyProfilePath = (role) => {
    switch (role) {
      case 'ADMIN':
        return '/admin/profile';
      case 'TBM':
        return '/tbm/profile';
      case 'LECTURER':
        return '/lecturer/profile';
      case 'STUDENT':
        return '/student/profile';
      default:
        return '/profile';
    }
  };

  const openUserProfile = useCallback((userIdOrObject, initialData = null) => {
    if (!userIdOrObject) return;

    let targetId = null;
    let targetEmail = null;

    if (typeof userIdOrObject === 'string') {
      targetId = userIdOrObject;
    } else if (typeof userIdOrObject === 'object') {
      targetId =
        userIdOrObject.userId?._id ||
        userIdOrObject.userId ||
        userIdOrObject._id ||
        userIdOrObject.id;
      targetEmail =
        userIdOrObject.userId?.email ||
        userIdOrObject.email;
    }

    // Kiểm tra người dùng được chọn có phải là người đang đăng nhập không
    const isSelf =
      Boolean(targetId && currentUser?._id && String(targetId) === String(currentUser._id)) ||
      Boolean(targetEmail && currentUser?.email && String(targetEmail).toLowerCase() === String(currentUser.email).toLowerCase());

    if (isSelf) {
      // Người dùng bấm vào chính mình -> chuyển hướng đến trang hồ sơ cá nhân
      navigate(getMyProfilePath(currentUser?.role));
      return;
    }

    // Ngược lại, mở modal xem hồ sơ công khai của người dùng khác
    if (typeof userIdOrObject === 'string') {
      setModalState({
        isOpen: true,
        userId: userIdOrObject,
        initialData: initialData,
      });
    } else if (typeof userIdOrObject === 'object') {
      const id = userIdOrObject.userId?._id || userIdOrObject.userId || userIdOrObject._id || userIdOrObject.id;
      setModalState({
        isOpen: true,
        userId: id ? String(id) : null,
        initialData: {
          user: userIdOrObject.userId || (userIdOrObject.fullName ? userIdOrObject : null),
          student: userIdOrObject.student || (userIdOrObject.studentCode ? userIdOrObject : null),
          lecturer: userIdOrObject.lecturer || (userIdOrObject.lecturerCode ? userIdOrObject : null),
          company: userIdOrObject.company || (userIdOrObject.companyName ? userIdOrObject : null),
        },
      });
    }
  }, [currentUser, navigate]);

  const closeUserProfile = useCallback(() => {
    setModalState((prev) => ({
      ...prev,
      isOpen: false,
    }));
  }, []);

  useEffect(() => {
    if (!currentUser) {
      setModalState({ isOpen: false, userId: null, initialData: null });
    }
  }, [currentUser]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleAuthLogout = () => {
      setModalState({ isOpen: false, userId: null, initialData: null });
    };
    window.addEventListener('auth:logout', handleAuthLogout);
    return () => {
      window.removeEventListener('auth:logout', handleAuthLogout);
    };
  }, []);

  return (
    <UserProfileContext.Provider value={{ openUserProfile, closeUserProfile }}>
      {children}
      <UserProfileModal
        isOpen={modalState.isOpen}
        onClose={closeUserProfile}
        userId={modalState.userId}
        initialData={modalState.initialData}
      />
    </UserProfileContext.Provider>
  );
};

export const useUserProfile = () => {
  const context = useContext(UserProfileContext);
  if (!context) {
    return {
      openUserProfile: () => {},
      closeUserProfile: () => {},
    };
  }
  return context;
};

export default UserProfileContext;

