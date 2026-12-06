import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Layers,
  Plus,
  LogOut,
  FileBarChart2,
  Shield,
} from 'lucide-react';
import { apiRequest } from '../utils/api.js';
import { getDeviceId } from '../utils/device.js';
import {
  clearLastActiveSession,
  clearLocalSnapshot,
  loadLastActiveSession,
  loadLocalSnapshot,
  saveLocalSnapshot,
} from '../sync/persistence.js';
import {
  evaluateResumeCandidate,
  pickBestResumeOffer,
} from '../utils/resume.js';
import { ResumeBannerModal } from '../components/ResumeBannerModal.jsx';

export function DashboardsPage({ user, onLogout }) {
  const navigate = useNavigate();
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState('sales');
  const [creating, setCreating] = useState(false);
  const [resumeOffer, setResumeOffer] = useState(null);

  const isViewer = user?.role === 'viewer';

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const currentDeviceId = getDeviceId();
        const [docsRes, localLast] = await Promise.all([
          apiRequest('/api/docs'),
          loadLastActiveSession(user.userId),
        ]);
        if (!active) return;
        const fetchedDocs = docsRes.docs || [];
        setDocs(fetchedDocs);

        // Compare server latest vs local IndexedDB snapshot across docs to surface Resume banner
        const candidates = await Promise.all(
          fetchedDocs.slice(0, 8).map(async (doc) => {
            const [localSnap, latestRes] = await Promise.all([
              loadLocalSnapshot(user.userId, doc.docId),
              apiRequest(`/api/state/latest?docId=${encodeURIComponent(doc.docId)}`).catch(
                () => ({ snapshot: null })
              ),
            ]);
            return evaluateResumeCandidate({
              localSnapshot: localSnap,
              serverSnapshot: latestRes?.snapshot || null,
              currentDeviceId,
            });
          })
        );

        // Fallback if localLast points to a doc not in top 8
        if (localLast?.docId && !candidates.some((c) => c?.docId === localLast.docId)) {
          const localSnap = await loadLocalSnapshot(user.userId, localLast.docId);
          candidates.push(
            evaluateResumeCandidate({
              localSnapshot: localSnap,
              serverSnapshot: null,
              currentDeviceId,
            })
          );
        }

        const best = pickBestResumeOffer(candidates);
        if (active && best) {
          const skippedMarker = sessionStorage.getItem(`statesync_skip_resume_${best.docId}`);
          if (skippedMarker !== best.updatedAt) {
            setResumeOffer(best);
          }
        }
      } catch (err) {
        if (active) setError(err.message || 'Failed to load dashboards');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [user.userId]);

  async function handleCreate(e) {
    e.preventDefault();
    if (isViewer || !title.trim()) return;
    setCreating(true);
    setError('');
    try {
      const res = await apiRequest('/api/docs', {
        method: 'POST',
        body: JSON.stringify({ title: title.trim(), template }),
      });
      const newDoc = res.doc;
      navigate(`/editor/${newDoc.docId}`, { state: { docMeta: newDoc } });
    } catch (err) {
      setError(err.message || 'Could not create dashboard');
    } finally {
      setCreating(false);
    }
  }

  async function handleResumeOffer(offer) {
    await saveLocalSnapshot({
      ...offer.snapshot,
      userId: user.userId,
    });
    navigate(offer.route || `/editor/${offer.docId}`, {
      state: { resumedSnapshot: offer.snapshot },
    });
  }

  async function handleStartFresh(offer) {
    await clearLocalSnapshot(user.userId, offer.docId);
    await clearLastActiveSession(user.userId);
    if (offer.updatedAt) {
      sessionStorage.setItem(`statesync_skip_resume_${offer.docId}`, offer.updatedAt);
    }
    setResumeOffer(null);
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Layers className="h-4 w-4" />
            </div>
            <span className="font-bold text-white">StateSync</span>
            <span className="hidden sm:inline text-xs text-slate-400">
              / DashBuilder
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs">
              <Shield className="h-3.5 w-3.5 text-indigo-400" />
              <span className="text-slate-200">{user.email}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                  isViewer
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-indigo-500/20 text-indigo-300'
                }`}
              >
                {user.role}
              </span>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white transition"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
        {resumeOffer && (
          <ResumeBannerModal
            offer={resumeOffer}
            onResume={handleResumeOffer}
            onStartFresh={handleStartFresh}
          />
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {!isViewer && (
          <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <h2 className="mb-3 text-sm font-semibold text-white">
              Create a New Dashboard
            </h2>
            <form onSubmit={handleCreate} className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Q1 Marketing Funnel"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <select
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="sales">Sales Template</option>
                <option value="analytics">Analytics Template</option>
                <option value="blank">Blank Template</option>
              </select>
              <button
                type="submit"
                disabled={creating}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition"
              >
                <Plus className="h-4 w-4" />
                {creating ? 'Creating...' : 'Create'}
              </button>
            </form>
          </section>
        )}

        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-200">Your Dashboards</h2>
            <span className="text-xs text-slate-500">{docs.length} available</span>
          </div>

          {loading ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center text-sm text-slate-400">
              Loading dashboards...
            </div>
          ) : docs.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center text-sm text-slate-400">
              No dashboards yet. Create one above to get started.
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {docs.map((doc) => (
                <button
                  key={doc.docId}
                  type="button"
                  onClick={() =>
                    navigate(`/editor/${doc.docId}`, { state: { docMeta: doc } })
                  }
                  className="group flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-left hover:border-indigo-500/60 hover:bg-slate-900 transition"
                >
                  <div>
                    <div className="mb-3 flex items-center justify-between">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400 group-hover:bg-indigo-600 group-hover:text-white transition">
                        <FileBarChart2 className="h-4 w-4" />
                      </div>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium capitalize text-slate-300">
                        {doc.template}
                      </span>
                    </div>
                    <h3 className="font-semibold text-white group-hover:text-indigo-300 transition">
                      {doc.title}
                    </h3>
                  </div>
                  <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
                    <span>Updated {new Date(doc.updatedAt).toLocaleDateString()}</span>
                    <span className="text-indigo-400 group-hover:translate-x-0.5 transition">
                      Open →
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
