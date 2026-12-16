'use client';

import Link from 'next/link';
import { Film, Search, Trash2 } from 'lucide-react';
import {
  MediaAssetItem,
  formatBytes,
  formatDuration,
} from '@/lib/api-client';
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
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Project Video Library
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Track uploaded source videos, FFprobe metadata, and audio extraction status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search filename..."
              className="rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt === 'ALL' ? 'All Statuses' : opt}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && videos.length === 0 ? (
        <div className="mt-6 rounded-lg border border-slate-800 bg-slate-950/60 p-8 text-center text-xs text-slate-400">
          Loading videos...
        </div>
      ) : videos.length === 0 ? (
        <div className="mt-6 flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-800 bg-slate-950/60 p-10 text-center">
          <Film className="h-8 w-8 text-slate-600" />
          <p className="mt-2 text-sm font-medium text-slate-300">
            No videos in this project yet
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Upload an MP4, MOV, or MKV video above to begin media validation and audio extraction.
          </p>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2.5 pr-4 font-medium">Video</th>
                <th className="py-2.5 pr-4 font-medium">Duration</th>
                <th className="py-2.5 pr-4 font-medium">Resolution</th>
                <th className="py-2.5 pr-4 font-medium">Size</th>
                <th className="py-2.5 pr-4 font-medium">Status</th>
                <th className="py-2.5 pr-4 font-medium">Uploaded</th>
                <th className="py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {videos.map((video) => (
                <tr key={video.id} className="hover:bg-slate-800/30">
                  <td className="py-3 pr-4">
                    <Link
                      href={`/videos/${video.id}`}
                      className="flex items-center gap-2.5 font-medium text-indigo-300 hover:text-indigo-200"
                    >
                      <Film className="h-4 w-4 shrink-0 text-slate-400" />
                      <span className="max-w-[220px] truncate">
                        {video.originalFilename}
                      </span>
                    </Link>
                    {video.errorMessage && (
                      <p className="mt-0.5 max-w-[260px] truncate text-[11px] text-rose-400">
                        {video.errorMessage}
                      </p>
                    )}
                  </td>
                  <td className="py-3 pr-4 font-mono text-slate-300">
                    {formatDuration(video.durationSeconds)}
                  </td>
                  <td className="py-3 pr-4 font-mono text-slate-300">
                    {video.width && video.height
                      ? `${video.width}×${video.height}`
                      : '—'}
                  </td>
                  <td className="py-3 pr-4 text-slate-300">
                    {formatBytes(video.fileSizeBytes)}
                  </td>
                  <td className="py-3 pr-4">
                    <ProcessingStatusBadge status={video.status} />
                  </td>
                  <td className="py-3 pr-4 text-slate-400">
                    {new Date(video.createdAt).toLocaleString()}
                  </td>
                  <td className="py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <Link
                        href={`/videos/${video.id}`}
                        className="rounded border border-slate-700 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
                      >
                        Details
                      </Link>
                      <button
                        type="button"
                        aria-label={`Delete ${video.originalFilename}`}
                        disabled={
                          video.status === 'VALIDATING' ||
                          video.status === 'EXTRACTING_AUDIO'
                        }
                        onClick={() => onDeleteVideo(video.id)}
                        className="rounded border border-rose-900/70 p-1 text-rose-400 hover:bg-rose-950/60 disabled:opacity-40"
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
