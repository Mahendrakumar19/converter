export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export type MediaAssetStatus =
  | 'PENDING'
  | 'UPLOADING'
  | 'UPLOADED'
  | 'VALIDATING'
  | 'EXTRACTING_AUDIO'
  | 'COMPLETED'
  | 'FAILED'
  | 'RETRYING'
  | 'CANCELED';

export type ReviewStatusType =
  | 'PENDING_REVIEW'
  | 'IN_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'NEEDS_REVISION';

export interface AuthUser {
  userId: string;
  email: string;
  fullName: string;
  organizationId: string;
  organizationName: string;
  roleName: string;
  permissions: string[];
  sessionId?: string;
  isSuperAdmin?: boolean;
  emailVerified?: boolean;
}

export interface OrganizationMembershipSummary {
  organizationId: string;
  organizationName: string;
  slug: string;
  roleName: string;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  sessionId?: string;
  user: AuthUser;
  memberships?: OrganizationMembershipSummary[];
  emailVerificationToken?: string;
}

export interface ProjectItem {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  defaultSourceLanguage: string;
  status: string;
  videoCount?: number;
  memberCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowTaskItem {
  id: string;
  workflowId: string;
  taskType: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'RETRYING' | 'CANCELED';
  attempts: number;
  maxAttempts: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface WorkflowItem {
  id: string;
  workflowType?: string;
  status: string;
  progressPercentage: number;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  tasks: WorkflowTaskItem[];
}

export interface MediaAssetItem {
  id: string;
  organizationId: string;
  projectId: string;
  originalFilename: string;
  mimeType: string;
  fileExtension: string;
  fileSizeBytes: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  originalStorageKey: string;
  extractedAudioStorageKey: string | null;
  audioSampleRate: number | null;
  audioChannels: number | null;
  status: MediaAssetStatus;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  project?: { id: string; name: string };
  latestWorkflow?: WorkflowItem | null;
  videoPreviewUrl?: string | null;
  extractedAudioUrl?: string | null;
}

export interface WordTimestampItem {
  word: string;
  start: number;
  end: number;
  probability: number | null;
}

export interface TranscriptSegmentItem {
  id: string;
  transcriptId: string;
  segmentIndex: number;
  startTime: number;
  endTime: number;
  text: string;
  confidence: number | null;
  wordsJson: WordTimestampItem[];
}

export interface TranscriptSummaryItem {
  id: string;
  organizationId: string;
  projectId: string;
  mediaAssetId: string;
  workflowId: string;
  languageCode: string;
  detectedLanguage: string;
  languageName: string;
  languageConfidence: number | null;
  languageWarning: string | null;
  modelName: string;
  modelVersion: string;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  fullText: string;
  wordCount: number;
  durationSeconds: number | null;
  processingDurationMs: number | null;
  segmentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface VideoTranscriptionResponse {
  mediaAssetId: string;
  workflow: WorkflowItem | null;
  transcript: TranscriptSummaryItem | null;
}

export type TranslationStatusType =
  | 'PENDING'
  | 'QUEUED'
  | 'LOADING_TRANSCRIPT'
  | 'PREPARING_CONTEXT'
  | 'TRANSLATING'
  | 'VALIDATING_TRANSLATION'
  | 'SAVING_TRANSLATION'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface QualityIssueItem {
  severity: 'ERROR' | 'WARNING' | 'INFO' | string;
  code: string;
  message: string;
}

export interface ValidationSummaryItem {
  errorCount?: number;
  warningCount?: number;
  infoCount?: number;
  hasErrors?: boolean;
  validator?: string;
  checkedAt?: string;
}

export interface TranslationItem {
  id: string;
  organizationId: string;
  projectId: string;
  sourceTranscriptId: string;
  workflowId: string | null;
  createdBy?: string | null;
  parentTranslationId?: string | null;
  sourceLanguage: string;
  targetLanguage: string;
  provider: string;
  model: string;
  version: number;
  status: TranslationStatusType;
  reviewStatus?: ReviewStatusType;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNotes?: string | null;
  reviewer?: { id: string; fullName: string; email: string } | null;
  creator?: { id: string; fullName: string; email: string } | null;
  validationSummary?: ValidationSummaryItem;
  evaluatorModel?: string | null;
  evaluatedAt?: string | null;
  totalSegments: number;
  completedSegments: number;
  failedSegments: number;
  errorCode: string | null;
  errorMessage: string | null;
  usageMetadata: Record<string, unknown>;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  workflow?: WorkflowItem | null;
}

export interface TranslationSegmentItem {
  id: string;
  organizationId: string;
  translationId: string;
  sourceTranscriptSegmentId: string;
  segmentIndex: number;
  sourceText: string;
  aiTranslatedText?: string;
  translatedText: string;
  startTime: number;
  endTime: number;
  status: 'PENDING' | 'COMPLETED' | 'FAILED' | 'FLAGGED';
  reviewStatus?: ReviewStatusType;
  flaggedReason?: string | null;
  reviewer?: { id: string; fullName: string; email: string } | null;
  warningsJson: string[];
  validationIssuesJson?: QualityIssueItem[];
  errorMessage: string | null;
  _count?: { revisions: number; comments: number };
}

export interface TranslationRevisionItem {
  id: string;
  previousText: string;
  newText: string;
  comment: string | null;
  createdAt: string;
  editor?: { id: string; fullName: string; email: string } | null;
}

export interface TranslationCommentItem {
  id: string;
  translationId: string;
  translationSegmentId: string | null;
  body: string;
  createdAt: string;
  author?: { id: string; fullName: string; email: string } | null;
  segment?: { id: string; segmentIndex: number } | null;
}

export interface TranslationComparisonResponse {
  versionA: { id: string; version: number; provider: string; model: string; reviewStatus: string };
  versionB: { id: string; version: number; provider: string; model: string; reviewStatus: string };
  changedSegmentsCount: number;
  segments: Array<{
    segmentIndex: number;
    startTime: number;
    endTime: number;
    sourceText: string;
    versionAText: string;
    versionBText: string;
    differs: boolean;
  }>;
}

export interface GlossaryEntryItem {
  id: string;
  organizationId: string;
  projectId: string | null;
  sourceTerm: string;
  preferredTerm: string;
  sourceLanguage: string;
  targetLanguage: string;
  description: string | null;
  context: string | null;
  category: string | null;
  doNotTranslate: boolean;
  caseSensitive: boolean;
  isActive: boolean;
  version: number;
  project?: { id: string; name: string } | null;
  updatedAt: string;
}

export interface OrganizationProfileResponse {
  id: string;
  name: string;
  slug: string;
  planTier: string;
  status: string;
  retentionDays: number;
  ssoSummary: {
    enabled: boolean;
    provider: string;
    domain: string | null;
    scimEnabled: boolean;
  };
  counts: {
    members: number;
    projects: number;
    mediaAssets: number;
    glossaryEntries: number;
  };
}

export interface OrganizationMemberItem {
  id: string;
  joinedAt: string;
  user: {
    id: string;
    email: string;
    fullName: string;
    status: string;
    emailVerifiedAt: string | null;
    lastLoginAt: string | null;
  };
  role: {
    id: string;
    name: string;
    description: string | null;
    isSystem: boolean;
  };
}

export interface OrganizationRoleItem {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  memberCount: number;
  permissionCodes: string[];
}

export interface InvitationItem {
  id: string;
  email: string;
  status: string;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
  role: { id: string; name: string };
}

export interface UsageSummaryResponse {
  organizationId: string;
  pricingPolicy: string;
  totalsByResource: Record<
    string,
    { quantity: number; unit: string; events: number }
  >;
  breakdown: Array<{
    resourceType: string;
    operationType: string;
    unit: string;
    provider: string | null;
    model: string | null;
    quantity: number;
    processingDurationMs: number;
    estimatedCostUsd: number | null;
    actualCostUsd: number | null;
    events: number;
  }>;
}

export interface UsageRecordItem {
  id: string;
  resourceType: string;
  operationType: string;
  quantity: number;
  unit: string;
  provider: string | null;
  model: string | null;
  processingDurationMs: number | null;
  estimatedCostUsd: number | null;
  project?: { id: string; name: string } | null;
  createdAt: string;
}

export interface AuditLogItem {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  user?: { id: string; email: string; fullName: string } | null;
}

export interface SsoConfigResponse {
  organizationId: string;
  status: string;
  runtimeLoginSupported: boolean;
  notice: string;
  config: {
    provider: string;
    enabled: boolean;
    domain: string;
    issuer: string;
    audience: string;
    clientId: string;
    metadataUrl: string;
    scimEnabled: boolean;
  };
  updatedAt: string;
}

export interface ObservabilitySummaryResponse {
  timestamp: string;
  dependencies: {
    database: string;
    redis: string;
    storage: string;
  };
  queues: Record<string, Record<string, number>>;
  workflowCounts: Array<{ workflowType: string; status: string; count: number }>;
}

export interface PaginatedResponse<T> {
  data: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface InitiateUploadResponse {
  mediaAssetId: string;
  uploadUrl: string;
  objectKey: string;
  expiresIn: number;
}

export class ApiClientError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly errorCode: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiClientError(
      response.status,
      typeof payload.errorCode === 'string' ? payload.errorCode : 'API_ERROR',
      typeof payload.message === 'string'
        ? payload.message
        : `Request failed with status ${response.status}`,
    );
  }

  return payload as T;
}

export interface DubJob {
  id: string;
  target: string;
  status: string;
  progress?: number;
  downloads?: Array<{ format: string; url: string }>;
}

export interface ReviewedDubState {
  latest: { id: string; status: string; error: string | null } | null;
  downloads: Array<{ format: string; url: string; downloadUrl: string }>;
}

export interface ReviewedDubLine {
  id: string;
  source: string;
  start: number;
  end: number;
  text: string;
}

export const apiClient = {
  reviewedDub(token: string, videoId: string, target: string) {
    return requestJson<ReviewedDubState>(`/videos/${videoId}/reviewed-dubs/${target}`, {}, token);
  },

  reviewedDubDraft(token: string, videoId: string, target: string) {
    return requestJson<ReviewedDubLine[]>(`/videos/${videoId}/reviewed-dubs/${target}/draft`, {}, token);
  },

  renderReviewedDub(token: string, videoId: string, target: string, lines: ReviewedDubLine[]) {
    return requestJson<{ id: string; status: string }>(
      `/videos/${videoId}/reviewed-dubs`,
      {
        method: 'POST',
        body: JSON.stringify({ target, consent: true, lines: lines.map(({ id, text }) => ({ id, text })) }),
      },
      token,
    );
  },

  listDubs(token: string, videoId: string) {
    return requestJson<{
      configured: boolean;
      reviewedConfigured?: boolean;
      targets: Array<{ code: string; label: string }>;
      jobs: DubJob[];
    }>(`/videos/${videoId}/dubs`, {}, token);
  },

  createDub(token: string, videoId: string, body: {
    target: string;
    speakerCount: number;
    consent: boolean;
  }) {
    return requestJson<DubJob>(
      `/videos/${videoId}/dubs`,
      { method: 'POST', body: JSON.stringify(body) },
      token,
    );
  },

  getDub(token: string, videoId: string, jobId: string) {
    return requestJson<DubJob>(`/videos/${videoId}/dubs/${jobId}`, {}, token);
  },

  register(body: {
    email: string;
    fullName: string;
    password: string;
    organizationName: string;
  }): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  login(body: {
    email: string;
    password: string;
    organizationId?: string;
  }): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  refreshToken(refreshToken: string): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    });
  },

  logout(
    token: string,
    body?: { refreshToken?: string; allSessions?: boolean },
  ): Promise<{ loggedOut: boolean }> {
    return requestJson(
      '/auth/logout',
      { method: 'POST', body: JSON.stringify(body ?? {}) },
      token,
    );
  },

  getMe(token: string): Promise<{
    user: AuthUser;
    memberships: OrganizationMembershipSummary[];
  }> {
    return requestJson('/auth/me', {}, token);
  },

  switchOrganization(
    token: string,
    organizationId: string,
  ): Promise<AuthResponse> {
    return requestJson(
      '/auth/switch-organization',
      {
        method: 'POST',
        body: JSON.stringify({ organizationId }),
      },
      token,
    );
  },

  forgotPassword(email: string): Promise<{
    accepted: boolean;
    message: string;
    resetToken?: string;
  }> {
    return requestJson('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  resetPassword(body: {
    token: string;
    newPassword: string;
  }): Promise<{ passwordReset: boolean }> {
    return requestJson('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  requestEmailVerification(
    token: string,
  ): Promise<{ requested: boolean; verificationToken?: string }> {
    return requestJson('/auth/request-verification', { method: 'POST' }, token);
  },

  verifyEmail(verificationToken: string): Promise<{ verified: boolean }> {
    return requestJson('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token: verificationToken }),
    });
  },

  getProjects(token: string): Promise<PaginatedResponse<ProjectItem>> {
    return requestJson<PaginatedResponse<ProjectItem>>(
      '/projects?page=1&limit=50',
      {},
      token,
    );
  },

  createProject(
    token: string,
    body: { name: string; description?: string },
  ): Promise<ProjectItem> {
    return requestJson<ProjectItem>(
      '/projects',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      token,
    );
  },

  initiateVideoUpload(
    token: string,
    body: {
      projectId: string;
      filename: string;
      contentType: string;
      fileSizeBytes: number;
    },
  ): Promise<InitiateUploadResponse> {
    return requestJson<InitiateUploadResponse>(
      '/videos/upload/initiate',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      token,
    );
  },

  completeVideoUpload(
    token: string,
    mediaAssetId: string,
  ): Promise<{ mediaAsset: MediaAssetItem; workflow: WorkflowItem }> {
    return requestJson<{ mediaAsset: MediaAssetItem; workflow: WorkflowItem }>(
      '/videos/upload/complete',
      {
        method: 'POST',
        body: JSON.stringify({ mediaAssetId }),
      },
      token,
    );
  },

  listVideos(
    token: string,
    params: {
      projectId?: string;
      status?: string;
      search?: string;
      page?: number;
      limit?: number;
    },
  ): Promise<PaginatedResponse<MediaAssetItem>> {
    const query = new URLSearchParams();
    if (params.projectId) query.set('projectId', params.projectId);
    if (params.status && params.status !== 'ALL') query.set('status', params.status);
    if (params.search) query.set('search', params.search);
    query.set('page', String(params.page ?? 1));
    query.set('limit', String(params.limit ?? 20));
    return requestJson<PaginatedResponse<MediaAssetItem>>(
      `/videos?${query.toString()}`,
      {},
      token,
    );
  },

  getVideo(token: string, videoId: string): Promise<MediaAssetItem> {
    return requestJson<MediaAssetItem>(`/videos/${videoId}`, {}, token);
  },

  deleteVideo(token: string, videoId: string): Promise<{ deleted: boolean }> {
    return requestJson<{ deleted: boolean }>(
      `/videos/${videoId}`,
      { method: 'DELETE' },
      token,
    );
  },

  startTranscription(
    token: string,
    videoId: string,
    language?: string,
  ): Promise<{ workflow: WorkflowItem; duplicate: boolean }> {
    return requestJson<{ workflow: WorkflowItem; duplicate: boolean }>(
      `/videos/${videoId}/transcribe`,
      {
        method: 'POST',
        body: JSON.stringify(language ? { language } : {}),
      },
      token,
    );
  },

  getVideoTranscription(
    token: string,
    videoId: string,
  ): Promise<VideoTranscriptionResponse> {
    return requestJson<VideoTranscriptionResponse>(
      `/videos/${videoId}/transcription`,
      {},
      token,
    );
  },

  getTranscript(
    token: string,
    transcriptId: string,
  ): Promise<TranscriptSummaryItem> {
    return requestJson<TranscriptSummaryItem>(
      `/transcripts/${transcriptId}`,
      {},
      token,
    );
  },

  getTranscriptSegments(
    token: string,
    transcriptId: string,
    params?: { page?: number; limit?: number; q?: string },
  ): Promise<PaginatedResponse<TranscriptSegmentItem>> {
    const query = new URLSearchParams();
    query.set('page', String(params?.page ?? 1));
    query.set('limit', String(params?.limit ?? 100));
    if (params?.q) query.set('q', params.q);
    return requestJson<PaginatedResponse<TranscriptSegmentItem>>(
      `/transcripts/${transcriptId}/segments?${query.toString()}`,
      {},
      token,
    );
  },

  createTranslation(
    token: string,
    transcriptId: string,
    body: { targetLanguage: string; forceNewVersion?: boolean },
  ): Promise<{
    translation: TranslationItem;
    workflow: WorkflowItem | null;
    duplicate: boolean;
  }> {
    return requestJson(
      `/transcripts/${transcriptId}/translations`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      token,
    );
  },

  listTranslations(
    token: string,
    transcriptId: string,
  ): Promise<{ data: TranslationItem[]; meta: { total: number } }> {
    return requestJson(`/transcripts/${transcriptId}/translations`, {}, token);
  },

  getTranslation(token: string, translationId: string): Promise<TranslationItem> {
    return requestJson(`/translations/${translationId}`, {}, token);
  },

  getTranslationSegments(
    token: string,
    translationId: string,
    params?: { page?: number; limit?: number; q?: string; status?: string },
  ): Promise<PaginatedResponse<TranslationSegmentItem>> {
    const query = new URLSearchParams();
    query.set('page', String(params?.page ?? 1));
    query.set('limit', String(params?.limit ?? 200));
    if (params?.q) query.set('q', params.q);
    if (params?.status) query.set('status', params.status);
    return requestJson<PaginatedResponse<TranslationSegmentItem>>(
      `/translations/${translationId}/segments?${query.toString()}`,
      {},
      token,
    );
  },

  editTranslationSegment(
    token: string,
    translationId: string,
    segmentId: string,
    body: { translatedText: string; comment?: string },
  ): Promise<TranslationSegmentItem> {
    return requestJson(
      `/translations/${translationId}/segments/${segmentId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
      token,
    );
  },

  getSegmentRevisions(
    token: string,
    translationId: string,
    segmentId: string,
  ): Promise<{
    segment: {
      id: string;
      segmentIndex: number;
      aiTranslatedText: string;
      translatedText: string;
    };
    revisions: TranslationRevisionItem[];
  }> {
    return requestJson(
      `/translations/${translationId}/segments/${segmentId}/revisions`,
      {},
      token,
    );
  },

  reviewTranslationSegment(
    token: string,
    translationId: string,
    segmentId: string,
    body: {
      reviewStatus: ReviewStatusType;
      flaggedReason?: string;
      comment?: string;
    },
  ): Promise<TranslationSegmentItem> {
    return requestJson(
      `/translations/${translationId}/segments/${segmentId}/review`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      token,
    );
  },

  reviewTranslation(
    token: string,
    translationId: string,
    body: {
      reviewStatus: 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'NEEDS_REVISION';
      reviewNotes?: string;
    },
  ): Promise<TranslationItem> {
    return requestJson(
      `/translations/${translationId}/review`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      token,
    );
  },

  listTranslationComments(
    token: string,
    translationId: string,
  ): Promise<{ data: TranslationCommentItem[] }> {
    return requestJson(`/translations/${translationId}/comments`, {}, token);
  },

  addTranslationComment(
    token: string,
    translationId: string,
    body: { body: string; translationSegmentId?: string },
  ): Promise<TranslationCommentItem> {
    return requestJson(
      `/translations/${translationId}/comments`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      token,
    );
  },

  compareTranslations(
    token: string,
    translationId: string,
    otherId: string,
  ): Promise<TranslationComparisonResponse> {
    return requestJson(
      `/translations/${translationId}/compare?otherId=${encodeURIComponent(otherId)}`,
      {},
      token,
    );
  },

  rollbackTranslation(
    token: string,
    translationId: string,
  ): Promise<{
    translation: TranslationItem;
    restoredFromTranslationId: string;
    restoredFromVersion: number;
  }> {
    return requestJson(
      `/translations/${translationId}/rollback`,
      { method: 'POST' },
      token,
    );
  },

  retryTranslation(
    token: string,
    translationId: string,
  ): Promise<{ translation: TranslationItem; workflow: WorkflowItem }> {
    return requestJson(
      `/translations/${translationId}/retry`,
      { method: 'POST' },
      token,
    );
  },

  cancelTranslation(
    token: string,
    translationId: string,
  ): Promise<TranslationItem> {
    return requestJson(
      `/translations/${translationId}/cancel`,
      { method: 'POST' },
      token,
    );
  },

  listGlossary(
    token: string,
    params?: {
      projectId?: string;
      sourceLanguage?: string;
      targetLanguage?: string;
      q?: string;
      page?: number;
      limit?: number;
    },
  ): Promise<PaginatedResponse<GlossaryEntryItem>> {
    const query = new URLSearchParams();
    if (params?.projectId) query.set('projectId', params.projectId);
    if (params?.sourceLanguage) query.set('sourceLanguage', params.sourceLanguage);
    if (params?.targetLanguage) query.set('targetLanguage', params.targetLanguage);
    if (params?.q) query.set('q', params.q);
    query.set('page', String(params?.page ?? 1));
    query.set('limit', String(params?.limit ?? 50));
    return requestJson(`/glossary?${query.toString()}`, {}, token);
  },

  createGlossaryEntry(
    token: string,
    body: {
      sourceTerm: string;
      preferredTerm: string;
      sourceLanguage: string;
      targetLanguage: string;
      projectId?: string;
      category?: string;
      context?: string;
      description?: string;
      doNotTranslate?: boolean;
      caseSensitive?: boolean;
    },
  ): Promise<GlossaryEntryItem> {
    return requestJson(
      '/glossary',
      { method: 'POST', body: JSON.stringify(body) },
      token,
    );
  },

  updateGlossaryEntry(
    token: string,
    entryId: string,
    body: Partial<{
      sourceTerm: string;
      preferredTerm: string;
      category: string;
      context: string;
      doNotTranslate: boolean;
      caseSensitive: boolean;
      isActive: boolean;
    }>,
  ): Promise<GlossaryEntryItem> {
    return requestJson(
      `/glossary/${entryId}`,
      { method: 'PATCH', body: JSON.stringify(body) },
      token,
    );
  },

  deleteGlossaryEntry(
    token: string,
    entryId: string,
  ): Promise<{ deleted: boolean }> {
    return requestJson(`/glossary/${entryId}`, { method: 'DELETE' }, token);
  },

  importGlossaryCsv(
    token: string,
    body: { csvContent: string; projectId?: string },
  ): Promise<{ created: number; skipped: number; errors: string[] }> {
    return requestJson(
      '/glossary/import',
      { method: 'POST', body: JSON.stringify(body) },
      token,
    );
  },

  async exportGlossaryCsv(token: string): Promise<string> {
    const res = await fetch(`${API_BASE_URL}/glossary/export`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new ApiClientError(res.status, 'EXPORT_FAILED', 'Failed to export glossary CSV.');
    }
    return res.text();
  },

  getOrganizationCurrent(token: string): Promise<OrganizationProfileResponse> {
    return requestJson('/organizations/current', {}, token);
  },

  updateOrganizationCurrent(
    token: string,
    body: { name?: string },
  ): Promise<{ id: string; name: string }> {
    return requestJson(
      '/organizations/current',
      { method: 'PATCH', body: JSON.stringify(body) },
      token,
    );
  },

  getOrganizationRetention(token: string): Promise<{
    organizationId: string;
    retentionDays: number;
    cutoffTimestamp: string;
    eligibleExpiredMediaCount: number;
  }> {
    return requestJson('/organizations/current/retention', {}, token);
  },

  updateOrganizationRetention(
    token: string,
    retentionDays: number,
  ): Promise<{ retentionDays: number; eligibleExpiredMediaCount: number }> {
    return requestJson(
      '/organizations/current/retention',
      { method: 'PUT', body: JSON.stringify({ retentionDays }) },
      token,
    );
  },

  purgeExpiredMedia(
    token: string,
  ): Promise<{ purgedMediaCount: number; cutoffTimestamp: string }> {
    return requestJson(
      '/organizations/current/retention/purge',
      { method: 'POST' },
      token,
    );
  },

  listOrganizationMembers(
    token: string,
  ): Promise<{ data: OrganizationMemberItem[] }> {
    return requestJson('/organizations/current/members', {}, token);
  },

  updateMemberRole(
    token: string,
    memberId: string,
    roleId: string,
  ): Promise<OrganizationMemberItem> {
    return requestJson(
      `/organizations/current/members/${memberId}/role`,
      { method: 'PATCH', body: JSON.stringify({ roleId }) },
      token,
    );
  },

  removeMember(token: string, memberId: string): Promise<{ removed: boolean }> {
    return requestJson(
      `/organizations/current/members/${memberId}`,
      { method: 'DELETE' },
      token,
    );
  },

  listOrganizationRoles(token: string): Promise<{
    roles: OrganizationRoleItem[];
    availablePermissions: Array<{ id: string; code: string; resource: string; action: string }>;
  }> {
    return requestJson('/organizations/current/roles', {}, token);
  },

  updateRolePermissions(
    token: string,
    roleId: string,
    permissionCodes: string[],
  ): Promise<{ id: string; name: string; permissionCodes: string[] }> {
    return requestJson(
      `/organizations/current/roles/${roleId}/permissions`,
      { method: 'PATCH', body: JSON.stringify({ permissionCodes }) },
      token,
    );
  },

  listInvitations(token: string): Promise<{ data: InvitationItem[] }> {
    return requestJson('/organizations/current/invitations', {}, token);
  },

  createInvitation(
    token: string,
    body: { email: string; roleId: string },
  ): Promise<{ invitation: InvitationItem; inviteToken?: string }> {
    return requestJson(
      '/organizations/current/invitations',
      { method: 'POST', body: JSON.stringify(body) },
      token,
    );
  },

  revokeInvitation(
    token: string,
    invitationId: string,
  ): Promise<{ revoked: boolean }> {
    return requestJson(
      `/organizations/current/invitations/${invitationId}`,
      { method: 'DELETE' },
      token,
    );
  },

  acceptInvitation(body: {
    token: string;
    fullName?: string;
    password?: string;
  }): Promise<{
    accepted: boolean;
    organizationId: string;
    organizationName: string;
    roleName: string;
  }> {
    return requestJson('/organizations/invitations/accept', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getSsoConfig(token: string): Promise<SsoConfigResponse> {
    return requestJson('/sso/config', {}, token);
  },

  updateSsoConfig(
    token: string,
    body: {
      provider: string;
      enabled: boolean;
      domain?: string;
      issuer?: string;
      audience?: string;
      clientId?: string;
      metadataUrl?: string;
      scimEnabled?: boolean;
    },
  ): Promise<SsoConfigResponse> {
    return requestJson(
      '/sso/config',
      { method: 'PUT', body: JSON.stringify(body) },
      token,
    );
  },

  getUsageSummary(token: string): Promise<UsageSummaryResponse> {
    return requestJson('/usage/summary', {}, token);
  },

  listUsageRecords(
    token: string,
    params?: { page?: number; limit?: number; resourceType?: string },
  ): Promise<PaginatedResponse<UsageRecordItem>> {
    const query = new URLSearchParams();
    query.set('page', String(params?.page ?? 1));
    query.set('limit', String(params?.limit ?? 25));
    if (params?.resourceType) query.set('resourceType', params.resourceType);
    return requestJson(`/usage?${query.toString()}`, {}, token);
  },

  listAuditLogs(
    token: string,
    params?: { page?: number; limit?: number; action?: string; resourceType?: string },
  ): Promise<PaginatedResponse<AuditLogItem>> {
    const query = new URLSearchParams();
    query.set('page', String(params?.page ?? 1));
    query.set('limit', String(params?.limit ?? 30));
    if (params?.action) query.set('action', params.action);
    if (params?.resourceType) query.set('resourceType', params.resourceType);
    return requestJson(`/audit-logs?${query.toString()}`, {}, token);
  },

  getObservabilitySummary(token: string): Promise<ObservabilitySummaryResponse> {
    return requestJson('/observability/summary', {}, token);
  },

  getAiKeys(token: string): Promise<{
    elevenlabsConfigured: boolean;
    sarvamConfigured: boolean;
    openaiConfigured: boolean;
    geminiConfigured: boolean;
    hfConfigured: boolean;
    azureConfigured: boolean;
    azureSpeechRegion: string;
    indicf5ApiUrl: string;
    reviewedDubbingProvider: string;
  }> {
    return requestJson('/organizations/ai-keys', {}, token);
  },

  updateAiKeys(
    token: string,
    payload: {
      elevenlabsApiKey?: string;
      sarvamApiKey?: string;
      openaiApiKey?: string;
      geminiApiKey?: string;
      hfToken?: string;
      azureSpeechKey?: string;
      azureSpeechRegion?: string;
      indicf5ApiUrl?: string;
      reviewedDubbingProvider?: string;
    },
  ): Promise<{
    elevenlabsConfigured: boolean;
    sarvamConfigured: boolean;
    openaiConfigured: boolean;
    geminiConfigured: boolean;
    hfConfigured: boolean;
    azureConfigured: boolean;
    azureSpeechRegion: string;
    indicf5ApiUrl: string;
    reviewedDubbingProvider: string;
  }> {
    return requestJson(
      '/organizations/ai-keys',
      { method: 'PATCH', body: JSON.stringify(payload) },
      token,
    );
  },
};

export function uploadFileWithProgress(
  uploadUrl: string,
  file: File,
  onProgress: (percent: number) => void,
): { promise: Promise<void>; abort: () => void } {
  const xhr = new XMLHttpRequest();

  const promise = new Promise<void>((resolve, reject) => {
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`Storage upload failed with HTTP ${xhr.status}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading video to object storage.'));
    };

    xhr.onabort = () => {
      reject(new Error('UPLOAD_CANCELED'));
    };

    xhr.send(file);
  });

  return {
    promise,
    abort: () => xhr.abort(),
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const value = bytes / Math.pow(1024, idx);
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) {
    return '—';
  }
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.0';
  const mins = Math.floor(seconds / 60);
  const secs = (seconds % 60).toFixed(1).padStart(4, '0');
  return `${mins}:${secs}`;
}
