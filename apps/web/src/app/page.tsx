'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  FileClock,
  FolderPlus,
  Globe2,
  LogOut,
  RefreshCw,
  Shield,
  Users,
} from 'lucide-react';
import { AuditLogViewer } from '@/components/AuditLogViewer';
import { AuthGate } from '@/components/AuthGate';
import { GlossaryManager } from '@/components/GlossaryManager';
import { SecurityRetentionPanel } from '@/components/SecurityRetentionPanel';
import { TeamRbacPanel } from '@/components/TeamRbacPanel';
import { UsageDashboard } from '@/components/UsageDashboard';
import { VideoLibrary } from '@/components/VideoLibrary';
import { VideoUploader } from '@/components/VideoUploader';
import {
  ApiClientError,
  AuthResponse,
  AuthUser,
  MediaAssetItem,
  OrganizationMembershipSummary,
  ProjectItem,
  apiClient,
} from '@/lib/api-client';

const ACTIVE_STATUSES = new Set([
  'PENDING',
  'UPLOADED',
  'VALIDATING',
  'EXTRACTING_AUDIO',
  'RETRYING',
]);

type DashboardTab =
  | 'workspace'
  | 'glossary'
  | 'team'
  | 'usage'
  | 'audit'
  | 'security';

export default function DashboardPage() {
  const [token, setToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [memberships, setMemberships] = useState<OrganizationMembershipSummary[]>(
    [],
  );
  const [activeTab, setActiveTab] = useState<DashboardTab>('workspace');

  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null,
  );
  const [newProjectName, setNewProjectName] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);

  const [videos, setVideos] = useState<MediaAssetItem[]>([]);
  const [loadingVideos, setLoadingVideos] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [bannerError, setBannerError] = useState<string | null>(null);

  useEffect(() => {
    const savedToken = window.sessionStorage.getItem('loc_access_token');
    const savedRefresh = window.sessionStorage.getItem('loc_refresh_token');
    const savedUser = window.sessionStorage.getItem('loc_user');
    const savedMemberships = window.sessionStorage.getItem('loc_memberships');
    if (savedToken && savedUser) {
      setToken(savedToken);
      setRefreshToken(savedRefresh);
      try {
        setUser(JSON.parse(savedUser) as AuthUser);
        if (savedMemberships) {
          setMemberships(
            JSON.parse(savedMemberships) as OrganizationMembershipSummary[],
          );
        }
      } catch {
        window.sessionStorage.removeItem('loc_access_token');
        window.sessionStorage.removeItem('loc_refresh_token');
        window.sessionStorage.removeItem('loc_user');
      }
    }
  }, []);

  function handleAuthenticated(auth: AuthResponse) {
    window.sessionStorage.setItem('loc_access_token', auth.accessToken);
    if (auth.refreshToken) {
      window.sessionStorage.setItem('loc_refresh_token', auth.refreshToken);
      setRefreshToken(auth.refreshToken);
    }
    window.sessionStorage.setItem('loc_user', JSON.stringify(auth.user));
    if (auth.memberships) {
      window.sessionStorage.setItem(
        'loc_memberships',
        JSON.stringify(auth.memberships),
      );
      setMemberships(auth.memberships);
    }
    setToken(auth.accessToken);
    setUser(auth.user);
    setBannerError(null);
  }

  const handleSignOut = useCallback(
    async (allSessions = false) => {
      if (token) {
        await apiClient
          .logout(token, {
            refreshToken: refreshToken ?? undefined,
            allSessions,
          })
          .catch(() => undefined);
      }
      window.sessionStorage.removeItem('loc_access_token');
      window.sessionStorage.removeItem('loc_refresh_token');
      window.sessionStorage.removeItem('loc_user');
      window.sessionStorage.removeItem('loc_memberships');
      setToken(null);
      setRefreshToken(null);
      setUser(null);
      setMemberships([]);
      setProjects([]);
      setVideos([]);
      setSelectedProjectId(null);
    },
    [token, refreshToken],
  );

  const loadProfileAndProjects = useCallback(async () => {
    if (!token) return;
    try {
      const [meRes, res] = await Promise.all([
        apiClient.getMe(token).catch(() => null),
        apiClient.getProjects(token),
      ]);
      if (meRes) {
        setUser(meRes.user);
        setMemberships(meRes.memberships);
        window.sessionStorage.setItem('loc_user', JSON.stringify(meRes.user));
        window.sessionStorage.setItem(
          'loc_memberships',
          JSON.stringify(meRes.memberships),
        );
      }
      setProjects(res.data);
      setSelectedProjectId((prev) =>
        prev && res.data.some((p) => p.id === prev)
          ? prev
          : res.data[0]?.id ?? null,
      );
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 401) {
        if (refreshToken) {
          try {
            const refreshed = await apiClient.refreshToken(refreshToken);
            handleAuthenticated(refreshed);
            return;
          } catch {
            // Fall through to sign out
          }
        }
        await handleSignOut(false);
      } else {
        setBannerError(
          err instanceof Error ? err.message : 'Failed to load projects.',
        );
      }
    }
  }, [token, refreshToken, handleSignOut]);

  const loadVideos = useCallback(async () => {
    if (!token || !selectedProjectId) {
      setVideos([]);
      return;
    }
    setLoadingVideos(true);
    try {
      const res = await apiClient.listVideos(token, {
        projectId: selectedProjectId,
        search: search || undefined,
        status: statusFilter,
      });
      setVideos(res.data);
      setBannerError(null);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Failed to load project videos.',
      );
    } finally {
      setLoadingVideos(false);
    }
  }, [token, selectedProjectId, search, statusFilter]);

  useEffect(() => {
    void loadProfileAndProjects();
  }, [loadProfileAndProjects]);

  useEffect(() => {
    void loadVideos();
  }, [loadVideos]);

  useEffect(() => {
    const hasActive = videos.some((v) => ACTIVE_STATUSES.has(v.status));
    if (!hasActive || !token || !selectedProjectId) {
      return;
    }
    const interval = setInterval(() => {
      void loadVideos();
    }, 3000);
    return () => clearInterval(interval);
  }, [videos, token, selectedProjectId, loadVideos]);

  async function handleSwitchOrg(targetOrgId: string) {
    if (!token || !targetOrgId || targetOrgId === user?.organizationId) return;
    try {
      const switched = await apiClient.switchOrganization(token, targetOrgId);
      handleAuthenticated(switched);
      setActiveTab('workspace');
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Failed to switch organization.',
      );
    }
  }

  async function handleCreateProject(event: React.FormEvent) {
    event.preventDefault();
    if (!token || !newProjectName.trim()) return;
    setCreatingProject(true);
    setBannerError(null);
    try {
      const created = await apiClient.createProject(token, {
        name: newProjectName.trim(),
      });
      setNewProjectName('');
      setProjects((prev) => [created, ...prev]);
      setSelectedProjectId(created.id);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Failed to create project.',
      );
    } finally {
      setCreatingProject(false);
    }
  }

  async function handleDeleteVideo(videoId: string) {
    if (!token) return;
    try {
      await apiClient.deleteVideo(token, videoId);
      setVideos((prev) => prev.filter((v) => v.id !== videoId));
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Failed to delete video.',
      );
    }
  }

  if (!token || !user) {
    return <AuthGate onAuthenticated={handleAuthenticated} />;
  }

  const perms = new Set(user.permissions ?? []);
  const hasPerm = (code: string) => Boolean(user.isSuperAdmin) || perms.has(code);

  const visibleTabs: Array<{ id: DashboardTab; label: string; icon: React.ReactNode }> = [
    { id: 'workspace', label: 'Workspace', icon: <Globe2 className="h-3.5 w-3.5" /> },
  ];
  if (hasPerm('glossary:read')) {
    visibleTabs.push({
      id: 'glossary',
      label: 'Glossary',
      icon: <BookOpen className="h-3.5 w-3.5" />,
    });
  }
  if (hasPerm('org:read')) {
    visibleTabs.push({
      id: 'team',
      label: 'Team & Roles',
      icon: <Users className="h-3.5 w-3.5" />,
    });
  }
  if (hasPerm('usage:read')) {
    visibleTabs.push({
      id: 'usage',
      label: 'Usage',
      icon: <BarChart3 className="h-3.5 w-3.5" />,
    });
  }
  if (hasPerm('audit:read')) {
    visibleTabs.push({
      id: 'audit',
      label: 'Audit Logs',
      icon: <FileClock className="h-3.5 w-3.5" />,
    });
  }
  if (hasPerm('org:read')) {
    visibleTabs.push({
      id: 'security',
      label: 'Security & Retention',
      icon: <Shield className="h-3.5 w-3.5" />,
    });
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Globe2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-white">
                Enterprise AI Video Localization
              </h1>
              <p className="text-xs text-slate-400">
                {user.organizationName} • {user.roleName} ({user.email})
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {memberships.length > 1 && (
              <select
                aria-label="Switch organization"
                value={user.organizationId}
                onChange={(e) => void handleSwitchOrg(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
              >
                {memberships.map((m) => (
                  <option key={m.organizationId} value={m.organizationId}>
                    {m.organizationName} ({m.roleName})
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => void loadVideos()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-6 pb-2">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeTab === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        {bannerError && (
          <div
            role="alert"
            className="rounded-lg border border-rose-800 bg-rose-950/60 px-4 py-2.5 text-xs text-rose-200"
          >
            {bannerError}
          </div>
        )}

        {activeTab === 'workspace' && (
          <>
            <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-[240px] flex-1">
                  <label className="block text-xs font-medium text-slate-400">
                    Active Localization Project
                  </label>
                  <select
                    aria-label="Select Project"
                    value={selectedProjectId ?? ''}
                    onChange={(e) => setSelectedProjectId(e.target.value || null)}
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    {projects.length === 0 && (
                      <option value="">No projects yet — create one</option>
                    )}
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                {hasPerm('projects:create') && (
                  <form
                    onSubmit={handleCreateProject}
                    className="flex flex-wrap items-end gap-2"
                  >
                    <div>
                      <label className="block text-xs font-medium text-slate-400">
                        New Project
                      </label>
                      <input
                        type="text"
                        value={newProjectName}
                        onChange={(e) => setNewProjectName(e.target.value)}
                        placeholder="e.g. Q4 Product Launch"
                        className="mt-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={creatingProject || !newProjectName.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      <FolderPlus className="h-4 w-4" />
                      {creatingProject ? 'Creating...' : 'Create Project'}
                    </button>
                  </form>
                )}
              </div>
            </section>

            {hasPerm('videos:upload') && (
              <VideoUploader
                token={token}
                projectId={selectedProjectId}
                onUploadCompleted={() => {
                  void loadVideos();
                }}
              />
            )}

            <VideoLibrary
              videos={videos}
              loading={loadingVideos}
              search={search}
              statusFilter={statusFilter}
              onSearchChange={setSearch}
              onStatusFilterChange={setStatusFilter}
              onDeleteVideo={(id) => void handleDeleteVideo(id)}
            />
          </>
        )}

        {activeTab === 'glossary' && (
          <GlossaryManager
            token={token}
            projects={projects}
            canManage={hasPerm('glossary:manage')}
          />
        )}

        {activeTab === 'team' && (
          <TeamRbacPanel
            token={token}
            currentUserId={user.userId}
            canManageMembers={hasPerm('org:members:manage')}
          />
        )}

        {activeTab === 'usage' && <UsageDashboard token={token} />}

        {activeTab === 'audit' && <AuditLogViewer token={token} />}

        {activeTab === 'security' && (
          <SecurityRetentionPanel
            token={token}
            emailVerified={Boolean(user.emailVerified)}
            canManageOrg={hasPerm('org:manage')}
            canManageRetention={hasPerm('org:retention:manage')}
            canManageSso={hasPerm('org:sso:manage')}
            canReadMetrics={hasPerm('metrics:read')}
            onEmailVerified={() => void loadProfileAndProjects()}
          />
        )}
      </main>
    </div>
  );
}
