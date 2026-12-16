import type { MediaAssetStatus } from '@/lib/api-client';

const STATUS_STYLES: Record<
  MediaAssetStatus,
  { label: string; classes: string }
> = {
  PENDING: {
    label: 'Pending',
    classes: 'border-slate-700 bg-slate-800 text-slate-300',
  },
  UPLOADING: {
    label: 'Uploading',
    classes: 'border-sky-800 bg-sky-950/60 text-sky-300',
  },
  UPLOADED: {
    label: 'Queued',
    classes: 'border-indigo-800 bg-indigo-950/60 text-indigo-300',
  },
  VALIDATING: {
    label: 'Validating (FFprobe)',
    classes: 'border-amber-800 bg-amber-950/60 text-amber-300',
  },
  EXTRACTING_AUDIO: {
    label: 'Extracting Audio (FFmpeg)',
    classes: 'border-purple-800 bg-purple-950/60 text-purple-300',
  },
  COMPLETED: {
    label: 'Completed',
    classes: 'border-emerald-800 bg-emerald-950/60 text-emerald-300',
  },
  FAILED: {
    label: 'Failed',
    classes: 'border-rose-800 bg-rose-950/60 text-rose-300',
  },
  RETRYING: {
    label: 'Retrying',
    classes: 'border-orange-800 bg-orange-950/60 text-orange-300',
  },
  CANCELED: {
    label: 'Canceled',
    classes: 'border-slate-700 bg-slate-900 text-slate-400',
  },
};

export function ProcessingStatusBadge({ status }: { status: MediaAssetStatus }) {
  const style = STATUS_STYLES[status] ?? STATUS_STYLES.PENDING;
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${style.classes}`}
    >
      {style.label}
    </span>
  );
}
