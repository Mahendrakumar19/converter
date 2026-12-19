'use client';

import Link from 'next/link';
import { ArrowUpRight, Film, Search, Trash2 } from 'lucide-react';
import { MediaAssetItem, formatBytes, formatDuration } from '@/lib/api-client';
import { ProcessingStatusBadge } from './ProcessingStatusBadge';

interface VideoLibraryProps {
  videos: MediaAssetItem[];
  loading: boolean;
  search: string;
  statusFilter: string;
  onSearchChange: (value: string) => void;
  onStatusFilterChange: (value: string) => void;
  onDeleteVideo: (videoId: string) => void;
}

const STATUS_OPTIONS = [
  'ALL',
  'UPLOADING',
  'UPLOADED',
  'VALIDATING',
  'EXTRACTING_AUDIO',
  'COMPLETED',
  'FAILED',
];

export function VideoLibrary({
  videos,
  loading,
  search,
  statusFilter,
  onSearchChange,
  onStatusFilterChange,
  onDeleteVideo,
}: VideoLibraryProps) {
  return (
    <section className="studio-panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 p-4 sm:p-5">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-foreground">
            Source videos
          </h2>
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative min-w-32 flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              type="search"
              aria-label="Search videos by filename"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search filename..."
              className="studio-field pl-9 sm:w-44"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value)}
            className="studio-field w-auto max-w-full"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt === 'ALL'
                  ? 'All statuses'
                  : opt
                      .toLowerCase()
                      .replaceAll('_', ' ')
                      .replace(/^./, (letter) => letter.toUpperCase())}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && videos.length === 0 ? (
        <div role="status" className="p-10 text-center text-sm text-slate-400">
          Loading videos...
        </div>
      ) : videos.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-10 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-xl bg-slate-800 text-indigo-300">
            <Film className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="mt-2 text-sm font-medium text-slate-300">
            {search || statusFilter !== 'ALL'
              ? 'No matching videos'
              : 'No videos in this project yet'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {search || statusFilter !== 'ALL'
              ? 'Try another filename or status.'
              : 'Upload an MP4, MOV, or MKV to get started.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/40 text-xs text-slate-400">
                <th scope="col" className="px-4 py-3 font-medium sm:px-5">
                  Video
                </th>
                <th
                  scope="col"
                  className="hidden py-3 pr-4 font-medium md:table-cell"
                >
                  Duration
                </th>
                <th
                  scope="col"
                  className="hidden py-3 pr-4 font-medium 2xl:table-cell"
                >
                  Resolution
                </th>
                <th
                  scope="col"
                  className="hidden py-3 pr-4 font-medium 2xl:table-cell"
                >
                  Size
                </th>
                <th scope="col" className="py-3 pr-3 font-medium">
                  Status
                </th>
                <th
                  scope="col"
                  className="hidden py-3 pr-4 font-medium md:table-cell"
                >
                  Uploaded
                </th>
                <th
                  scope="col"
                  className="py-3 pr-4 text-right font-medium sm:pr-5"
                >
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {videos.map((video) => (
                <tr key={video.id} className="transition hover:bg-slate-800/40">
                  <td className="px-4 py-3 sm:px-5">
                    <Link
                      href={`/videos/${video.id}`}
                      className="group flex items-center gap-2.5 font-medium text-slate-100 hover:text-indigo-200"
                    >
                      <span className="hidden h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-950/70 text-indigo-300 sm:grid">
                        <Film className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span
                          className="block max-w-[min(38vw,260px)] truncate"
                          title={video.originalFilename}
                        >
                          {video.originalFilename}
                        </span>
                        <span className="mt-0.5 block text-xs font-normal text-slate-400 md:hidden">
                          {formatDuration(video.durationSeconds)}
                        </span>
                      </span>
                    </Link>
                    {video.errorMessage && (
                      <p className="mt-0.5 max-w-[260px] truncate text-[11px] text-rose-400">
                        {video.errorMessage}
                      </p>
                    )}
                  </td>
                  <td className="hidden whitespace-nowrap py-3 pr-4 text-xs tabular-nums text-slate-300 md:table-cell">
                    {formatDuration(video.durationSeconds)}
                  </td>
                  <td className="hidden whitespace-nowrap py-3 pr-4 text-xs tabular-nums text-slate-300 2xl:table-cell">
                    {video.width && video.height
                      ? `${video.width}×${video.height}`
                      : '—'}
                  </td>
                  <td className="hidden whitespace-nowrap py-3 pr-4 text-xs text-slate-300 2xl:table-cell">
                    {formatBytes(video.fileSizeBytes)}
                  </td>
                  <td className="py-3 pr-3">
                    <ProcessingStatusBadge status={video.status} />
                  </td>
                  <td className="hidden whitespace-nowrap py-3 pr-4 text-xs text-slate-400 md:table-cell">
                    <time
                      dateTime={video.createdAt}
                      title={new Date(video.createdAt).toLocaleString()}
                    >
                      {new Date(video.createdAt).toLocaleDateString(undefined, {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </time>
                  </td>
                  <td className="py-3 pr-3 text-right sm:pr-5">
                    <div className="inline-flex items-center gap-0.5 sm:gap-1">
                      <Link
                        href={`/videos/${video.id}`}
                        aria-label={`Open ${video.originalFilename}`}
                        className="grid h-8 w-8 place-items-center rounded-lg text-indigo-300 hover:bg-slate-800"
                      >
                        <ArrowUpRight size={16} aria-hidden="true" />
                      </Link>
                      <button
                        type="button"
                        aria-label={`Delete ${video.originalFilename}`}
                        disabled={
                          video.status === 'VALIDATING' ||
                          video.status === 'EXTRACTING_AUDIO'
                        }
                        onClick={() => onDeleteVideo(video.id)}
                        className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-rose-950/60 hover:text-rose-300 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
