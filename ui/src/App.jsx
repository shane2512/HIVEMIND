import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import LandingPage from './landing/LandingPage';
import ObserverPage from './observer/ObserverPage';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/observer" element={<ObserverPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
