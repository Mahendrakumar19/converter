'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  FileClock,
  FolderPlus,
  Globe2,
  LogOut,
  RefreshCw,
  Shield,
  Upload,
  Users,
  KeyRound,
} from 'lucide-react';
import { AiKeysPanel } from '@/components/AiKeysPanel';
import { AuditLogViewer } from '@/components/AuditLogViewer';
import { AuthGate } from '@/components/AuthGate';
import { GlossaryManager } from '@/components/GlossaryManager';
import { SecurityRetentionPanel } from '@/components/SecurityRetentionPanel';
import { TeamRbacPanel } from '@/components/TeamRbacPanel';
import { UsageDashboard } from '@/components/UsageDashboard';
import { VideoLibrary } from '@/components/VideoLibrary';
import { VideoUploader } from '@/components/VideoUploader';
import { StudioBrand } from '@/components/StudioBrand';
import { ThemeToggle } from '@/components/ThemeToggle';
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
  'workspace' | 'glossary' | 'team' | 'usage' | 'audit' | 'security' | 'apikeys';

export default function DashboardPage() {
  const [token, setToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [memberships, setMemberships] = useState<
    OrganizationMembershipSummary[]
  >([]);
  const [activeTab, setActiveTab] = useState<DashboardTab>('workspace');

  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null,
  );
  const [newProjectName, setNewProjectName] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);

  const [videos, setVideos] = useState<MediaAssetItem[]>([]);
  const pendingVideoDeletes = useRef(new Set<string>());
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
          : (res.data[0]?.id ?? null),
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
    if (!token || pendingVideoDeletes.current.has(videoId)) return;
    pendingVideoDeletes.current.add(videoId);
    setBannerError('');
    try {
      await apiClient.deleteVideo(token, videoId);
      setVideos((prev) => prev.filter((v) => v.id !== videoId));
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Failed to delete video.',
      );
    } finally {
      pendingVideoDeletes.current.delete(videoId);
    }
  }

  if (!token || !user) {
    return <AuthGate onAuthenticated={handleAuthenticated} />;
  }

  const perms = new Set(user.permissions ?? []);
  const hasPerm = (code: string) =>
    Boolean(user.isSuperAdmin) || perms.has(code);

  const visibleTabs: Array<{
    id: DashboardTab;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'workspace',
      label: 'Workspace',
      icon: <Globe2 className="h-3.5 w-3.5" />,
    },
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
    visibleTabs.push({
      id: 'apikeys',
      label: 'API Keys',
      icon: <KeyRound className="h-3.5 w-3.5" />,
    });
  }

  const section = visibleTabs.find(({ id }) => id === activeTab);

  return (
    <div className="min-h-screen text-slate-100 lg:grid lg:grid-cols-[224px_minmax(0,1fr)]">
      <aside className="border-b border-slate-800 bg-slate-900 lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:py-6">
          <StudioBrand />
          <button
            type="button"
            onClick={() => void handleSignOut(false)}
            className="studio-button lg:hidden"
          >
            <LogOut size={15} aria-hidden="true" /> Sign Out
          </button>
        </div>

        <nav
          aria-label="Workspace navigation"
          className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:px-3 lg:pt-4"
        >
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-current={activeTab === tab.id ? 'page' : undefined}
              onClick={() => setActiveTab(tab.id)}
              className={`flex min-h-10 shrink-0 items-center gap-3 whitespace-nowrap rounded-lg border px-3 text-left text-sm font-medium transition lg:w-full ${
                activeTab === tab.id
                  ? 'border-indigo-800 bg-indigo-950 text-indigo-200'
                  : 'border-transparent text-slate-400 hover:bg-slate-800 hover:text-foreground'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="mt-auto hidden min-w-0 space-y-3 border-t border-slate-800 p-4 lg:block">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-indigo-950 text-sm font-semibold text-indigo-200"
              aria-hidden="true"
            >
              {user.email.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p
                className="truncate text-sm font-medium text-foreground"
                title={user.email}
              >
                {user.email}
              </p>
              <p className="truncate text-xs text-slate-400">{user.roleName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut(false)}
            className="studio-button w-full justify-start"
          >
            <LogOut size={15} aria-hidden="true" /> Sign Out
          </button>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="border-b border-slate-800 bg-slate-950/80">
          <div className="mx-auto flex min-h-16 max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-7">
            <p
              className="min-w-0 truncate text-sm font-medium text-slate-300"
              title={user.organizationName}
            >
              {user.organizationName}
            </p>
            <div className="flex max-w-full flex-wrap items-center gap-2">
              <ThemeToggle />
              {memberships.length > 1 && (
                <select
                  aria-label="Switch organization"
                  value={user.organizationId}
                  onChange={(e) => void handleSwitchOrg(e.target.value)}
                  className="studio-field w-auto max-w-full"
                >
                  {memberships.map((m) => (
                    <option key={m.organizationId} value={m.organizationId}>
                      {m.organizationName} ({m.roleName})
                    </option>
                  ))}
                </select>
              )}

              {activeTab === 'workspace' && (
                <button
                  type="button"
                  onClick={() => void loadVideos()}
                  className="studio-button"
                  aria-label="Refresh videos"
                >
                  <RefreshCw size={15} aria-hidden="true" /> Refresh
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-7 sm:py-7">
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
              <section className="studio-hero relative isolate overflow-hidden rounded-2xl border border-indigo-800/60 p-6 sm:p-8">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 right-8 -z-10 hidden items-center gap-2 opacity-35 md:flex"
                >
                  {[
                    16, 28, 44, 32, 65, 102, 79, 122, 94, 136, 88, 105, 61, 78,
                    44, 26, 16,
                  ].map((height, index) => (
                    <span
                      key={index}
                      className="w-1.5 rounded-full bg-gradient-to-b from-indigo-200 to-indigo-700"
                      style={{ height }}
                    />
                  ))}
                </div>
                <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
                  Media workspace
                </h1>
                <p className="mt-2 max-w-md text-sm leading-6 text-slate-300 sm:text-base">
                  Upload source videos, review translations, and export dubbed
                  versions.
                </p>
                {hasPerm('videos:upload') && (
                  <a
                    href="#upload-video"
                    className="studio-button-primary mt-5"
                  >
                    <Upload size={16} aria-hidden="true" /> Upload video
                  </a>
                )}
              </section>

              <section className="studio-panel p-4 sm:p-5">
                <div className="grid items-end gap-4 sm:grid-cols-2">
                  <div className="min-w-0">
                    <label
                      htmlFor="active-project"
                      className="block text-sm font-medium text-slate-300"
                    >
                      Project
                    </label>
                    <select
                      id="active-project"
                      aria-label="Select Project"
                      value={selectedProjectId ?? ''}
                      onChange={(e) =>
                        setSelectedProjectId(e.target.value || null)
                      }
                      className="studio-field mt-1.5"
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
                      className="flex min-w-0 flex-wrap items-end gap-2 sm:flex-nowrap"
                    >
                      <div className="min-w-0 flex-1 basis-36">
                        <label
                          htmlFor="new-project-name"
                          className="block text-sm font-medium text-slate-300"
                        >
                          New Project
                        </label>
                        <input
                          id="new-project-name"
                          type="text"
                          value={newProjectName}
                          onChange={(e) => setNewProjectName(e.target.value)}
                          placeholder="e.g. Q4 Product Launch"
                          className="studio-field mt-1.5"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={creatingProject || !newProjectName.trim()}
                        className="studio-button shrink-0"
                      >
                        <FolderPlus className="h-4 w-4" />
                        {creatingProject ? 'Creating...' : 'Create Project'}
                      </button>
                    </form>
                  )}
                </div>
              </section>

              <div
                className={`grid items-start gap-5 ${hasPerm('videos:upload') ? 'xl:grid-cols-[minmax(0,1fr)_310px]' : ''}`}
              >
                {hasPerm('videos:upload') && (
                  <div
                    id="upload-video"
                    className="min-w-0 scroll-mt-6 xl:order-2"
                  >
                    <VideoUploader
                      token={token}
                      projectId={selectedProjectId}
                      onUploadCompleted={() => {
                        void loadVideos();
                      }}
                    />
                  </div>
                )}

                <div className="min-w-0">
                  <VideoLibrary
                    videos={videos}
                    loading={loadingVideos}
                    search={search}
                    statusFilter={statusFilter}
                    onSearchChange={setSearch}
                    onStatusFilterChange={setStatusFilter}
                    onDeleteVideo={(id) => void handleDeleteVideo(id)}
                  />
                </div>
              </div>
            </>
          )}

          {activeTab !== 'workspace' && section && (
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">
              {section.label}
            </h1>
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

          {activeTab === 'apikeys' && <AiKeysPanel token={token} expandedByDefault />}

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
    </div>
  );
}
