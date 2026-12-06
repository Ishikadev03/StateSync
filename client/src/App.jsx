import React, { Component, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { clearStoredAuth, getStoredAuth } from './utils/api.js';
import { AuthPage } from './pages/AuthPage.jsx';
import { DashboardsPage } from './pages/DashboardsPage.jsx';
import { EditorPage } from './pages/EditorPage.jsx';

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'Unexpected UI error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-6 text-center text-slate-200">
          <h1 className="text-lg font-bold text-rose-400 mb-2">Something went wrong</h1>
          <p className="text-xs text-slate-400 mb-4 max-w-md">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Reload Application
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [user, setUser] = useState(() => getStoredAuth().user);

  function handleLogout() {
    clearStoredAuth();
    setUser(null);
  }

  return (
    <ErrorBoundary>
      <BrowserRouter>
        {!user ? (
          <AuthPage onAuthSuccess={(u) => setUser(u)} />
        ) : (
          <Routes>
            <Route
              path="/"
              element={<DashboardsPage user={user} onLogout={handleLogout} />}
            />
            <Route
              path="/editor/:docId"
              element={<EditorPage user={user} />}
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </BrowserRouter>
    </ErrorBoundary>
  );
}
